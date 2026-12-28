import { Address, Keypair, nativeToScVal, type rpc } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import type { StellarRpcServer } from '../../src/rpc/server.js';
import { createPoolEventReader } from '../../src/shared-accounts/stellar/pool-events.js';
import { POOL } from './network.js';

const LEDGERS_PER_PAGE = 10;
const field = (value: number) => Buffer.alloc(32, value);

const events = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, place) => from + place)
    .filter((ledger) => ledger % 7 === 0)
    .map((ledger) => ({
      txHash: `tx-${ledger}`,
      ledgerClosedAt: '2027-01-01T00:00:00Z',
      topic: [
        nativeToScVal('audit', { type: 'symbol' }),
        nativeToScVal('output_note', { type: 'symbol' }),
        nativeToScVal(field(ledger)),
      ],
      value: nativeToScVal(
        {
          output_index: 0,
          ephemeral_x: field(1),
          ephemeral_y: field(2),
          ciphertext: Buffer.concat([field(3), field(4)]),
          tag: field(5),
        },
        { type: { output_index: ['symbol', 'u32'] } },
      ),
    }));

/** A node that looks through ten ledgers at once and has one note in every ledger divisible by seven. */
function nodeAt(clock: { latest: number }) {
  const asked: unknown[] = [];
  const server = {
    getHealth: async () => ({ oldestLedger: 1 }),
    getTransaction: async () => ({
      status: 'SUCCESS',
      envelopeXdr: { type: 'envelopeTypeTxV0', v0: { tx: { operations: [] } } },
    }),
    getEvents: async (request: rpc.Api.GetEventsRequest) => {
      asked.push(request.cursor ?? request.startLedger);
      const from =
        request.cursor === undefined
          ? request.startLedger
          : Number(BigInt(request.cursor.split('-')[0]!) >> 32n) + 1;
      const to = Math.min(from + LEDGERS_PER_PAGE - 1, clock.latest);
      return {
        events: events(from, to),
        cursor: `${BigInt(to) << 32n}-0`,
        latestLedger: clock.latest,
      };
    },
  };
  return { server: server as unknown as StellarRpcServer, asked };
}

describe('pool events', () => {
  it('reads through empty pages to the end and continues from there', async () => {
    const clock = { latest: 45 };
    const { server, asked } = nodeAt(clock);
    const reader = createPoolEventReader(server, POOL);
    const first = await reader.read();
    expect(first.notes).toHaveLength(6);
    expect(asked).toHaveLength(5);
    clock.latest = 50;
    const second = await reader.read();
    expect(second.notes).toHaveLength(7);
    expect(new Set(second.notes.map(({ note }) => note.leaf)).size).toBe(7);
    expect(second.notes[0]!.note.ciphertext).toHaveLength(2);
    expect(second.notes[0]!.receipt).toEqual({
      time: Date.UTC(2027, 0, 1),
      txHash: 'tx-7',
    });
  });

  it('reads withdrawals without the services, and asks for no transaction of theirs', async () => {
    const { server } = nodeAt({ latest: 5 });
    const { getEvents } = server;
    const account = Keypair.random().publicKey();
    server.getEvents = async (request) => ({
      ...(await getEvents(request)),
      events: [
        {
          txHash: 'exit',
          ledgerClosedAt: '2027-01-01T00:00:00Z',
          topic: [
            nativeToScVal('shared_withdrawn', { type: 'symbol' }),
            new Address(account).toScVal(),
            new Address(Keypair.random().publicKey()).toScVal(),
            new Address(POOL).toScVal(),
          ],
          value: nativeToScVal({ amount: 5n, nullifier: field(9) }),
        },
      ] as never,
    });
    server.getTransaction = () => Promise.reject(new Error('not needed'));
    const { exits, notes } = await createPoolEventReader(server, POOL).read();
    expect(notes).toEqual([]);
    expect(exits).toEqual([
      { account, nullifier: BigInt(`0x${field(9).toString('hex')}`) },
    ]);
  });

  it('loses nothing when the node fails in the middle of a page', async () => {
    const { server } = nodeAt({ latest: 20 });
    const reader = createPoolEventReader(server, POOL);
    const { getTransaction } = server;
    let isBroken = true;
    server.getTransaction = (hash) =>
      isBroken && hash === 'tx-14'
        ? Promise.reject(new Error('offline'))
        : getTransaction(hash);
    await expect(reader.read()).rejects.toThrow('offline');
    isBroken = false;
    const { notes } = await reader.read();
    expect(notes).toHaveLength(2);
  });
});
