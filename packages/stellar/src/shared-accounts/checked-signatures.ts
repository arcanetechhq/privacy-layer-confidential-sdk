import type { Book, Item } from './book.js';
import { core, type Signature } from './core.js';

const answers = new WeakMap<object, Map<string, boolean>>();

/** Checking a signature takes long, and the same ones are looked at again and again. `subject`: all it is checked for. */
export function checkOnce(
  signature: object,
  subject: string,
  check: () => boolean,
): boolean {
  const known = answers.get(signature) ?? new Map<string, boolean>();
  const isGood = known.get(subject) ?? check();
  known.set(subject, isGood);
  answers.set(signature, known);
  return isGood;
}

export const isGoodSignature = (signature: Signature, message: bigint): boolean =>
  checkOnce(signature, String(message), () =>
    core.verifyFieldMessage(signature, message),
  );

function signatureOf({ message }: Item): object | undefined {
  if (message.kind === 'approval') {
    return message.signature;
  }
  return message.kind === 'confirmation' ? message.confirmation : undefined;
}

/** The answers are kept with the book, which only this device can write. */
export const withAnswers = (book: Book): Book => ({
  ...book,
  items: book.items.map((item) => {
    const signature = signatureOf(item);
    const known = signature && answers.get(signature);
    return known ? { ...item, checked: [...known] } : item;
  }),
});

export function recallAnswers({ items }: Book): void {
  for (const item of items) {
    const signature = signatureOf(item);
    if (signature && item.checked) {
      answers.set(signature, new Map(item.checked));
    }
  }
}
