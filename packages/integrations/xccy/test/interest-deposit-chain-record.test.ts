import { describe, expect, it } from 'vitest';
import { interestDepositChainRecord } from '../src/index.js';

const LOCKED_RATE_WAD = 50_000_000_000_000_000n;
const EXIT_TIME = 1_735_689_600n;

describe('an Interest Deposit read from the Adapter', () => {
  it('keeps a zero record and a waiting credited payout', () => {
    expect(interestDepositChainRecord({ tag: 'None' })).toBeUndefined();
    expect(
      interestDepositChainRecord({
        principal: 0n,
        credited_payout: 0n,
        locked_rate: LOCKED_RATE_WAD,
        exit_time: EXIT_TIME,
      }),
    ).toEqual({
      principal: 0n,
      creditedPayout: 0n,
      lockedRateWad: LOCKED_RATE_WAD,
      exitTime: EXIT_TIME,
    });
    expect(
      interestDepositChainRecord({
        tag: 'Some',
        values: [
          {
            principal: 1000n,
            credited_payout: 1042n,
            locked_rate: LOCKED_RATE_WAD,
            exit_time: EXIT_TIME,
          },
        ],
      }),
    ).toEqual({
      principal: 1000n,
      creditedPayout: 1042n,
      lockedRateWad: LOCKED_RATE_WAD,
      exitTime: EXIT_TIME,
    });
  });
});
