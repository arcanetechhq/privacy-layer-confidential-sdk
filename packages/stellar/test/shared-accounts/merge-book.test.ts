import { describe, expect, it } from 'vitest';
import type { Book } from '../../src/shared-accounts/book.js';
import { mergeBook } from '../../src/shared-accounts/invitations.js';

const bookFrom = (index?: number): Book =>
  ({
    account: { id: 1n },
    teams: [],
    ...(index === undefined ? {} : { joined: { index } }),
  }) as unknown as Book;

describe('an invitation to a known account', () => {
  it.each([
    { known: undefined, found: 5, kept: 5 },
    { known: 5, found: 9, kept: 9 },
    { known: 9, found: 5, kept: 9 },
  ])('$found after $known leaves $kept', ({ known, found, kept }) => {
    const books = [bookFrom(known)];
    mergeBook(books, bookFrom(found));
    expect(books).toHaveLength(1);
    expect(books[0]!.joined!.index).toBe(kept);
  });
});
