const EXIT_BATCH = 10;

export interface ExitRecord {
  chainIndex: number;
  exitTime: bigint;
  creditedPayout?: bigint;
  marketId?: string;
}

export type ExitStep =
  | { kind: 'done' }
  | { kind: 'settle'; records: ExitRecord[] }
  | { kind: 'deposit'; records: ExitRecord[]; amount: bigint };

function nextExitStep(input: {
  records: readonly ExitRecord[];
  ledgerTime: bigint;
}): ExitStep {
  const credits = batch(input.records.filter((record) => hasCredit(record)));
  if (credits.length > 0) {
    return {
      kind: 'deposit',
      records: credits,
      amount: creditTotal(credits),
    };
  }
  const pending = batch(
    input.records.filter((record) => maturedOpen(record, input.ledgerTime)),
  );
  if (pending.length === 0) {
    return { kind: 'done' };
  }
  return {
    kind: 'settle',
    records: pending,
  };
}

export async function runExitClick(input: {
  read: () => Promise<readonly ExitRecord[]>;
  ledgerTime: bigint;
  settle: (records: readonly ExitRecord[]) => Promise<void>;
  deposit: (records: readonly ExitRecord[], amount: bigint) => Promise<void>;
}): Promise<void> {
  for (;;) {
    const step = nextExitStep({
      records: await input.read(),
      ledgerTime: input.ledgerTime,
    });
    if (step.kind === 'done') {
      return;
    }
    if (step.kind === 'settle') {
      await input.settle(step.records);
      continue;
    }
    await input.deposit(step.records, step.amount);
  }
}

function hasCredit(record: ExitRecord): boolean {
  return record.creditedPayout !== undefined && record.creditedPayout > 0n;
}

function maturedOpen(record: ExitRecord, ledgerTime: bigint): boolean {
  return record.creditedPayout === undefined && record.exitTime <= ledgerTime;
}

function batch(records: readonly ExitRecord[]): ExitRecord[] {
  const ordered: ExitRecord[] = [];
  for (const record of records) {
    const index = ordered.findIndex((item) => item.chainIndex > record.chainIndex);
    if (index === -1) {
      ordered.push(record);
    } else {
      ordered.splice(index, 0, record);
    }
  }
  return ordered.slice(0, EXIT_BATCH);
}

function creditTotal(records: readonly ExitRecord[]): bigint {
  let total = 0n;
  for (const record of records) {
    total += record.creditedPayout ?? 0n;
  }
  return total;
}
