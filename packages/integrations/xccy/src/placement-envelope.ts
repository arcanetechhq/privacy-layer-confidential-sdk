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
import {
  placementTrustlineOperation,
  signPlacementAccountSetup,
} from './placement-account-setup.js';
import { contractFunction, poolCall } from './pool-call.js';

const ENVELOPE_FEE = '100';
const ENVELOPE_TIMEOUT_SECONDS = 30;
const CREATE_ACCOUNT_STARTING_BALANCE = '1';

export async function buildPlacementEnvelope(input: {
  seed: Uint8Array;
  account: string;
  adapterContractId: string;
  token: string;
  marketId: Uint8Array;
  amount: bigint;
  sqrtPriceLimit: bigint;
  signedSignals: Uint8Array;
  ciphertext: Uint8Array;
  proof: Uint8Array;
  publicSignals: Uint8Array;
  relayAccount: string;
  networkPassphrase: string;
  sourceSequence: string;
  signatureExpirationLedger: number;
  kytExpirationLedger: number;
  kytSignature: Uint8Array;
  trustline?: { assetCode: string; issuer: string };
}): Promise<string> {
  const authorization = await authorizeInvocation({
    signer: Keypair.fromRawEd25519Seed(Buffer.from(input.seed)),
    validUntilLedgerSeq: input.signatureExpirationLedger,
    invocation: openAuthorization(input),
    networkPassphrase: input.networkPassphrase,
  });
  const transaction = placementBuilder(input)
    .addOperation(openOperation(input, authorization))
    .setTimeout(ENVELOPE_TIMEOUT_SECONDS)
    .build();
  return signedEnvelope(transaction, input);
}

function placementBuilder(input: {
  account: string;
  relayAccount: string;
  networkPassphrase: string;
  sourceSequence: string;
  trustline?: { assetCode: string; issuer: string };
}): TransactionBuilder {
  const builder = new TransactionBuilder(
    new Account(input.relayAccount, input.sourceSequence),
    {
      fee: ENVELOPE_FEE,
      networkPassphrase: input.networkPassphrase,
    },
  ).addOperation(
    Operation.createAccount({
      destination: input.account,
      startingBalance: CREATE_ACCOUNT_STARTING_BALANCE,
    }),
  );
  if (input.trustline) {
    builder.addOperation(
      placementTrustlineOperation({
        account: input.account,
        assetCode: input.trustline.assetCode,
        issuer: input.trustline.issuer,
      }),
    );
  }
  return builder;
}

function signedEnvelope(
  transaction: ReturnType<TransactionBuilder['build']>,
  input: {
    seed: Uint8Array;
    relayAccount: string;
    sourceSequence: string;
    account: string;
    networkPassphrase: string;
    trustline?: { assetCode: string; issuer: string };
  },
): string {
  if (!input.trustline) {
    return transaction.toXdr();
  }
  const envelope = transaction.toEnvelope();
  if (envelope.type !== 'envelopeTypeTx') {
    return transaction.toXdr();
  }
  envelope.v1.signatures.push(
    signPlacementAccountSetup({
      relayAccount: input.relayAccount,
      sourceSequence: input.sourceSequence,
      account: input.account,
      assetCode: input.trustline.assetCode,
      issuer: input.trustline.issuer,
      networkPassphrase: input.networkPassphrase,
      seed: input.seed,
    }),
  );
  return envelope.toXdr('base64');
}

function openAuthorization(input: {
  adapterContractId: string;
  token: string;
  marketId: Uint8Array;
  account: string;
  amount: bigint;
  sqrtPriceLimit: bigint;
  signedSignals: Uint8Array;
  ciphertext: Uint8Array;
}): xdr.SorobanAuthorizedInvocation {
  return new xdr.SorobanAuthorizedInvocation({
    function: contractFunction(
      input.adapterContractId,
      'open',
      openAuthArguments(input),
    ),
    subInvocations: [tokenTransfer(input)],
  });
}

function tokenTransfer(input: {
  token: string;
  account: string;
  adapterContractId: string;
  amount: bigint;
}): xdr.SorobanAuthorizedInvocation {
  return new xdr.SorobanAuthorizedInvocation({
    function: contractFunction(input.token, 'transfer', [
      new Address(input.account).toScVal(),
      new Address(input.adapterContractId).toScVal(),
      nativeToScVal(input.amount, { type: 'i128' }),
    ]),
    subInvocations: [],
  });
}

function openAuthArguments(input: {
  token: string;
  marketId: Uint8Array;
  amount: bigint;
  sqrtPriceLimit: bigint;
  signedSignals: Uint8Array;
  ciphertext: Uint8Array;
}): xdr.ScVal[] {
  return [
    new Address(input.token).toScVal(),
    nativeToScVal(Buffer.from(input.marketId), { type: 'bytes' }),
    nativeToScVal(input.amount, { type: 'i128' }),
    nativeToScVal(input.sqrtPriceLimit, { type: 'u128' }),
    nativeToScVal(Buffer.from(input.signedSignals), { type: 'bytes' }),
    nativeToScVal(Buffer.from(input.ciphertext), { type: 'bytes' }),
  ];
}

function openOperation(
  input: {
    adapterContractId: string;
    account: string;
    token: string;
    marketId: Uint8Array;
    amount: bigint;
    sqrtPriceLimit: bigint;
    signedSignals: Uint8Array;
    proof: Uint8Array;
    publicSignals: Uint8Array;
    ciphertext: Uint8Array;
    kytExpirationLedger: number;
    kytSignature: Uint8Array;
  },
  authorization: xdr.SorobanAuthorizationEntry,
): xdr.Operation {
  const [token, marketId, amount, floor, signedSignals] = openAuthArguments(input);
  if (!token || !marketId || !amount || !floor || !signedSignals) {
    throw new Error('Open authorization is incomplete.');
  }
  return Operation.invokeContractFunction({
    contract: input.adapterContractId,
    function: 'open',
    args: [
      new Address(input.account).toScVal(),
      token,
      marketId,
      amount,
      floor,
      signedSignals,
      poolCall(input),
    ],
    auth: [authorization],
  });
}
