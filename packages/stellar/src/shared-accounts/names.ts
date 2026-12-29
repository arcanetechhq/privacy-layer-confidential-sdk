import { plainText, type Book } from './book.js';

/** Wallet addresses and the names the team gave them. */
export type People = (readonly [address: string, name: string])[];

const MOST_CHARACTERS = 60;
/** A name must not look like the address of somebody else. */
const LIKE_ADDRESS = /[A-Z2-7]{20}/u;

const isName = (name: string): boolean =>
  name !== '' && name.length <= MOST_CHARACTERS && !LIKE_ADDRESS.test(name);

export function readPeople(value: unknown): People {
  const pairs: unknown[] = Array.isArray(value) ? value : [];
  return pairs.flatMap((pair) => {
    const [address, name] = Array.isArray(pair) ? (pair as unknown[]) : [];
    return typeof address === 'string' && isName(plainText(name))
      ? [[address, plainText(name)] as const]
      : [];
  });
}

/** The first name stays, so nobody can give a member the name of another one later. */
export const peopleOf = (book: Book): People => [
  ...new Map(
    [
      ...readPeople(book.people),
      ...book.items.flatMap(({ message }) =>
        message.kind === 'people' ? readPeople(message.people) : [],
      ),
    ].toReversed(),
  ),
];

/** The name the team sees. */
export function teamName(book: Book): string {
  const renamed = book.items.findLast(({ message }) => message.kind === 'rename');
  return renamed?.message.kind === 'rename'
    ? plainText(renamed.message.name)
    : book.name;
}
