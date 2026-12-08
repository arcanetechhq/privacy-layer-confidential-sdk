import {
  pinnedOutputAmount,
  type NotePlaintext,
  type PinnedNote,
} from '@arcanetech/privacy-sdk-automatization-plan';
import type { BoundNoteDeriver } from '../../ports/index.js';
import { mode001Accumulator } from '../notes/index.js';
import type { CreatorBuild } from './plan-drafts.js';

export function pin(
  plaintext: NotePlaintext,
  notes: BoundNoteDeriver,
  owner?: string,
): PinnedNote {
  const derived =
    owner === undefined ? notes.derive(plaintext) : notes.derive(plaintext, owner);
  return {
    plaintext,
    commitment: derived.commitment,
    nullifierHash: derived.nullifierHash,
  };
}

function noteTotal(notes: readonly PinnedNote[]): bigint {
  return pinnedOutputAmount({ pinnedOutputs: notes });
}

function outputsPinnedByRemainder(creator: CreatorBuild): PinnedNote[] {
  return creator.remainder === undefined
    ? [...creator.exits]
    : [...creator.exits, creator.remainder];
}

export function linkRemainders(
  creators: readonly CreatorBuild[],
  notes: BoundNoteDeriver,
): void {
  for (let index = creators.length - 1; index >= 1; index -= 1) {
    const spender = creators[index];
    const creator = creators[index - 1];
    if (!spender || !creator) {
      throw new Error('Missing Step while building a Remainder');
    }
    const needed =
      noteTotal(outputsPinnedByRemainder(spender)) +
      spender.freeTokens -
      spender.publicDeposit;
    if (needed <= 0n) {
      continue;
    }
    const remainder = pin(
      {
        amount: needed,
        accumulator: mode001Accumulator(outputsPinnedByRemainder(spender)),
      },
      notes,
    );
    creator.remainder = remainder;
    spender.incoming = remainder;
  }
}

export function addChange(
  creators: readonly CreatorBuild[],
  notes: BoundNoteDeriver,
): void {
  for (const creator of creators) {
    if (creator.incoming !== undefined) {
      continue;
    }
    const covered = creator.publicDeposit;
    const used =
      noteTotal(creator.exits) +
      (creator.remainder?.plaintext.amount ?? 0n) +
      creator.freeTokens;
    if (covered <= used) {
      continue;
    }
    creator.change = pin({ amount: covered - used, accumulator: '' }, notes);
  }
}
