import { nativeToScVal, type rpc } from '@stellar/stellar-sdk';
import { extractPoolTransactEvidenceFromEnvelope } from '../../rpc/extract-transact-evidence.js';
import type { StellarRpcServer } from '../../rpc/server.js';
import { SHARED_ACCOUNT_ZK_CONFIG_NONCE } from '../../transact/environment/zk-config-nonce.js';
import { outputNoteFromEvent } from '../../transact/escrow/parse-output-note-events.js';
import { core, hexToField, type PublishedNote } from '../core.js';

const PAGE_SIZE = 1000;
const FIELD_HEX_LENGTH = 64;
/** The prefix with the number of signals. */
const SIGNALS_PREFIX_BYTES = 4;
/** A cursor is a position in the ledger with the ledger number in its upper half. */
const LEDGER_SHIFT = 32n;

type UnplacedNote = Omit<PublishedNote, 'index'>;

export type PoolHistory = {
  /** Public signals of the operations of shared accounts. */
  operations: bigint[][];
  notes: UnplacedNote[];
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

function readNote(event: rpc.Api.EventResponse): UnplacedNote | undefined {
  const note = outputNoteFromEvent(event.topic, event.value);
  return (
    note && {
      leaf: hexToField(note.commitmentHashHex),
      ephemeralKey: [
        hexToField(note.createdEphemeralKey[0]),
        hexToField(note.createdEphemeralKey[1]),
      ],
      ciphertext: note.ciphertext.map((limb) => hexToField(limb)),
      tag: hexToField(note.tag),
    }
  );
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
): Promise<bigint[][]> {
  const operations: bigint[][] = [];
  for (const txHash of new Set(events.map((event) => event.txHash))) {
    const signals = await readOperation(server, txHash);
    if (signals?.length === core.SHARED_SIGNAL.count) {
      operations.push(signals);
    }
  }
  return operations;
}

/** Reads what the pool published, from the oldest ledger the node keeps, and continues from there the next time. */
export function createPoolEventReader(
  server: StellarRpcServer,
  poolContract: string,
): PoolEventReader {
  const history: PoolHistory = { operations: [], notes: [] };
  let cursor: string | undefined;
  const filters: rpc.Api.EventFilter[] = [
    {
      type: 'contract',
      contractIds: [poolContract],
      topics: [[topic('audit'), topic('output_note'), '*']],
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
        const operations = await readOperations(server, page.events);
        const notes = page.events.map((event) => readNote(event));
        history.operations.push(...operations);
        history.notes.push(...notes.filter((note) => note !== undefined));
        const isEnd = page.cursor === cursor || reachesEnd(page);
        cursor = page.cursor;
        if (isEnd) {
          return history;
        }
      }
    },
  };
}
