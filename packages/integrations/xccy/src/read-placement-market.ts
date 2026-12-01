import {
  Address,
  Contract,
  nativeToScVal,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import {
  adapterListing,
  placementMarket,
  type PlacementMarket,
} from './placement-market.js';

const SIMULATION_FEE = '100';
const SIMULATION_TIMEOUT_SECONDS = 30;

export interface ReadPlacementMarketInput {
  sorobanRpcUrl: string;
  networkPassphrase: string;
  sourceAccount: string;
  adapterContractId: string;
  lockYieldContractId: string;
  token: string;
  marketId: Uint8Array;
  principal: bigint;
  ledgerTime: bigint;
}

export async function readPlacementMarket(
  input: ReadPlacementMarketInput,
): Promise<PlacementMarket | undefined> {
  const [approved, feeBuffer, quote, window, listing] = await Promise.all([
    simulate(input, input.lockYieldContractId, 'is_pool_approved', [
      lockYieldPoolId(input.marketId),
    ]),
    simulate(input, input.lockYieldContractId, 'calculate_fee', [
      lockYieldPoolId(input.marketId),
      nativeToScVal(input.principal, { type: 'i128' }),
    ]),
    simulate(input, input.lockYieldContractId, 'current_sqrt_price', [
      lockYieldPoolId(input.marketId),
    ]),
    simulate(input, input.lockYieldContractId, 'market_window', [
      lockYieldPoolId(input.marketId),
    ]),
    readAdapterListing(input),
  ]);
  const term = windowPair(window);
  if (!term) {
    return undefined;
  }
  return placementMarket({
    feeBuffer: asBigint(feeBuffer),
    quote: asBigint(quote),
    termStart: term.termStart,
    closingStart: term.closingStart,
    tokenListed: listing.tokenListed,
    marketListed: listing.marketListed,
    approved: approved === true,
    ledgerTime: input.ledgerTime,
  });
}

export function windowPair(
  value: unknown,
): { termStart: bigint; closingStart: bigint } | undefined {
  const pair = Array.isArray(value) ? value : undefined;
  const termStart = pair?.[0];
  const closingStart = pair?.[1];
  if (termStart === undefined || closingStart === undefined) {
    return undefined;
  }
  return { termStart: asBigint(termStart), closingStart: asBigint(closingStart) };
}

async function readAdapterListing(
  input: ReadPlacementMarketInput,
): Promise<{ tokenListed: boolean; marketListed: boolean }> {
  const server = rpcServer(input.sorobanRpcUrl);
  const tokenKey = storageKey(
    input.adapterContractId,
    'Token',
    new Address(input.token).toScVal(),
  );
  const marketKey = storageKey(
    input.adapterContractId,
    'Market',
    xdr.ScVal.scvBytes(Buffer.from(input.marketId)),
  );
  const found = await server.getLedgerEntries(tokenKey, marketKey);
  return adapterListing({
    token: input.token,
    tokenValue: entryValue(found.entries, tokenKey),
    marketValue: entryValue(found.entries, marketKey),
  });
}

function storageKey(
  contractId: string,
  variant: string,
  field: xdr.ScVal,
): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(variant), field]),
      durability: xdr.ContractDataDurability.persistent(),
    }),
  );
}

function entryValue(
  entries: readonly { key: xdr.LedgerKey; val: xdr.LedgerEntryData }[],
  key: xdr.LedgerKey,
): xdr.ScVal | undefined {
  const wanted = key.toXDR('base64');
  const found = entries.find((entry) => entry.key.toXDR('base64') === wanted);
  if (!found || found.val.switch() !== xdr.LedgerEntryType.contractData()) {
    return undefined;
  }
  return found.val.contractData().val();
}

async function simulate(
  input: ReadPlacementMarketInput,
  contractId: string,
  method: string,
  args: xdr.ScVal[],
): Promise<unknown> {
  const server = rpcServer(input.sorobanRpcUrl);
  const account = await server.getAccount(input.sourceAccount);
  const built = new TransactionBuilder(account, {
    fee: SIMULATION_FEE,
    networkPassphrase: input.networkPassphrase,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(SIMULATION_TIMEOUT_SECONDS)
    .build();
  const simulated = await server.simulateTransaction(built);
  if (rpc.Api.isSimulationError(simulated) || !simulated.result?.retval) {
    throw new Error('LockYield market could not be read.');
  }
  return scValToNative(simulated.result.retval);
}

function lockYieldPoolId(marketId: Uint8Array): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvBytes(Buffer.from(marketId))]);
}

function rpcServer(sorobanRpcUrl: string): rpc.Server {
  return new rpc.Server(sorobanRpcUrl, {
    allowHttp: sorobanRpcUrl.startsWith('http://'),
  });
}

function asBigint(value: unknown): bigint {
  if (
    typeof value === 'bigint' ||
    typeof value === 'number' ||
    typeof value === 'string'
  ) {
    return BigInt(value);
  }
  throw new Error('LockYield market could not be read.');
}
