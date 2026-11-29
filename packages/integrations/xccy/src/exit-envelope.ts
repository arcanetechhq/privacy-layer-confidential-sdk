import {
  Account,
  Address,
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

export async function signedExitEnvelope(input: {
  seed: Uint8Array;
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
  const authorization = await authorizeInvocation({
    signer: Keypair.fromRawEd25519Seed(Buffer.from(input.seed)),
    validUntilLedgerSeq: input.signatureExpirationLedger,
    invocation: input.invocation,
    networkPassphrase: input.networkPassphrase,
  });
  const source = new Account(input.relayAccount, input.sourceSequence);
  return new TransactionBuilder(source, {
    fee: ENVELOPE_FEE,
    networkPassphrase: input.networkPassphrase,
  })
    .addOperation(exitOperation(input, authorization))
    .setTimeout(ENVELOPE_TIMEOUT_SECONDS)
    .build()
    .toXDR();
}

export function settleInvocation(input: {
  adapterContractId: string;
  account: string;
  marketId: Uint8Array;
}): xdr.SorobanAuthorizedInvocation {
  return new xdr.SorobanAuthorizedInvocation({
    function: contractFunction(
      input.adapterContractId,
      'settle',
      settleArguments(input),
    ),
    subInvocations: [],
  });
}

export function settleArguments(input: {
  account: string;
  marketId: Uint8Array;
}): xdr.ScVal[] {
  return [
    new Address(input.account).toScVal(),
    nativeToScVal(Buffer.from(input.marketId), { type: 'bytes' }),
  ];
}

export function depositInvocation(input: {
  adapterContractId: string;
  marketId: Uint8Array;
  signedSignals: Uint8Array;
  ciphertext: Uint8Array;
}): xdr.SorobanAuthorizedInvocation {
  return new xdr.SorobanAuthorizedInvocation({
    function: contractFunction(input.adapterContractId, 'deposit', [
      nativeToScVal(Buffer.from(input.marketId), { type: 'bytes' }),
      nativeToScVal(Buffer.from(input.signedSignals), { type: 'bytes' }),
      nativeToScVal(Buffer.from(input.ciphertext), { type: 'bytes' }),
    ]),
    subInvocations: [],
  });
}

function exitOperation(
  input: {
    adapterContractId: string;
    functionName: string;
    operationArgs: xdr.ScVal[];
    proof?: Uint8Array;
    publicSignals?: Uint8Array;
    ciphertext?: Uint8Array;
    kytExpirationLedger?: number;
    kytSignature?: Uint8Array;
  },
  authorization: xdr.SorobanAuthorizationEntry,
): xdr.Operation {
  const args = [...input.operationArgs];
  if (input.proof && input.publicSignals && input.ciphertext) {
    args.push(
      poolCall({
        proof: input.proof,
        publicSignals: input.publicSignals,
        ciphertext: input.ciphertext,
        kytExpirationLedger: input.kytExpirationLedger ?? 0,
        kytSignature: input.kytSignature ?? new Uint8Array(),
      }),
    );
  }
  return Operation.invokeContractFunction({
    contract: input.adapterContractId,
    function: input.functionName,
    args,
    auth: [authorization],
  });
}
