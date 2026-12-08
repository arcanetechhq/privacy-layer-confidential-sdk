import {
  pinnedOutputAmount,
  withRows,
  type Plan,
} from '@arcanetech/privacy-sdk-automatization-plan';
import { planFromDrafts, type RowDraft } from '../../domain/drafts/index.js';
import { draftPlanNotes } from '../../domain/notes/index.js';
import type { ComposeInput, NoteDeriver } from '../../ports/index.js';

export function compose(input: ComposeInput, notes: NoteDeriver): Plan {
  const drafts: RowDraft[] = [
    {
      kind: 'deposit',
      amount: 0n,
      freeTokens: input.freeTokenFloor,
      interval: 0n,
    },
  ];
  for (const recipient of input.recipients) {
    drafts.push({
      kind: 'payout',
      account: recipient.account,
      amount: recipient.amount,
      delivery: recipient.delivery === 'private' ? 'private' : 'public',
      transferFreeTokens: input.freeTokenFloor,
      transferInterval: input.standardInterval,
      withdrawalFreeTokens: input.freeTokenFloor,
      withdrawalInterval: input.standardInterval,
    });
  }
  const drafted = draftPlanNotes(notes);
  const built = planFromDrafts(drafts, drafted.notes, drafted.noteRandom);
  const initial = built.rows[0];
  if (initial?.kind !== 'deposit') {
    throw new Error('Plan must start with an Initial Deposit');
  }
  // The chain was built from the end. This Deposit brings that Remainder plus its own Free tokens.
  return withRows(built, [
    {
      ...initial,
      amount: pinnedOutputAmount(initial.step) + initial.step.freeTokens,
    },
    ...built.rows.slice(1),
  ]);
}
