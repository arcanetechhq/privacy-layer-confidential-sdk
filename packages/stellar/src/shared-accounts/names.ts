import { StrKey } from '@stellar/stellar-sdk';
import { plainText, type Book } from './book.js';

/** Wallet addresses and the names the team gave them. */
export type People = (readonly [address: string, name: string])[];

const MOST_CHARACTERS = 60;
/** A name must not look like the address of somebody else, whole or shortened. */
const LIKE_ADDRESS = /[a-z2-7]{24}|^[gmc][a-z2-7]{3,}\s*(?:\.{2,}|…)/iu;
const INVISIBLE = /\p{C}/u;

const isName = (name: string): boolean =>
  name.trim() !== '' &&
  name.length <= MOST_CHARACTERS &&
  !INVISIBLE.test(name) &&
  !LIKE_ADDRESS.test(name);

export function readPeople(value: unknown): People {
  const pairs: unknown[] = Array.isArray(value) ? value : [];
  return pairs.flatMap((pair) => {
    const [address, name] = Array.isArray(pair) ? (pair as unknown[]) : [];
    return typeof address === 'string' &&
      StrKey.isValidEd25519PublicKey(address) &&
      isName(plainText(name))
      ? [[address, plainText(name)] as const]
      : [];
  });
}

const sameName = (name: string) => name.normalize('NFKC').trim().toLowerCase();

/** The first name stays and belongs to one person, so nobody can later pass for another member. */
export function peopleOf(book: Book): People {
  const told = [
    ...readPeople(book.people),
    ...book.items.flatMap(({ message }) =>
      message.kind === 'people' ? readPeople(message.people) : [],
    ),
  ];
  const people = new Map<string, string>();
  const taken = new Set<string>();
  for (const [address, name] of told) {
    if (!people.has(address) && !taken.has(sameName(name))) {
      people.set(address, name);
      taken.add(sameName(name));
    }
  }
  return [...people];
}

/** The name the team sees. */
export function teamName(book: Book): string {
  const renamed = book.items.findLast(({ message }) => message.kind === 'rename');
  return renamed?.message.kind === 'rename'
    ? plainText(renamed.message.name)
    : book.name;
}
