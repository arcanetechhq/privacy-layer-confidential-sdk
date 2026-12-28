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
import { core, fieldHex, hexToField, type RegistryEntry } from '../core.js';
import type { PoolSnapshot, SharedAccountPool } from '../ports.js';
import type { Receipt } from '../receipts.js';
import { createPoolEventReader, type PoolHistory } from './pool-events.js';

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

function placeHistory(
  { operations, notes }: PoolHistory,
  { places, leaves }: Tree,
): Pick<PoolSnapshot, 'operations' | 'notes' | 'receipts'> {
  const { commitments } = core.SHARED_SIGNAL;
  const placed: { signals: bigint[]; at: number }[] = [];
  const receipts = new Map<number, Receipt>();
  for (const { signals, receipt } of operations) {
    // The first output may be empty and the record never is, so the place is counted from the record.
    const record = places.get(signals[core.SHARED_SIGNAL.record] ?? 0n);
    const at = record === undefined ? -1 : record - 2;
    if (at >= 0 && leaves[at] === signals[commitments]) {
      placed.push({ signals, at });
      receipts.set(at, receipt);
    }
  }
  return {
    operations: placed.toSorted((a, b) => a.at - b.at),
    notes: notes
      .flatMap(({ note, receipt }) => {
        const index = places.get(note.leaf);
        if (index === undefined) {
          return [];
        }
        receipts.set(index, receipt);
        return [{ ...note, index }];
      })
      .toSorted((a, b) => a.index - b.index),
    receipts,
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
}): SharedAccountPool {
  const { environment, walletPublicKey } = input;
  const { contractContext, network } = environment;
  const events = createPoolEventReader(contractContext.rpcServer, network.poolContract);
  const patiently = createPatientReads(PAUSES_MS, isNodeBehind);
  let known: { state: string; tree: Tree } | undefined;
  return {
    address: network.poolContract,
    read: async () => {
      // Events first: everything they mention is then already in the tree.
      const history = await patiently(() => events.read());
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
      return { ...tree, ...placeHistory(history, tree), exits: [...history.exits] };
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
