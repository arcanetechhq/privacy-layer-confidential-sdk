import {
  Address,
  Contract,
  nativeToScVal,
  rpc,
  scValToNative,
  TransactionBuilder,
} from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import { interestDepositChainRecord } from './chain-record.js';
import { interestDepositRow } from './interest-deposit-row.js';
import type { InterestDepositChainRecord } from './restore-interest-deposits.js';

const SIMULATION_FEE = '100';
const SIMULATION_TIMEOUT_SECONDS = 30;

export function openedInterestDeposit(value: unknown): {
  principal: string;
  lockedRate: string;
  exitTime: string;
  amount: string;
  creditedPayout?: string;
} {
  return interestDepositRow(interestDepositFromRead(value));
}

type AdapterRead = {
  sorobanRpcUrl: string;
  networkPassphrase: string;
  sourceAccount: string;
  adapterContractId: string;
  position: string;
  marketId: Uint8Array;
};

export async function readInterestDeposit(input: AdapterRead): Promise<{
  principal: string;
  lockedRate: string;
  exitTime: string;
  amount: string;
  creditedPayout?: string;
}> {
  const value = await simulateAdapter(input, 'interest_deposit');
  if (value === undefined || value === null) {
    throw new Error('Interest Deposit could not be read back.');
  }
  return openedInterestDeposit(value);
}

export async function readInterestDepositRecorded(
  input: AdapterRead,
): Promise<boolean> {
  return (await simulateAdapter(input, 'recorded')) === true;
}

export async function readInterestDepositRecord(
  input: AdapterRead,
): Promise<InterestDepositChainRecord | undefined> {
  return interestDepositChainRecord(await simulateAdapter(input, 'interest_deposit'));
}

function interestDepositFromRead(value: unknown): {
  principal: bigint;
  lockedRateWad: bigint;
  exitTime: bigint;
  creditedPayout?: bigint;
} {
  if (!isRecord(value)) {
    throw new Error('Interest Deposit could not be read back.');
  }
  const creditedPayout = optionalBigint(value.credited_payout);
  return {
    principal: asBigint(value.principal),
    lockedRateWad: asBigint(value.locked_rate),
    exitTime: asBigint(value.exit_time),
    ...(creditedPayout === undefined ? {} : { creditedPayout }),
  };
}

async function simulateAdapter(input: AdapterRead, method: string): Promise<unknown> {
  const server = new rpc.Server(input.sorobanRpcUrl, {
    allowHttp: input.sorobanRpcUrl.startsWith('http://'),
  });
  const account = await server.getAccount(input.sourceAccount);
  const built = new TransactionBuilder(account, {
    fee: SIMULATION_FEE,
    networkPassphrase: input.networkPassphrase,
  })
    .addOperation(
      new Contract(input.adapterContractId).call(
        method,
        new Address(input.position).toScVal(),
        nativeToScVal(Buffer.from(input.marketId), { type: 'bytes' }),
      ),
    )
    .setTimeout(SIMULATION_TIMEOUT_SECONDS)
    .build();
  const simulated = await server.simulateTransaction(built);
  if (rpc.Api.isSimulationError(simulated)) {
    throw new Error('Interest Deposit could not be read back.');
  }
  if (!simulated.result?.retval) {
    return undefined;
  }
  return scValToNative(simulated.result.retval);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function optionalBigint(value: unknown): bigint | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  return asBigint(value);
}

function asBigint(value: unknown): bigint {
  if (
    typeof value === 'bigint' ||
    typeof value === 'number' ||
    typeof value === 'string'
  ) {
    return BigInt(value);
  }
  throw new Error('Interest Deposit could not be read back.');
}
