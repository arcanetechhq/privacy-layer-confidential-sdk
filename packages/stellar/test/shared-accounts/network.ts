import { StrKey } from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import { sharedAccount as core } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { SharedAccountExchange } from '../../src/shared-accounts/exchange.js';
import type {
  PoolSnapshot,
  SharedAccountSubmission,
} from '../../src/shared-accounts/ports.js';

export type Pair = readonly [bigint, bigint];
export type Entry = { pub: Pair; nkCommit: bigint };
type Operation = { signals: bigint[]; at: number };
type Note = PoolSnapshot['notes'][number];

/** The clock of the network: this plus the place in the pool. */
export const TIME = Date.UTC(2027, 0, 1);
const DEPTH = 20;
export const APP = 101n;
await core.loadSharedAccounts();

const contract = (byte: number) => StrKey.encodeContract(Buffer.alloc(32, byte));
export const REGISTRY = contract(6);
export const POOL = contract(7);
export const USDC = contract(8);
export const EURC = contract(9);

export const halves = (address: string): Pair =>
  core.halves(
    StrKey.isValidContract(address)
      ? StrKey.decodeContract(address)
      : StrKey.decodeEd25519PublicKey(address),
  );

const page = (feed: Uint8Array[], after: number) =>
  feed.map((body, place) => ({ seq: place + 1, body })).slice(after, after + 3);

/** Pool, registry, exchange and relayer in memory. The pool takes operations without a proof and keeps all its other rules. */
export class Network {
  leaves: bigint[] = [];
  operations: Operation[] = [];
  notes: Note[] = [];
  exits: { account: string; nullifier: bigint }[] = [];
  receipts = new Map<number, { time: number; txHash: string }>();
  spent = new Set<bigint>();
  registry = new Map<string, Entry>();
  feeds = new Map<string, Uint8Array[]>();
  invitations: Uint8Array[] = [];
  submissions: SharedAccountSubmission[] = [];
  /** Runs once, just before the next operation reaches the pool. */
  beforeNext: (() => void) | undefined;

  snapshot(): PoolSnapshot {
    const leaves = [...this.leaves];
    const rows = [leaves];
    const zeros = [0n];
    for (let depth = 0; depth < DEPTH; depth += 1) {
      const row = rows[depth]!;
      const zero = zeros[depth]!;
      rows.push(
        Array.from({ length: Math.ceil(row.length / 2) }, (_, place) =>
          core.poseidon(row[2 * place]!, row[2 * place + 1] ?? zero),
        ),
      );
      zeros.push(core.poseidon(zero, zero));
    }
    return {
      leaves,
      root: rows[DEPTH]![0] ?? zeros[DEPTH]!,
      siblings: (index) =>
        Array.from(
          { length: DEPTH },
          (_, depth) =>
            rows[depth]![Math.floor(index / 2 ** depth) ^ 1] ?? zeros[depth]!,
        ),
      operations: [...this.operations],
      notes: [...this.notes],
      exits: [...this.exits],
      receipts: new Map(this.receipts),
    };
  }

  /** An ordinary payer pays to a registered address. `damaged`: the payer writes a wrong amount for the payee. */
  pay(
    address: string,
    value: bigint,
    options: { asset?: string; damaged?: boolean } = {},
  ) {
    const owner = this.registry.get(address)!;
    const ephemeral = core.randomScalar();
    const note = {
      value,
      secret: core.poseidon(ephemeral),
      nullifier: core.randomScalar(),
      pub: owner.pub,
      nkCommit: owner.nkCommit,
      asset: halves(options.asset ?? USDC),
      app: APP,
    };
    const leaf = core.noteLeaf(note);
    const index = this.leaves.push(leaf, 0n) - 2;
    const written = options.damaged ? value + 1n : value;
    const sealed = core.encryptNote(owner.pub, ephemeral, [
      written,
      ...note.asset,
      note.nullifier,
      note.secret,
      note.app,
      0n,
    ]);
    this.receipts.set(index, { time: TIME + index, txHash: `tx-${index}` });
    const ephemeralKey = core.publicKey(ephemeral);
    this.notes.push({ leaf, index, ephemeralKey, ...sealed });
  }

  submit(submission: SharedAccountSubmission): { txHash: string } {
    this.beforeNext?.();
    this.beforeNext = undefined;
    this.submissions.push(submission);
    const { signals } = core.fromMessage<{ signals: bigint[] }>(
      submission.publicSignalsHex,
    );
    const nullifiers = signals.slice(0, 4);
    if (nullifiers.some((nullifier) => this.spent.has(nullifier))) {
      throw new Error('The pool refuses a used nullifier.');
    }
    for (const nullifier of nullifiers) this.spent.add(nullifier);
    const at = this.leaves.push(...signals.slice(4, 8)) - 4;
    this.operations.push({ signals, at });
    this.receipts.set(at, { time: TIME + at, txHash: `tx-${at}` });
    return { txHash: `tx-${at}` };
  }

  /** One note leaves by the open exit: the pool uses up the note and nothing else. */
  exit(account: string, nullifier: bigint): void {
    this.spent.add(nullifier);
    this.exits.push({ account, nullifier });
  }

  /** Public nodes keep operations and notes for a few days only. */
  forget(): void {
    this.operations = [];
    this.notes = [];
    this.exits = [];
    this.receipts = new Map();
  }

  exchange(): SharedAccountExchange {
    return {
      append: async ({ id }, body) => {
        this.feeds.set(id, [...(this.feeds.get(id) ?? []), body]);
      },
      read: async ({ id }, after) => page(this.feeds.get(id) ?? [], after),
      invite: async (body) => {
        this.invitations.push(body);
      },
      readInvitations: async (after) => page(this.invitations, after),
    };
  }
}
