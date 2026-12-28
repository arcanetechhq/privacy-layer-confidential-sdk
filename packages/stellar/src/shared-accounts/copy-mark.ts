import type { Book } from './book.js';
import { core, fieldHex } from './core.js';
import type { AccountState } from './state.js';

/** Changes with every operation and with every payment to the account. A copy made before does not have them. */
export function copyMark({ account }: Book, { record, money }: AccountState): string {
  const places = money.map(({ index }) => index).toSorted((a, b) => a - b);
  const used = record === undefined ? '' : fieldHex(core.recordOf(account, record));
  return [used, ...places].join(',');
}
