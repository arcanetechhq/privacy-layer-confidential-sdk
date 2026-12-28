import { Buffer } from 'buffer';
import { nativeToScVal, scValToNative, type rpc } from '@stellar/stellar-sdk';
import { extractPoolTransactEvidenceFromEnvelope } from '../../rpc/extract-transact-evidence.js';
import type { StellarRpcServer } from '../../rpc/server.js';
import { SHARED_ACCOUNT_ZK_CONFIG_NONCE } from '../../transact/environment/zk-config-nonce.js';
import { outputNoteFromEvent } from '../../transact/escrow/parse-output-note-events.js';
import { core, hexToField, type PublishedNote } from '../core.js';
import type { PublishedExit } from '../ports.js';
import type { Receipt } from '../receipts.js';

const PAGE_SIZE = 1000;
const FIELD_HEX_LENGTH = 64;
/** The prefix with the number of signals. */
const SIGNALS_PREFIX_BYTES = 4;
/** A cursor is a position in the ledger with the ledger number in its upper half. */
const LEDGER_SHIFT = 32n;

type UnplacedNote = Omit<PublishedNote, 'index'>;

export type PoolHistory = {
  /** Public signals of the operations of shared accounts. */
  operations: { signals: bigint[]; receipt: Receipt }[];
  notes: { note: UnplacedNote; receipt: Receipt }[];
  exits: PublishedExit[];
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
    },
  ];
}

const EXIT_TOPIC = 'shared_withdrawn';

const isExit = ({ topic: [name] }: rpc.Api.EventResponse): boolean =>
  name !== undefined && scValToNative(name) === EXIT_TOPIC;

function readExit({ topic: topics, value }: rpc.Api.EventResponse): PublishedExit {
  const [, account] = topics.map((part) => scValToNative(part) as string);
  const { nullifier } = scValToNative(value) as { nullifier: Uint8Array };
  return {
    account: account ?? '',
    nullifier: hexToField(Buffer.from(nullifier).toString('hex')),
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

/** A node looks through a limited number of ledgers at once, so an empty page is not the end. */
function reachesEnd(page: rpc.Api.GetEventsResponse): boolean {
  const [position = '0'] = page.cursor.split('-');
  return BigInt(position) >> LEDGER_SHIFT >= BigInt(page.latestLedger);
}

const topic = (name: string): string =>
  nativeToScVal(name, { type: 'symbol' }).toXdr('base64');

async function readOperations(
  server: StellarRpcServer,
  events: readonly rpc.Api.EventResponse[],
): Promise<PoolHistory['operations']> {
  const operations: PoolHistory['operations'] = [];
  const receipts = new Map(events.map((event) => [event.txHash, receiptOf(event)]));
  for (const [txHash, receipt] of receipts) {
    const signals = await readOperation(server, txHash);
    if (signals?.length === core.SHARED_SIGNAL.count) {
      operations.push({ signals, receipt });
    }
  }
  return operations;
}

/** Reads what the pool published, from the oldest ledger the node keeps, and continues from there the next time. */
export function createPoolEventReader(
  server: StellarRpcServer,
  poolContract: string,
): PoolEventReader {
  const history: PoolHistory = { operations: [], notes: [], exits: [] };
  let cursor: string | undefined;
  const filters: rpc.Api.EventFilter[] = [
    {
      type: 'contract',
      contractIds: [poolContract],
      topics: [
        [topic('audit'), topic('output_note'), '*'],
        [topic(EXIT_TOPIC), '*', '*', '*'],
      ],
    },
  ];
  const nextPage = async (): Promise<rpc.Api.GetEventsResponse> => {
    if (cursor !== undefined) {
      return server.getEvents({ filters, cursor, limit: PAGE_SIZE });
    }
    const { oldestLedger } = await server.getHealth();
    const startLedger = oldestLedger + 1;
    return server.getEvents({ filters, startLedger, limit: PAGE_SIZE });
  };
  return {
    read: async () => {
      for (;;) {
        const page = await nextPage();
        // Kept only when the whole page was read, so a failure half-way loses nothing.
        const published = page.events.filter((event) => !isExit(event));
        const operations = await readOperations(server, published);
        const notes = published.flatMap((event) => readNote(event));
        history.operations.push(...operations);
        history.notes.push(...notes);
        history.exits.push(
          ...page.events
            .filter((event) => isExit(event))
            .map((event) => readExit(event)),
        );
        const isEnd = page.cursor === cursor || reachesEnd(page);
        cursor = page.cursor;
        if (isEnd) {
          return history;
        }
      }
    },
  };
}
