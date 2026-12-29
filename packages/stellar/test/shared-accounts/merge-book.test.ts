import { describe, expect, it } from 'vitest';
import type { Book } from '../../src/shared-accounts/book.js';
import { mergeBook } from '../../src/shared-accounts/invitations.js';

const ME = [1n, 2n] as const;
const OTHER = [3n, 4n] as const;

const bookFrom = (index?: number, pubs: readonly unknown[] = [OTHER]): Book =>
  ({
    account: { id: 1n },
    teams: [],
    ...(index === undefined ? {} : { joined: { index, now: { pubs } } }),
  }) as unknown as Book;

describe('an invitation to a known account', () => {
  it.each([
    { known: undefined, found: 5, kept: 5 },
    { known: 5, found: 9, kept: 9 },
    { known: 9, found: 5, kept: 9 },
  ])('$found after $known leaves $kept', ({ known, found, kept }) => {
    const books = [bookFrom(known)];
    mergeBook(books, bookFrom(found), ME);
    expect(books).toHaveLength(1);
    expect(books[0]!.joined!.index).toBe(kept);
  });

  it('does not forget that this person was out', () => {
    const books = [bookFrom(5)];
    mergeBook(books, bookFrom(9, [OTHER, ME]), ME);
    expect(books[0]!.joined!.index).toBe(5);
    const others = [bookFrom(9, [OTHER, ME])];
    mergeBook(others, bookFrom(5), ME);
    expect(others[0]!.joined!.index).toBe(5);
  });
});
