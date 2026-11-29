import {
  Account,
  authorizeInvocation,
  Keypair,
  nativeToScVal,
  Operation,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import { contractFunction, poolCall } from './pool-call.js';

const ENVELOPE_FEE = '100';
const ENVELOPE_TIMEOUT_SECONDS = 30;
const EXIT_LEG_TYPE = {
  market_id: ['symbol', 'bytes'],
  position: ['symbol', 'address'],
} as const;

export function exitLegValue(
  legs: readonly { account: string; marketId: Uint8Array }[],
): xdr.ScVal {
  return nativeToScVal(
    legs.map((leg) => ({
      market_id: Buffer.from(leg.marketId),
      position: leg.account,
    })),
    { type: EXIT_LEG_TYPE as never },
  );
}

export function batchInvocation(input: {
  adapterContractId: string;
  functionName: string;
  args: xdr.ScVal[];
}): xdr.SorobanAuthorizedInvocation {
  return new xdr.SorobanAuthorizedInvocation({
    function: contractFunction(input.adapterContractId, input.functionName, input.args),
    subInvocations: [],
  });
}

export async function signedBatchEnvelope(input: {
  seeds: readonly Uint8Array[];
  invocation: xdr.SorobanAuthorizedInvocation;
  operationArgs: xdr.ScVal[];
  functionName: string;
  adapterContractId: string;
  proof?: Uint8Array;
  publicSignals?: Uint8Array;
  ciphertext?: Uint8Array;
  kytExpirationLedger?: number;
  kytSignature?: Uint8Array;
  relayAccount: string;
  networkPassphrase: string;
  sourceSequence: string;
  signatureExpirationLedger: number;
}): Promise<string> {
  const source = new Account(input.relayAccount, input.sourceSequence);
  return new TransactionBuilder(source, {
    fee: ENVELOPE_FEE,
    networkPassphrase: input.networkPassphrase,
  })
    .addOperation(
      Operation.invokeContractFunction({
        contract: input.adapterContractId,
        function: input.functionName,
        args: operationArgs(input),
        auth: await signEach(input),
      }),
    )
    .setTimeout(ENVELOPE_TIMEOUT_SECONDS)
    .build()
    .toXDR();
}

async function signEach(input: {
  seeds: readonly Uint8Array[];
  invocation: xdr.SorobanAuthorizedInvocation;
  networkPassphrase: string;
  signatureExpirationLedger: number;
}): Promise<xdr.SorobanAuthorizationEntry[]> {
  const entries: xdr.SorobanAuthorizationEntry[] = [];
  for (const seed of input.seeds) {
    entries.push(
      await authorizeInvocation({
        signer: Keypair.fromRawEd25519Seed(Buffer.from(seed)),
        validUntilLedgerSeq: input.signatureExpirationLedger,
        invocation: input.invocation,
        networkPassphrase: input.networkPassphrase,
      }),
    );
  }
  return entries;
}

function operationArgs(input: {
  operationArgs: xdr.ScVal[];
  proof?: Uint8Array;
  publicSignals?: Uint8Array;
  ciphertext?: Uint8Array;
  kytExpirationLedger?: number;
  kytSignature?: Uint8Array;
}): xdr.ScVal[] {
  if (!input.proof || !input.publicSignals || !input.ciphertext) {
    return [...input.operationArgs];
  }
  return [
    ...input.operationArgs,
    poolCall({
      proof: input.proof,
      publicSignals: input.publicSignals,
      ciphertext: input.ciphertext,
      kytExpirationLedger: input.kytExpirationLedger ?? 0,
      kytSignature: input.kytSignature ?? new Uint8Array(),
    }),
  ];
}
