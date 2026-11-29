import { describe, expect, it } from 'vitest';
import {
  deriveInterestDepositSeed,
  interestDepositAccount,
  restoreInterestDeposits,
  type InterestDepositMarket,
} from '../src/index.js';

const SPEND_SCALAR = new Uint8Array(32).fill(1);
const MARKET = new Uint8Array(32).fill(2);
const OTHER_MARKET = new Uint8Array(32).fill(6);
const TOKEN = new Uint8Array(32).fill(3);
const LOCKED_RATE_WAD = 50_000_000_000_000_000n;
const EXIT_TIME = 1_735_689_600n;
const OPEN_PRINCIPAL = 1000n;
const WAITING_CREDIT = 1042n;
const ZERO = 0n;
const GAP_INDEX = 4;

describe('a restored xccy Interest Deposit list', () => {
  it('lists a zero record and a waiting credited payout with the placement rate and exit time', async () => {
    const open = await chainAccount(SPEND_SCALAR, MARKET, TOKEN, 0);
    const waiting = await chainAccount(SPEND_SCALAR, MARKET, TOKEN, 1);
    const zeroed = await chainAccount(SPEND_SCALAR, MARKET, TOKEN, 2);
    const gap = await chainAccount(SPEND_SCALAR, MARKET, TOKEN, GAP_INDEX);
    const otherMarket = await chainAccount(SPEND_SCALAR, OTHER_MARKET, TOKEN, 0);
    const records = new Map<string, ChainRecord>([
      [open, record(OPEN_PRINCIPAL, ZERO)],
      [waiting, record(OPEN_PRINCIPAL, WAITING_CREDIT)],
      [zeroed, record(ZERO, ZERO)],
      [gap, record(7n, ZERO)],
      [otherMarket, record(5n, ZERO)],
    ]);

    const restored = await restoreInterestDeposits({
      spendScalars: [SPEND_SCALAR],
      markets: [market(MARKET, TOKEN), market(OTHER_MARKET, TOKEN)],
      read: (query) => Promise.resolve(records.get(query.account)),
    });

    expect(restored).toEqual([
      restoredRow({
        chainIndex: 0,
        account: open,
        marketId: MARKET,
        tokenContractId: TOKEN,
        principal: OPEN_PRINCIPAL,
        creditedPayout: ZERO,
      }),
      restoredRow({
        chainIndex: 1,
        account: waiting,
        marketId: MARKET,
        tokenContractId: TOKEN,
        principal: OPEN_PRINCIPAL,
        creditedPayout: WAITING_CREDIT,
      }),
      restoredRow({
        chainIndex: 2,
        account: zeroed,
        marketId: MARKET,
        tokenContractId: TOKEN,
        principal: ZERO,
        creditedPayout: ZERO,
      }),
      restoredRow({
        chainIndex: 0,
        account: otherMarket,
        marketId: OTHER_MARKET,
        tokenContractId: TOKEN,
        principal: 5n,
        creditedPayout: ZERO,
      }),
    ]);
    expect(restored.some((item) => item.account === gap)).toBe(false);
  });
});

type ChainRecord = {
  principal: bigint;
  creditedPayout: bigint;
  lockedRateWad: bigint;
  exitTime: bigint;
};

function market(
  marketId: Uint8Array,
  tokenContractId: Uint8Array,
): InterestDepositMarket {
  return { marketId, tokenContractId };
}

function record(principal: bigint, creditedPayout: bigint): ChainRecord {
  return {
    principal,
    creditedPayout,
    lockedRateWad: LOCKED_RATE_WAD,
    exitTime: EXIT_TIME,
  };
}

function restoredRow(input: {
  chainIndex: number;
  account: string;
  marketId: Uint8Array;
  tokenContractId: Uint8Array;
  principal: bigint;
  creditedPayout: bigint;
}) {
  return {
    ...input,
    lockedRate: '0.05',
    exitTime: '1735689600',
  };
}

async function chainAccount(
  spendScalar: Uint8Array,
  marketId: Uint8Array,
  tokenContractId: Uint8Array,
  chainIndex: number,
): Promise<string> {
  return interestDepositAccount(
    await deriveInterestDepositSeed({
      spendScalar,
      marketId,
      tokenContractId,
      chainIndex,
    }),
  );
}
