import { plainText, type Book } from './book.js';

/** Wallet addresses and the names the team gave them. */
export type People = (readonly [address: string, name: string])[];

export function readPeople(value: unknown): People {
  const pairs: unknown[] = Array.isArray(value) ? value : [];
  return pairs.flatMap((pair) => {
    const [address, name] = Array.isArray(pair) ? (pair as unknown[]) : [];
    return typeof address === 'string' && plainText(name)
      ? [[address, plainText(name)] as const]
      : [];
  });
}

/** Later names replace earlier ones. */
export const peopleOf = (book: Book): People => [
  ...new Map([
    ...book.people,
    ...book.items.flatMap(({ message }) =>
      message.kind === 'people' ? readPeople(message.people) : [],
    ),
  ]),
];

/** The name the team sees. */
export function teamName(book: Book): string {
  const renamed = book.items.findLast(({ message }) => message.kind === 'rename');
  return renamed?.message.kind === 'rename'
    ? plainText(renamed.message.name)
    : book.name;
}
