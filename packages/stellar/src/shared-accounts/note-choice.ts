import { addressPair, samePoint, type PlacedNote } from './core.js';
import { SharedAccountError } from './errors.js';
import type { PaymentMessage } from './messages.js';
import { kindOf, refusePayee } from './requests.js';

const NOTES_PER_OPERATION = 2;

export const total = (values: readonly bigint[]): bigint =>
  values.reduce((sum, value) => sum + value, 0n);
const worth = (notes: readonly PlacedNote[]): bigint =>
  total(notes.map(({ value }) => value));

/** The parts one operation can spend at most. */
export const largest = (values: readonly bigint[]): bigint[] =>
  values.toSorted((a, b) => (a < b ? -1 : 1)).slice(-NOTES_PER_OPERATION);
const byValue = (a: PlacedNote, b: PlacedNote): number => {
  if (a.value === b.value) {
    return a.index - b.index;
  }
  return a.value < b.value ? -1 : 1;
};

/** The smallest single note that is enough, or the two notes with the smallest sum that is enough. */
function chooseNotes(money: readonly PlacedNote[], needed: bigint): PlacedNote[] {
  if (needed === 0n) {
    return [];
  }
  const sorted = money.toSorted(byValue);
  const single = sorted.find(({ value }) => value >= needed);
  if (single) {
    return [single];
  }
  let best: PlacedNote[] | undefined;
  for (let low = 0, high = sorted.length - 1; low < high;) {
    const pair = [sorted[low]!, sorted[high]!];
    const sum = worth(pair);
    if (sum < needed) {
      low += 1;
      continue;
    }
    if (!best || sum < worth(best)) {
      best = pair;
    }
    high -= 1;
  }
  if (best) {
    return best;
  }
  throw worth(sorted) >= needed
    ? new SharedAccountError(
        'merge_first',
        'The money is split into small parts. Merge two of them first.',
      )
    : new SharedAccountError(
        'not_enough_money',
        'The account does not have enough money.',
      );
}

export function notesFor(
  message: PaymentMessage,
  money: readonly PlacedNote[],
): PlacedNote[] {
  if (kindOf(message.request) === 'merge') {
    const asset = message.asset ? addressPair(message.asset) : undefined;
    const parts = money.filter((note) => asset && samePoint(note.asset, asset));
    if (parts.length < NOTES_PER_OPERATION) {
      throw new SharedAccountError('nothing_to_merge', 'There is nothing to merge.');
    }
    return parts.toSorted(byValue).slice(-NOTES_PER_OPERATION);
  }
  const { payouts, withdrawal } = message.request;
  const outs = [...payouts, withdrawal].filter(({ value }) => value > 0n);
  const asset = outs[0]?.asset;
  if (!asset || outs.some((out) => !samePoint(out.asset, asset))) {
    return refusePayee();
  }
  return chooseNotes(
    money.filter((note) => samePoint(note.asset, asset)),
    outs.reduce((sum, { value }) => sum + value, 0n),
  );
}

/** A team change also joins two parts of the money, so the account does not fall apart into small notes. */
export function notesForChange(money: readonly PlacedNote[]): PlacedNote[] {
  const byAsset = new Map<string, PlacedNote[]>();
  for (const note of money) {
    const key = note.asset.join(',');
    byAsset.set(key, [...(byAsset.get(key) ?? []), note]);
  }
  const [parts = []] = [...byAsset.values()].toSorted((a, b) => b.length - a.length);
  return parts.length < NOTES_PER_OPERATION
    ? []
    : parts.toSorted(byValue).slice(-NOTES_PER_OPERATION);
}
