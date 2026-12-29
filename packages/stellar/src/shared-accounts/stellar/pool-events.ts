import { Buffer } from 'buffer';
import { nativeToScVal, scValToNative, type rpc } from '@stellar/stellar-sdk';
import { extractPoolTransactEvidenceFromEnvelope } from '../../rpc/extract-transact-evidence.js';
import { createPatientReads, type PatientReads } from '../../rpc/patient-reads.js';
import type { StellarRpcServer } from '../../rpc/server.js';
import { SHARED_ACCOUNT_ZK_CONFIG_NONCE } from '../../transact/environment/zk-config-nonce.js';
import { outputNoteFromEvent } from '../../transact/escrow/parse-output-note-events.js';
import { core, hexToField, type PublishedNote } from '../core.js';
import type { PublishedExit } from '../ports.js';
import type { Receipt } from '../receipts.js';
import type { HistoryFile } from './history-file.js';

const PAGE_SIZE = 1000;
const FIELD_HEX_LENGTH = 64;
/** The prefix with the number of signals. */
const SIGNALS_PREFIX_BYTES = 4;
/** A cursor is a position in the ledger with the ledger number in its upper half. */
const LEDGER_SHIFT = 32n;

type UnplacedNote = Omit<PublishedNote, 'index'>;

export type PoolHistory = {
  /** Public signals of the operations of shared accounts. */
  operations: { signals: bigint[]; receipt: Receipt; ledger: number }[];
  notes: { note: UnplacedNote; receipt: Receipt; ledger: number }[];
  exits: (PublishedExit & { ledger: number })[];
};

export type PoolEventReader = { read: () => Promise<PoolHistory> };

function readSignals(hex: string): bigint[] {
  const body = hex.slice(SIGNALS_PREFIX_BYTES * 2);
  return Array.from(
    { length: Math.floor(body.length / FIELD_HEX_LENGTH) },
    (_, place) =>
      hexToField(body.slice(place * FIELD_HEX_LENGTH, (place + 1) * FIELD_HEX_LENGTH)),
  );
}

const receiptOf = (event: rpc.Api.EventResponse): Receipt => ({
  time: Date.parse(event.ledgerClosedAt),
  txHash: event.txHash,
});

function readNote(event: rpc.Api.EventResponse): PoolHistory['notes'] {
  const note = outputNoteFromEvent(event.topic, event.value);
  if (!note) {
    return [];
  }
  const [x, y] = note.createdEphemeralKey;
  return [
    {
      note: {
        leaf: hexToField(note.commitmentHashHex),
        ephemeralKey: [hexToField(x), hexToField(y)],
        ciphertext: note.ciphertext.map((limb) => hexToField(limb)),
        tag: hexToField(note.tag),
      },
      receipt: receiptOf(event),
      ledger: event.ledger,
    },
  ];
}

const EXIT_TOPIC = 'shared_withdrawn';

const isExit = ({ topic: [name] }: rpc.Api.EventResponse): boolean =>
  name !== undefined && scValToNative(name) === EXIT_TOPIC;

function readExit({
  topic: topics,
  value,
  ledger,
}: rpc.Api.EventResponse): PoolHistory['exits'][number] {
  const [, account] = topics.map((part) => scValToNative(part) as string);
  const { nullifier } = scValToNative(value) as { nullifier: Uint8Array };
  return {
    account: account ?? '',
    nullifier: hexToField(Buffer.from(nullifier).toString('hex')),
    ledger,
  };
}

async function readOperation(
  server: StellarRpcServer,
  txHash: string,
): Promise<bigint[] | undefined> {
  const found = await server.getTransaction(txHash);
  if (found.status !== 'SUCCESS') {
    throw new Error(`The network does not return the transaction ${txHash}.`);
  }
  const evidence = extractPoolTransactEvidenceFromEnvelope(found.envelopeXdr);
  return evidence?.zkConfigNonce === SHARED_ACCOUNT_ZK_CONFIG_NONCE
    ? readSignals(evidence.publicSignals)
    : undefined;
}

const ledgerOf = (cursor: string): bigint =>
  BigInt(cursor.split('-')[0] ?? '0') >> LEDGER_SHIFT;

