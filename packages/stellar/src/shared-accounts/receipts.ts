import type { Book } from './book.js';
import type { PoolSnapshot } from './ports.js';

/** When and in which transaction the pool took something. For people to read, nothing is decided by it. */
export type Receipt = {
  /** Unix time in milliseconds. */
  time: number;
  txHash: string;
};

const TRANSACTION = /^[\w-]{1,64}$/u;

export function isReceipt(value: unknown): boolean {
  const { time, txHash } = (value ?? {}) as Partial<Receipt>;
  return (
    Number.isSafeInteger(time) && typeof txHash === 'string' && TRANSACTION.test(txHash)
  );
}

const receiptAt = (book: Book, place: number): Receipt | undefined =>
  book.receipts.find(([known]) => known === place)?.[1];

export function withReceipt(book: Book, place: number): { receipt?: Receipt } {
  const receipt = receiptAt(book, place);
  return receipt ? { receipt } : {};
}

/** The network forgets dates after some days. Then the date another member saw is shown. */
export function takeReceipts(book: Book, snapshot: PoolSnapshot): void {
  const told = new Map<number, Receipt>();
  for (const { message } of book.items) {
    if (message.kind === 'operation' && message.receipt) {
      told.set(message.operation.at, message.receipt);
    }
    if (message.kind === 'payments') {
      for (const { note, receipt } of message.payments) {
        if (receipt) {
          told.set(note.index, receipt);
        }
      }
    }
  }
  const places = [
    ...book.operations.map(({ at }) => at),
    ...book.incoming.map(({ note }) => note.index),
  ];
  book.receipts = places.flatMap((place) => {
    const receipt =
      snapshot.receipts.get(place) ?? receiptAt(book, place) ?? told.get(place);
    return receipt ? [[place, receipt] as const] : [];
  });
}
