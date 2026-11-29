import { nativeToScVal } from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import { deriveInterestDepositSeed } from './derive-interest-deposit-seed.js';
import {
  depositInvocation,
  settleArguments,
  settleInvocation,
  signedExitEnvelope,
} from './exit-envelope.js';
import { interestDepositAccount } from './interest-deposit-account.js';
import { placementAuthorization } from './placement-authorization.js';
import {
  assertPublicDepositPays,
  interestDepositRelayPackage,
  publicSignalBytes,
  publicSignalFields,
  SIX_BY_SIX_BINDING_STATE_ROOT_INDEX,
} from './placement-signals.js';

export interface ExitTransaction {
  account: string;
  envelope: string;
}

export interface SettleTransactionInput {
  spendScalar: Uint8Array;
  marketId: Uint8Array;
  tokenContractId: Uint8Array;
  chainIndex: number;
  adapterContractId: string;
  relayAccount: string;
  networkPassphrase: string;
  sourceSequence: string;
  signatureExpirationLedger: number;
}

export interface DepositTransactionInput extends SettleTransactionInput {
  amount: bigint;
  publicSignals: string;
  ciphertext: Uint8Array;
  proof: Uint8Array;
  token: string;
  poolContractId: string;
  kytExpirationLedger: number;
  kytSignature: Uint8Array;
  applicationIdHints: string[];
}

export async function settleTransaction(
  input: SettleTransactionInput,
): Promise<ExitTransaction> {
  const derived = await derivedPosition(input);
  return {
    account: derived.account,
    envelope: await signedExitEnvelope({
      ...input,
      seed: derived.seed,
      functionName: 'settle',
      invocation: settleInvocation({ ...input, account: derived.account }),
      operationArgs: settleArguments({ ...input, account: derived.account }),
    }),
  };
}

export async function depositTransaction(
  input: DepositTransactionInput,
): Promise<ExitTransaction> {
  const derived = await derivedPosition(input);
  const relay = interestDepositRelayPackage(input);
  assertPublicDepositPays({ relay, token: input.token, amount: input.amount });
  const authorization = await placementAuthorization({
    publicSignals: publicSignalFields(input.publicSignals),
    stateRootIndex: SIX_BY_SIX_BINDING_STATE_ROOT_INDEX,
    ciphertext: input.ciphertext,
  });
  return {
    account: derived.account,
    envelope: await signedExitEnvelope({
      seed: derived.seed,
      functionName: 'deposit',
      invocation: depositInvocation({
        adapterContractId: input.adapterContractId,
        marketId: input.marketId,
        signedSignals: authorization.signedSignals,
        ciphertext: input.ciphertext,
      }),
      operationArgs: [
        ...settleArguments({ account: derived.account, marketId: input.marketId }),
        nativeToScVal(Buffer.from(authorization.signedSignals), { type: 'bytes' }),
      ],
      adapterContractId: input.adapterContractId,
      proof: input.proof,
      publicSignals: publicSignalBytes(input.publicSignals),
      ciphertext: input.ciphertext,
      kytExpirationLedger: input.kytExpirationLedger,
      kytSignature: input.kytSignature,
      relayAccount: input.relayAccount,
      networkPassphrase: input.networkPassphrase,
      sourceSequence: input.sourceSequence,
      signatureExpirationLedger: input.signatureExpirationLedger,
    }),
  };
}

async function derivedPosition(input: {
  spendScalar: Uint8Array;
  marketId: Uint8Array;
  tokenContractId: Uint8Array;
  chainIndex: number;
}): Promise<{ seed: Uint8Array; account: string }> {
  const seed = await deriveInterestDepositSeed(input);
  return { seed, account: interestDepositAccount(seed) };
}
