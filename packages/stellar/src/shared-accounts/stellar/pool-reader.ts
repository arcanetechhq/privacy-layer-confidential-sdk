import type { ResolvedStellarTransactEnvironment } from '../../contracts/contract-context.js';
import { readNullifierConsumedOnChain } from '../../contracts/pool/pool-domain-service.js';
import { readRegistryLookupFromChain } from '../../contracts/registry/registry-domain-service.js';
import {
  createPatientReads,
  isNodeBehind,
  PAUSES_MS,
} from '../../rpc/patient-reads.js';
import {
  fetchAndMergeMerkleState,
  type FetchContractMerkleResult,
} from '../../transact/merkle/fetch-contract.js';
import { merkleSnapshotToStateFile } from '../../transact/merkle/state-file.js';
import { getPrivacyPoolService } from '../../transact/pool/singleton.js';
import { fieldHex, hexToField, type RegistryEntry } from '../core.js';
import type { PoolSnapshot, SharedAccountPool } from '../ports.js';
import type { HistoryFile } from './history-file.js';
import { placeHistory } from './place-history.js';
import { createPoolEventReader } from './pool-events.js';

type Tree = Pick<PoolSnapshot, 'leaves' | 'root' | 'siblings'> & {
  /** Place of each leaf. */
  places: ReadonlyMap<bigint, number>;
};

async function buildTree(state: FetchContractMerkleResult): Promise<Tree> {
  const sdk = await getPrivacyPoolService().getInitializedSdk();
  const handle = sdk.importLeanImtFromState(merkleSnapshotToStateFile(state));
  const leaves = state.commitments.map(BigInt);
  const paths = new Map<number, readonly bigint[]>();
  return {
    leaves,
    root: hexToField(state.merkleRootHex),
    places: new Map(leaves.map((leaf, place) => [leaf, place])),
    siblings: (index) => {
      const path =
        paths.get(index) ??
        sdk.generateLeanImtProof(handle, index).siblings.map(BigInt);
      paths.set(index, path);
      return path;
    },
  };
}

async function readEntry(
  contractContext: ResolvedStellarTransactEnvironment['contractContext'],
  walletPublicKey: string,
  owner: string,
): Promise<RegistryEntry | undefined> {
  const { publicKeyXHex, publicKeyYHex, nkCommitHex } =
    await readRegistryLookupFromChain({ contractContext, owner, walletPublicKey });
  return publicKeyXHex && publicKeyYHex && nkCommitHex
    ? {
        pub: [hexToField(publicKeyXHex), hexToField(publicKeyYHex)],
        nkCommit: hexToField(nkCommitHex),
      }
    : undefined;
}

/** Reads the pool and the registry from a public node. */
export function createStellarSharedAccountPool(input: {
  environment: ResolvedStellarTransactEnvironment;
  /** Any existing account, reads are simulated on its behalf. */
  walletPublicKey: string;
  /** Keeps the public events between visits. */
  history: HistoryFile;
}): SharedAccountPool {
  const { environment, walletPublicKey, history } = input;
  const { contractContext, network } = environment;
  const { rpcServer } = contractContext;
  const events = createPoolEventReader(rpcServer, network.poolContract, history);
  const patiently = createPatientReads(PAUSES_MS, isNodeBehind);
  let known: { state: string; tree: Tree } | undefined;
  return {
    address: network.poolContract,
    read: async () => {
      // Events first: everything they mention is then already in the tree.
      const published = await patiently(() => events.read());
      const state = await patiently(() =>
        fetchAndMergeMerkleState({
          poolContractId: network.poolContract,
          walletPublicKey,
          transactEnvironment: environment,
          ...(environment.poolMerkleState
            ? { poolMerkleState: environment.poolMerkleState }
            : {}),
        }),
      );
      if (known?.state !== state.merkleRootHex) {
        known = { state: state.merkleRootHex, tree: await buildTree(state) };
      }
      const { tree } = known;
      const { places, leaves } = tree;
      const placed = placeHistory(published, { places, leafAt: (at) => leaves[at] });
      return { ...tree, ...placed, exits: [...published.exits] };
    },
    isSpent: (nullifier) =>
      patiently(() =>
        readNullifierConsumedOnChain({
          contractContext,
          poolContractId: network.poolContract,
          walletPublicKey,
          nullifierHashHex: fieldHex(nullifier),
        }),
      ),
    lookup: (owner) =>
      patiently(() => readEntry(contractContext, walletPublicKey, owner)),
  };
}
