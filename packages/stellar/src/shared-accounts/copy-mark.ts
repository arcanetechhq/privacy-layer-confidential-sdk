import type { Book } from './book.js';
import { core, fieldHex } from './core.js';
import type { AccountState } from './state.js';

/** What was in a copy when it was made. */
export type CopyMark = {
  record: string;
  /** Teams whose secrets the copy has. */
  teams: string[];
  /** Places of the money. */
  money: string;
};

export function copyMark(
  { account, teams }: Book,
  { record, money }: AccountState,
): CopyMark {
  const places = money.map(({ index }) => index).toSorted((a, b) => a - b);
  return {
    record: record === undefined ? '' : fieldHex(core.recordOf(account, record)),
    teams: teams.map(({ team }) => fieldHex(team.hash)),
    money: places.join(','),
  };
}

/**
 * What is wrong with the last copy made on this device. `useless`: the team was changed. `behind`: the account
 * was used, and the exit page can bring the copy up to date only while public nodes remember it. `lacks_money`:
 * it works, and later payments are added while public nodes remember them.
 */
export type OldCopy = 'useless' | 'behind' | 'lacks_money';

export function oldCopy(book: Book, state: AccountState): OldCopy | undefined {
  const { lastCopy } = book;
  if (!lastCopy) {
    return undefined;
  }
  const mark = copyMark(book, state);
  if (lastCopy.record !== mark.record) {
    const now = state.now?.team.hash;
    const opens = now !== undefined && lastCopy.teams.includes(fieldHex(now));
    return opens ? 'behind' : 'useless';
  }
  return lastCopy.money === mark.money ? undefined : 'lacks_money';
}
