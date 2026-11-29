import { describe, expect, it } from 'vitest';
import { runExitClick, type ExitRecord } from '../src/index.js';

const EXIT_TIME = 1_735_689_600n;

describe('batch-exit a token group', () => {
  it('deposits waiting credits before settlement, ten at a time, lowest chain index first', async () => {
    const calls: string[] = [];
    const records = new Map<number, ExitRecord>([
      [4, { chainIndex: 4, exitTime: EXIT_TIME }],
      [20, { chainIndex: 20, exitTime: EXIT_TIME + 1n }],
      [0, credit(0, 7n)],
      [2, credit(2, 40n)],
      [11, credit(11, 100n)],
      [30, credit(30, 1n)],
      [31, credit(31, 1n)],
      [32, credit(32, 1n)],
      [33, credit(33, 1n)],
      [34, credit(34, 1n)],
      [35, credit(35, 1n)],
      [36, credit(36, 1n)],
      [37, credit(37, 1n)],
    ]);

    await runExitClick({
      read: () => Promise.resolve([...records.values()]),
      ledgerTime: EXIT_TIME,
      settle: (batch) => {
        calls.push(`settle:${indexes(batch)}`);
        for (const chainIndex of batch.map((record) => record.chainIndex)) {
          records.set(chainIndex, credit(chainIndex, 50n));
        }
        return Promise.resolve();
      },
      deposit: (batch, amount) => {
        calls.push(`deposit:${indexes(batch)}:${amount.toString()}`);
        for (const chainIndex of batch.map((record) => record.chainIndex)) {
          records.set(chainIndex, credit(chainIndex, 0n));
        }
        return Promise.resolve();
      },
    });

    expect(calls).toEqual([
      'deposit:0,2,11,30,31,32,33,34,35,36:154',
      'deposit:37:1',
      'settle:4',
      'deposit:4:50',
    ]);
    expect(records.get(20)?.creditedPayout).toBeUndefined();
  });

  it('zeros a payout inside settlement and then deposits only the credited records', async () => {
    const calls: string[] = [];
    const records = new Map<number, ExitRecord>([
      [1, { chainIndex: 1, exitTime: EXIT_TIME }],
      [5, { chainIndex: 5, exitTime: EXIT_TIME }],
    ]);

    await runExitClick({
      read: () => Promise.resolve([...records.values()]),
      ledgerTime: EXIT_TIME,
      settle: (batch) => {
        calls.push(`settle:${indexes(batch)}`);
        records.set(1, credit(1, 0n));
        records.set(5, credit(5, 50n));
        return Promise.resolve();
      },
      deposit: (batch, amount) => {
        calls.push(`deposit:${indexes(batch)}:${amount.toString()}`);
        for (const chainIndex of batch.map((record) => record.chainIndex)) {
          records.set(chainIndex, credit(chainIndex, 0n));
        }
        return Promise.resolve();
      },
    });

    expect(calls).toEqual(['settle:1,5', 'deposit:5:50']);
  });

  it('stops on the first failing transaction and resumes the credits already waiting', async () => {
    const calls: string[] = [];
    let failDeposit = true;
    const records = new Map<number, ExitRecord>([
      [0, credit(0, 10n)],
      [3, credit(3, 20n)],
    ]);
    const click = () =>
      runExitClick({
        read: () => Promise.resolve([...records.values()]),
        ledgerTime: EXIT_TIME,
        settle: (batch) => {
          calls.push(`settle:${indexes(batch)}`);
          return Promise.resolve();
        },
        deposit: (batch, amount) => {
          calls.push(`deposit:${indexes(batch)}:${amount.toString()}`);
          if (failDeposit) {
            return Promise.reject(new Error('deposit failed'));
          }
          for (const chainIndex of batch.map((record) => record.chainIndex)) {
            records.set(chainIndex, credit(chainIndex, 0n));
          }
          return Promise.resolve();
        },
      });

    await expect(click()).rejects.toThrow('deposit failed');
    failDeposit = false;
    await click();

    expect(calls).toEqual(['deposit:0,3:30', 'deposit:0,3:30']);
  });

  it('leaves an Interest Deposit before its exit time out of the click', async () => {
    const calls: string[] = [];
    const records = new Map<number, ExitRecord>([
      [1, { chainIndex: 1, exitTime: EXIT_TIME + 1n }],
      [8, { chainIndex: 8, exitTime: EXIT_TIME }],
    ]);

    await runExitClick({
      read: () => Promise.resolve([...records.values()]),
      ledgerTime: EXIT_TIME,
      settle: (batch) => {
        calls.push(`settle:${indexes(batch)}`);
        records.set(8, credit(8, 9n));
        return Promise.resolve();
      },
      deposit: (batch, amount) => {
        calls.push(`deposit:${indexes(batch)}:${amount.toString()}`);
        records.set(8, credit(8, 0n));
        return Promise.resolve();
      },
    });

    expect(calls).toEqual(['settle:8', 'deposit:8:9']);
  });
});

function credit(chainIndex: number, amount: bigint): ExitRecord {
  return { chainIndex, exitTime: EXIT_TIME, creditedPayout: amount };
}

function indexes(records: readonly ExitRecord[]): string {
  return records.map((record) => record.chainIndex).join(',');
}
