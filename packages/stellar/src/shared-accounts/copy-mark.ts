import type { Book } from './book.js';
import { core, fieldHex } from './core.js';
import type { AccountState } from './state.js';

/** Changes with every operation and with every payment to the account. A copy made before does not have them. */
export function copyMark({ account }: Book, { record, money }: AccountState): string {
  const places = money.map(({ index }) => index).toSorted((a, b) => a - b);
  const used = record === undefined ? '' : fieldHex(core.recordOf(account, record));
  return [used, ...places].join(',');
}

/** What is wrong with the last copy made on this device. */
export type OldCopy = 'useless' | 'lacks_money';

/** An operation replaces the record of the team, and the pool refuses every older copy. A payment only adds money. */
export function oldCopy(book: Book, state: AccountState): OldCopy | undefined {
  const { copied } = book;
  const mark = copyMark(book, state);
  if (copied === undefined || copied === mark) {
    return undefined;
  }
  return copied.split(',')[0] === mark.split(',')[0] ? 'lacks_money' : 'useless';
}
