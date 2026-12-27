import {
  stepsInRow,
  type PinnedNote,
  type PinnedNotePresence,
} from '@arcanetech/privacy-sdk-automatization-plan';
import { xdr, type rpc } from '@stellar/stellar-sdk';
import { readPoolLeafCommitments } from './pool-leaves.js';
import type { CurrentRoot, PlanStore, Presence } from '../../ports/index.js';
import {
  bytesValue,
  fieldBytes,
  hexToDecimal,
  simulateView,
  sorobanServer,
  type StellarPoolNetwork,
} from '../shared/index.js';

const DEFAULT_VIEW_CACHE_MS = 2000;

export interface SorobanPoolReaderConfig {
  readonly network: StellarPoolNetwork;
  readonly store: Pick<PlanStore, 'ids' | 'read'>;
  readonly viewCacheMs?: number;
  readonly chainNullifierHash?: (
    note: PinnedNote,
    noteRandom: string,
    leafIndex: string,
  ) => string;
}

export interface SorobanPoolReader {
  readonly currentRoot: CurrentRoot;
  readonly presence: Presence;
  readRoot(): Promise<string>;
  readLeaves(): Promise<readonly string[]>;
  readDepth(): Promise<number>;
  forget(): void;
}

interface Cached<T> {
  readonly at: number;
  readonly value: T;
}

interface PoolView {
  readonly server: rpc.Server;
  readonly network: StellarPoolNetwork;
}

function call(
  view: PoolView,
  method: string,
  args: readonly xdr.ScVal[] = [],
): Promise<xdr.ScVal> {
  return simulateView({
    server: view.server,
    networkPassphrase: view.network.networkPassphrase,
    contractId: view.network.poolContract,
    method,
    args,
  });
}

async function readRoot(view: PoolView): Promise<string> {
  const value = await call(view, 'get_merkle_root');
  return hexToDecimal(bytesValue(value, 'Pool root').toString('hex'));
}

async function readLeaves(view: PoolView): Promise<readonly string[]> {
  const count = await call(view, 'get_commitment_count');
  if (count.type !== 'scvU32') {
    throw new Error('Pool commitment count did not return a u32');
  }
  return readPoolLeafCommitments(view.server, view.network.poolContract, count.u32);
}

async function readDepth(view: PoolView): Promise<number> {
  const depth = await call(view, 'get_merkle_depth');
  if (depth.type !== 'scvU32' || depth.u32 < 1 || depth.u32 > 31) {
    throw new Error('Pool Merkle depth did not return a u32 from 1 to 31');
  }
  return depth.u32;
}

async function isConsumed(view: PoolView, nullifierHash: string): Promise<boolean> {
  const value = await call(view, 'is_nulifier_hash_consumed', [
    xdr.ScVal.scvBytes(fieldBytes(nullifierHash)),
  ]);
  return value.type === 'scvBool' && value.b;
}

interface LocatedNote {
  readonly note: PinnedNote;
  readonly noteRandom: string;
}

async function locatedNotes(
  store: Pick<PlanStore, 'ids' | 'read'>,
): Promise<LocatedNote[]> {
  const notes: LocatedNote[] = [];
  for (const id of await store.ids()) {
    const plan = await store.read(id);
    for (const step of plan.rows.flatMap((row) => stepsInRow(row))) {
      for (const note of [...step.pinnedInputs, ...step.pinnedOutputs]) {
        notes.push({ note, noteRandom: plan.noteRandom });
      }
    }
  }
  return notes;
}

function decimal(value: string): bigint | undefined {
  return /^\d+$/u.test(value) ? BigInt(value) : undefined;
}

function leafIndex(leaves: readonly string[], commitment: string): string | undefined {
  const target = decimal(commitment);
  if (target === undefined) {
    return undefined;
  }
  const index = leaves.findIndex((leaf) => decimal(leaf) === target);
  return index === -1 ? undefined : String(index);
}

function queriedHash(
  located: LocatedNote,
  leaves: readonly string[],
  chain: SorobanPoolReaderConfig['chainNullifierHash'],
): string | undefined {
  if (chain === undefined) {
    return located.note.nullifierHash;
  }
  const index = leafIndex(leaves, located.note.commitment);
  if (index === undefined) {
    return undefined;
  }
  return chain(located.note, located.noteRandom, index);
}

async function readPresence(
  view: PoolView,
  store: Pick<PlanStore, 'ids' | 'read'>,
  chain: SorobanPoolReaderConfig['chainNullifierHash'],
): Promise<PinnedNotePresence> {
  const leaves = await readLeaves(view);
  const consumed: string[] = [];
  for (const located of await locatedNotes(store)) {
    const stored = located.note.nullifierHash;
    const queried = queriedHash(located, leaves, chain);
    if (
      /^\d+$/u.test(stored) &&
      queried !== undefined &&
      (await isConsumed(view, queried))
    ) {
      consumed.push(stored);
    }
  }
  return {
    consumedNullifierHashes: consumed,
    outputCommitmentsInPoolTree: [...leaves],
  };
}

function cachedRead<T>(ttlMs: number, read: () => Promise<T>) {
  let cached: Cached<T> | undefined;
  return {
    async get(): Promise<T> {
      if (cached !== undefined && Date.now() - cached.at < ttlMs) {
        return cached.value;
      }
      const value = await read();
      cached = { at: Date.now(), value };
      return value;
    },
    forget(): void {
      cached = undefined;
    },
  };
}

export function createSorobanPoolReader(
  config: SorobanPoolReaderConfig,
): SorobanPoolReader {
  const view: PoolView = {
    server: sorobanServer(config.network.rpcUrl),
    network: config.network,
  };
  const ttl = config.viewCacheMs ?? DEFAULT_VIEW_CACHE_MS;
  const root = cachedRead(ttl, () => readRoot(view));
  const presence = cachedRead(ttl, () =>
    readPresence(view, config.store, config.chainNullifierHash),
  );
  return {
    currentRoot: { current: () => root.get() },
    presence: { report: () => presence.get() },
    readRoot: () => readRoot(view),
    readLeaves: () => readLeaves(view),
    readDepth: () => readDepth(view),
    forget() {
      root.forget();
      presence.forget();
    },
  };
}
