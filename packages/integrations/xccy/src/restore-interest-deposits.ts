import { deriveInterestDepositSeed } from './derive-interest-deposit-seed.js';
import { interestDepositAccount } from './interest-deposit-account.js';
import { interestDepositRow } from './interest-deposit-row.js';

export interface InterestDepositMarket {
  marketId: Uint8Array;
  tokenContractId: Uint8Array;
}

export interface InterestDepositQuery {
  account: string;
  marketId: Uint8Array;
  tokenContractId: Uint8Array;
}

export interface InterestDepositChainRecord {
  principal: bigint;
  creditedPayout: bigint;
  lockedRateWad: bigint;
  exitTime: bigint;
}

export interface RestoreInterestDepositsInput {
  spendScalars: readonly Uint8Array[];
  markets: readonly InterestDepositMarket[];
  read: (
    query: InterestDepositQuery,
  ) => Promise<InterestDepositChainRecord | undefined>;
}

export interface RestoredInterestDeposit {
  chainIndex: number;
  account: string;
  marketId: Uint8Array;
  tokenContractId: Uint8Array;
  principal: bigint;
  creditedPayout: bigint;
  lockedRate: string;
  exitTime: string;
}

interface ChainScan {
  input: RestoreInterestDepositsInput;
  scalarIndex: number;
  marketIndex: number;
  chainIndex: number;
  found: RestoredInterestDeposit[];
}

export async function restoreInterestDeposits(
  input: RestoreInterestDepositsInput,
): Promise<RestoredInterestDeposit[]> {
  return walk({
    input,
    scalarIndex: 0,
    marketIndex: 0,
    chainIndex: 0,
    found: [],
  });
}

async function walk(scan: ChainScan): Promise<RestoredInterestDeposit[]> {
  const spendScalar = scan.input.spendScalars.at(scan.scalarIndex);
  if (!spendScalar) {
    return scan.found;
  }
  const market = scan.input.markets.at(scan.marketIndex);
  if (!market) {
    return walk(nextScalar(scan));
  }
  const deposit = await readRecordedDeposit({
    read: scan.input.read,
    spendScalar,
    market,
    chainIndex: scan.chainIndex,
  });
  if (!deposit) {
    return walk(nextMarket(scan));
  }
  return walk({
    ...scan,
    chainIndex: scan.chainIndex + 1,
    found: [...scan.found, deposit],
  });
}

function nextScalar(scan: ChainScan): ChainScan {
  return {
    ...scan,
    scalarIndex: scan.scalarIndex + 1,
    marketIndex: 0,
    chainIndex: 0,
  };
}

function nextMarket(scan: ChainScan): ChainScan {
  return { ...scan, marketIndex: scan.marketIndex + 1, chainIndex: 0 };
}

async function readRecordedDeposit(input: {
  read: RestoreInterestDepositsInput['read'];
  spendScalar: Uint8Array;
  market: InterestDepositMarket;
  chainIndex: number;
}): Promise<RestoredInterestDeposit | undefined> {
  const query = await depositQuery(input);
  const chain = await input.read(query);
  if (!chain) {
    return undefined;
  }
  const row = interestDepositRow({
    principal: chain.principal,
    lockedRateWad: chain.lockedRateWad,
    exitTime: chain.exitTime,
  });
  return {
    chainIndex: input.chainIndex,
    account: query.account,
    marketId: input.market.marketId,
    tokenContractId: input.market.tokenContractId,
    principal: chain.principal,
    creditedPayout: chain.creditedPayout,
    lockedRate: row.lockedRate,
    exitTime: row.exitTime,
  };
}

async function depositQuery(input: {
  spendScalar: Uint8Array;
  market: InterestDepositMarket;
  chainIndex: number;
}): Promise<InterestDepositQuery> {
  const seed = await deriveInterestDepositSeed({
    spendScalar: input.spendScalar,
    marketId: input.market.marketId,
    tokenContractId: input.market.tokenContractId,
    chainIndex: input.chainIndex,
  });
  return {
    account: interestDepositAccount(seed),
    marketId: input.market.marketId,
    tokenContractId: input.market.tokenContractId,
  };
}
