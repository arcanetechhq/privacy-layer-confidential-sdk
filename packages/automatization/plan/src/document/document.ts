import { restorePlanValue } from '../serialization/index.js';

export interface NotePlaintext {
  readonly amount: bigint;
  readonly accumulator: string;
}

export interface PinnedNote {
  readonly plaintext: NotePlaintext;
  readonly commitment: string;
  readonly nullifierHash: string;
}

export interface Step {
  readonly freeTokens: bigint;
  readonly interval: bigint;
  readonly pinnedInputs: readonly PinnedNote[];
  readonly pinnedOutputs: readonly PinnedNote[];
  readonly transactionId?: string;
}

export interface Deposit {
  readonly kind: 'deposit';
  readonly amount: bigint;
  readonly step: Step;
}

export interface Payout {
  readonly kind: 'payout';
  readonly account: string;
  readonly amount: bigint;
  readonly withdrawal: Step;
  readonly transfer?: Step;
}

export type Row = Deposit | Payout;

export interface Plan {
  readonly noteRandom: string;
  readonly rows: readonly Row[];
}

export function requireNoteRandom(noteRandom: string): string {
  if (noteRandom.length === 0) {
    throw new Error('A Plan requires its note random');
  }
  return noteRandom;
}

export function withRows(plan: Plan, rows: readonly Row[]): Plan {
  return { noteRandom: plan.noteRandom, rows };
}

export function readPlan(value: unknown): Plan {
  const restored = restorePlanValue(value);
  if (!hasNoteRandom(restored)) {
    throw new Error('A Plan requires its note random');
  }
  return restored;
}

function hasNoteRandom(value: unknown): value is Plan {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (!Object.hasOwn(value, 'noteRandom') || !Object.hasOwn(value, 'rows')) {
    return false;
  }
  const record = value as { noteRandom?: unknown; rows?: unknown };
  return (
    typeof record.noteRandom === 'string' &&
    record.noteRandom.length > 0 &&
    Array.isArray(record.rows)
  );
}
