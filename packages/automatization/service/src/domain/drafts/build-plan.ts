import {
  requireNoteRandom,
  type PinnedNote,
  type Plan,
  type Row,
  type Step,
} from '@arcanetech/privacy-sdk-automatization-plan';
import { mode010Accumulator } from '../notes/index.js';
import { addChange, linkRemainders, pin } from './creator-notes.js';
import {
  batchSizes,
  segmentsOf,
  type CreatorBuild,
  type ExitDraft,
  type PayoutDraft,
  type RowDraft,
  type SegmentDraft,
} from './plan-drafts.js';
import type { BoundNoteDeriver } from '../../ports/index.js';

function deriveExit(exit: ExitDraft, notes: BoundNoteDeriver): PinnedNote {
  return pin(
    {
      amount: exit.noteAmount,
      accumulator: mode010Accumulator(exit.account, exit.payoutAmount),
    },
    notes,
  );
}

function privateNote(exit: ExitDraft, notes: BoundNoteDeriver): PinnedNote {
  return pin({ amount: exit.payoutAmount, accumulator: '' }, notes, exit.account);
}

function publicCreator(
  segment: SegmentDraft,
  batch: number,
  slice: readonly ExitDraft[],
  notes: BoundNoteDeriver,
): CreatorBuild {
  if (batch === 0) {
    return {
      kind: 'deposit',
      draftIndex: segment.depositIndex,
      freeTokens: segment.deposit.freeTokens,
      interval: segment.deposit.interval,
      publicDeposit: segment.deposit.amount,
      exits: slice.map((exit) => deriveExit(exit, notes)),
    };
  }
  const owner = slice[0];
  if (!owner) {
    throw new Error('Missing Payout for an intermediate Transfer');
  }
  return {
    kind: 'transfer',
    draftIndex: owner.draftIndex,
    freeTokens: owner.transferFreeTokens,
    interval: owner.transferInterval,
    publicDeposit: 0n,
    exits: slice.map((exit) => deriveExit(exit, notes)),
  };
}

function privateCreators(
  segment: SegmentDraft,
  notes: BoundNoteDeriver,
): CreatorBuild[] {
  return segment.exits
    .filter((exit) => exit.delivery === 'private')
    .map((exit) => ({
      kind: 'private' as const,
      draftIndex: exit.draftIndex,
      freeTokens: exit.withdrawalFreeTokens,
      interval: exit.withdrawalInterval,
      publicDeposit: 0n,
      exits: [privateNote(exit, notes)],
    }));
}

function creatorsFor(
  segment: SegmentDraft,
  forwards: boolean,
  notes: BoundNoteDeriver,
): CreatorBuild[] {
  const exits = segment.exits.filter((exit) => exit.delivery === 'public');
  const sizes = batchSizes(exits.length, forwards);
  const creators: CreatorBuild[] = [];
  let cursor = 0;
  for (const [batch, take] of sizes.entries()) {
    const slice = exits.slice(cursor, cursor + take);
    cursor += take;
    creators.push(publicCreator(segment, batch, slice, notes));
  }
  return [...creators, ...privateCreators(segment, notes)];
}

function freeze(creator: CreatorBuild): Step {
  return {
    freeTokens: creator.freeTokens,
    interval: creator.interval,
    pinnedInputs: creator.incoming === undefined ? [] : [creator.incoming],
    pinnedOutputs: [
      ...creator.exits,
      ...(creator.remainder === undefined ? [] : [creator.remainder]),
      ...(creator.change === undefined ? [] : [creator.change]),
    ],
  };
}

function withdrawalFor(exit: ExitDraft, note: PinnedNote): Step {
  return {
    freeTokens: exit.withdrawalFreeTokens,
    interval: exit.withdrawalInterval,
    pinnedInputs: [note],
    pinnedOutputs: [],
  };
}

function incomingNeed(segment: SegmentDraft, outgoing: bigint): bigint {
  const sizes = batchSizes(segment.exits.length, outgoing > 0n);
  let transferFree = 0n;
  let cursor = sizes[0] ?? 0;
  for (let batch = 1; batch < sizes.length; batch += 1) {
    const owner = segment.exits[cursor];
    if (!owner) {
      throw new Error('Missing Payout for an intermediate Transfer');
    }
    transferFree += owner.transferFreeTokens;
    cursor += sizes[batch] ?? 0;
  }
  let exits = 0n;
  for (const exit of segment.exits) {
    exits += exit.noteAmount;
  }
  const needed =
    exits +
    segment.deposit.freeTokens +
    transferFree +
    outgoing -
    segment.deposit.amount;
  return needed > 0n ? needed : 0n;
}

function buildCreators(
  segments: readonly SegmentDraft[],
  notes: BoundNoteDeriver,
): CreatorBuild[] {
  const creators: CreatorBuild[] = [];
  let outgoing = 0n;
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index];
    if (!segment) {
      throw new Error('Missing Deposit while building a Plan');
    }
    creators.unshift(...creatorsFor(segment, outgoing > 0n, notes));
    outgoing = incomingNeed(segment, outgoing);
  }
  linkRemainders(creators, notes);
  addChange(creators, notes);
  return creators;
}

interface BuiltSteps {
  readonly deposits: Map<number, Step>;
  readonly transfers: Map<number, Step>;
  readonly withdrawals: Map<number, Step>;
}

function builtSteps(
  creators: readonly CreatorBuild[],
  segments: readonly SegmentDraft[],
): BuiltSteps {
  const built: BuiltSteps = {
    deposits: new Map(),
    transfers: new Map(),
    withdrawals: new Map(),
  };
  const exits = segments.flatMap((segment) =>
    segment.exits.filter((exit) => exit.delivery === 'public'),
  );
  let exitCursor = 0;
  for (const creator of creators) {
    if (creator.kind === 'private') {
      built.withdrawals.set(creator.draftIndex, freeze(creator));
      continue;
    }
    const steps = creator.kind === 'deposit' ? built.deposits : built.transfers;
    steps.set(creator.draftIndex, freeze(creator));
    for (const note of creator.exits) {
      const exit = exits[exitCursor];
      exitCursor += 1;
      if (!exit) {
        throw new Error('Missing Payout for a mode 010 note');
      }
      built.withdrawals.set(exit.draftIndex, withdrawalFor(exit, note));
    }
  }
  return built;
}

function payoutRow(row: PayoutDraft, index: number, built: BuiltSteps): Row {
  const withdrawal = built.withdrawals.get(index);
  if (!withdrawal) {
    throw new Error('Missing mode 010 note for a Payout');
  }
  const transfer = built.transfers.get(index);
  return {
    kind: 'payout',
    account: row.account,
    amount: row.amount,
    withdrawal,
    ...(transfer === undefined ? {} : { transfer }),
  };
}

function finishedPlan(rows: readonly Row[], noteRandom: string): Plan {
  return { noteRandom: requireNoteRandom(noteRandom), rows };
}

export function planFromDrafts(
  drafts: readonly RowDraft[],
  notes: BoundNoteDeriver,
  noteRandom: string,
): Plan {
  if (drafts[0]?.kind !== 'deposit') {
    throw new Error('Plan must start with an Initial Deposit');
  }
  const segments = segmentsOf(drafts);
  const built = builtSteps(buildCreators(segments, notes), segments);
  const rows = drafts.map((row, index): Row => {
    if (row.kind === 'payout') {
      return payoutRow(row, index, built);
    }
    const step = built.deposits.get(index);
    if (!step) {
      throw new Error('Missing Deposit Step');
    }
    return { kind: 'deposit', amount: row.amount, step };
  });
  return finishedPlan(rows, noteRandom);
}
