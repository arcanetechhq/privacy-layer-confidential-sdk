import { nativeToScVal } from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import { deriveInterestDepositSeed } from './derive-interest-deposit-seed.js';
import {
  batchInvocation,
  exitLegValue,
  signedBatchEnvelope,
} from './exit-batch-envelope.js';
import { interestDepositAccount } from './interest-deposit-account.js';
import { placementAuthorization } from './placement-authorization.js';
import {
  assertPublicDepositPays,
  interestDepositRelayPackage,
  publicSignalBytes,
  publicSignalFields,
  SIX_BY_SIX_BINDING_STATE_ROOT_INDEX,
} from './placement-signals.js';

export interface ExitBatchLeg {
  spendScalar: Uint8Array;
  marketId: Uint8Array;
  tokenContractId: Uint8Array;
  chainIndex: number;
}

export interface ExitBatchTransaction {
  accounts: string[];
  envelope: string;
}

export interface ExitBatchContext {
  legs: readonly ExitBatchLeg[];
  adapterContractId: string;
  relayAccount: string;
  networkPassphrase: string;
  sourceSequence: string;
  signatureExpirationLedger: number;
}

export interface DepositBatchInput extends ExitBatchContext {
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

interface DerivedLeg {
  seed: Uint8Array;
  account: string;
  marketId: Uint8Array;
}

export async function settleBatchTransaction(
  input: ExitBatchContext,
): Promise<ExitBatchTransaction> {
  const derived = await derivedLegs(input.legs);
  const legs = exitLegValue(derived);
  return {
    accounts: accountsOf(derived),
    envelope: await signedBatchEnvelope({
      ...relayFields(input),
      seeds: seedsOf(derived),
      invocation: batchInvocation({
        adapterContractId: input.adapterContractId,
        functionName: 'settle_batch',
        args: [legs],
      }),
      operationArgs: [legs],
      functionName: 'settle_batch',
      adapterContractId: input.adapterContractId,
    }),
  };
}

export async function depositBatchTransaction(
  input: DepositBatchInput,
): Promise<ExitBatchTransaction> {
  const relay = interestDepositRelayPackage(input);
  assertPublicDepositPays({ relay, token: input.token, amount: input.amount });
  const authorization = await placementAuthorization({
    publicSignals: publicSignalFields(input.publicSignals),
    stateRootIndex: SIX_BY_SIX_BINDING_STATE_ROOT_INDEX,
    ciphertext: input.ciphertext,
  });
  const derived = await derivedLegs(input.legs);
  const legs = exitLegValue(derived);
  const signedSignals = nativeToScVal(Buffer.from(authorization.signedSignals), {
    type: 'bytes',
  });
  return {
    accounts: accountsOf(derived),
    envelope: await signedBatchEnvelope({
      ...relayFields(input),
      seeds: seedsOf(derived),
      invocation: batchInvocation({
        adapterContractId: input.adapterContractId,
        functionName: 'deposit_batch',
        args: [
          legs,
          signedSignals,
          nativeToScVal(Buffer.from(input.ciphertext), { type: 'bytes' }),
        ],
      }),
      operationArgs: [legs, signedSignals],
      functionName: 'deposit_batch',
      adapterContractId: input.adapterContractId,
      proof: input.proof,
      publicSignals: publicSignalBytes(input.publicSignals),
      ciphertext: input.ciphertext,
      kytExpirationLedger: input.kytExpirationLedger,
      kytSignature: input.kytSignature,
    }),
  };
}

async function derivedLegs(legs: readonly ExitBatchLeg[]): Promise<DerivedLeg[]> {
  const derived: DerivedLeg[] = [];
  for (const leg of legs) {
    const seed = await deriveInterestDepositSeed(leg);
    derived.push({
      seed,
      account: interestDepositAccount(seed),
      marketId: leg.marketId,
    });
  }
  return derived;
}

function relayFields(input: ExitBatchContext) {
  return {
    relayAccount: input.relayAccount,
    networkPassphrase: input.networkPassphrase,
    sourceSequence: input.sourceSequence,
    signatureExpirationLedger: input.signatureExpirationLedger,
  };
}

function seedsOf(legs: readonly DerivedLeg[]): Uint8Array[] {
  return legs.map((leg) => leg.seed);
}

function accountsOf(legs: readonly DerivedLeg[]): string[] {
  return legs.map((leg) => leg.account);
}