/** A node looks through a limited number of ledgers at once, so an empty page is not the end. */
function reachesEnd(page: rpc.Api.GetEventsResponse): boolean {
  return ledgerOf(page.cursor) >= BigInt(page.latestLedger);
}

const topic = (name: string): string =>
  nativeToScVal(name, { type: 'symbol' }).toXdr('base64');

async function readOperations(
  server: StellarRpcServer,
  patiently: PatientReads,
  events: readonly rpc.Api.EventResponse[],
): Promise<PoolHistory['operations']> {
  const transactions = new Map(events.map((event) => [event.txHash, event]));
  const operations = await Promise.all(
    [...transactions].map(async ([txHash, event]) => {
      const signals = await patiently(() => readOperation(server, txHash));
      return signals?.length === core.SHARED_SIGNAL.count
        ? [{ signals, receipt: receiptOf(event), ledger: event.ledger }]
        : [];
    }),
  );
  return operations.flat();
}

const emptyHistory = (): PoolHistory => ({ operations: [], notes: [], exits: [] });

/** What earlier visits read, as far as the node can continue from there. */
async function readKept(
  server: StellarRpcServer,
  file: HistoryFile | undefined,
): Promise<{ history: PoolHistory; cursor?: string }> {
  const kept = await file?.load();
  if (!kept) {
    return { history: emptyHistory() };
  }
  const { oldestLedger, latestLedger } = await server.getHealth();
  const ledger = ledgerOf(kept.cursor);
  if (ledger > BigInt(latestLedger)) {
    // The node is behind, or the network has started again.
    return { history: emptyHistory() };
  }
  return ledger > BigInt(oldestLedger) ? kept : { history: kept.history };
}

async function readPage(
  server: StellarRpcServer,
  patiently: PatientReads,
  { events }: rpc.Api.GetEventsResponse,
): Promise<PoolHistory> {
  const published = events.filter((event) => !isExit(event));
  return {
    operations: await readOperations(server, patiently, published),
    notes: published.flatMap((event) => readNote(event)),
    exits: events.filter((event) => isExit(event)).map((event) => readExit(event)),
  };
}

const filtersFor = (poolContract: string): rpc.Api.EventFilter[] => [
  {
    type: 'contract',
    contractIds: [poolContract],
    topics: [
      [topic('audit'), topic('output_note'), '*'],
      [topic(EXIT_TOPIC), '*', '*', '*'],
    ],
  },
];

/**
 * Reads what the pool published, from the oldest ledger the node keeps, and continues from there the next
 * time. With a file also after a new start.
 */
export function createPoolEventReader(
  server: StellarRpcServer,
  poolContract: string,
  file?: HistoryFile,
): PoolEventReader {
  const patiently = createPatientReads();
  const filters = filtersFor(poolContract);
  let known: Awaited<ReturnType<typeof readKept>> | undefined;
  let isSaved = false;
  const nextPage = async (cursor?: string): Promise<rpc.Api.GetEventsResponse> => {
    if (cursor !== undefined) {
      return server.getEvents({ filters, cursor, limit: PAGE_SIZE });
    }
    const { oldestLedger } = await server.getHealth();
    const startLedger = oldestLedger + 1;
    return server.getEvents({ filters, startLedger, limit: PAGE_SIZE });
  };
  const readOn = async (): Promise<PoolHistory> => {
    known ??= await readKept(server, file);
    const { history } = known;
    for (;;) {
      const page = await nextPage(known.cursor);
      // Kept only when the whole page was read, so a failure half-way loses nothing.
      const { operations, notes, exits } = await readPage(server, patiently, page);
      history.operations.push(...operations);
      history.notes.push(...notes);
      history.exits.push(...exits);
      const isEnd = page.cursor === known.cursor || reachesEnd(page);
      const { cursor } = page;
      known.cursor = cursor;
      isSaved &&= page.events.length === 0;
      if (isEnd) {
        if (file && !isSaved) {
          await file.save({ history, cursor }, page.oldestLedger);
          isSaved = true;
        }
        return history;
      }
    }
  };
  let reading: Promise<unknown> = Promise.resolve();
  return {
    // One after another: all callers continue from the same place.
    read: () => {
      const next = reading.then(() => readOn());
      reading = next.catch(() => {});
      return next;
    },
  };
}
