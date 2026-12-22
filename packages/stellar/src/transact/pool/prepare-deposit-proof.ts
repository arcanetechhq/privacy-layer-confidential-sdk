import {
  randomFrDecimal253,
  scalarHexToFrDecimal,
  type CoinData,
  type PrivacyPoolSDK,
} from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { merkleRootBufferToFrDecimal } from '../merkle/field-decimal.js';
import { recipientPublicKeysDecimalFromPrivateAddress } from '../private-address/codec.js';
import {
  buildPublicDepositLegs,
  withTokenAddressPublicInputs,
} from '../proofs/transaction-input.js';
import { buildPoolTransactionAuditParameters } from '../audit/parameters.js';
import {
  buildApplicationIdHints,
  padDepositSlotsToLayout,
  padPublicLegsToLayout,
  padWithdrawSlotsToLayout,
} from '../zk/slots.js';
import type { ProofResult } from './proof-types.js';
import { evidenceForPreparedDeposit } from './deposit-spend-binding.js';
import { appendFeeOutputSlot, type FeeOutputSpec } from '../fees/append-fee-output.js';
import type { AlignedDepositSlot } from './proof-types.js';

export type PrepareDepositTransactProofInput = {
  sdk: PrivacyPoolSDK;
  applicationId: string;
  auditPublicKey?: [string, string];
  privateAddressStpl1: string;
  coin: CoinData;
  depositScalarHex: string;
  merkleRootBytes: Buffer;
  tokenAddress: string;
  publicDepositStroops?: bigint;
  feeOutput?: FeeOutputSpec;
  ownerSpendScalarHex: string;
  zkConfigNonce: bigint;
  spendBinding?: {
    network: string;
    poolAddress: string;
  };
  buildAlignedDepositSlot: (parameters: {
    privateAddressStpl1: string;
    amountStroops: bigint;
    tokenAddress: string;
    ownerSpendScalarHex?: string;
  }) => Promise<AlignedDepositSlot>;
};

function userDepositSlot(input: PrepareDepositTransactProofInput) {
  return {
    value: input.coin.value,
    nullifier: input.coin.nullifier,
    ephemeralKeyScalar: scalarHexToFrDecimal(input.depositScalarHex),
    asset: [input.coin.asset_hi, input.coin.asset_lo] as [string, string],
    applicationId: input.applicationId,
    recipientPublicKeys: recipientPublicKeysDecimalFromPrivateAddress(
      input.privateAddressStpl1,
    ) as [string, string],
    nkCommit: input.sdk.nullifierKeyCommitmentFromSpendScalarDecimal(
      scalarHexToFrDecimal(input.ownerSpendScalarHex),
    ),
  };
}

function outputApplicationIds(input: {
  applicationId: string;
  hasFeeOutput: boolean;
}): string[] {
  if (input.hasFeeOutput) {
    return [input.applicationId, input.applicationId];
  }
  return [input.applicationId];
}

async function finishDepositProof(input: {
  source: PrepareDepositTransactProofInput;
  proof: Awaited<
    ReturnType<PrepareDepositTransactProofInput['sdk']['proveTransaction']>
  >;
  deposits: ReturnType<typeof padDepositSlotsToLayout>;
  stateRoot: string;
  hasFeeOutput: boolean;
}): Promise<ProofResult> {
  const evidence = await evidenceForPreparedDeposit({
    sdk: input.source.sdk,
    zkConfigNonce: input.source.zkConfigNonce,
    stateRootDecimal: input.stateRoot,
    slots: input.deposits,
    ...(input.source.auditPublicKey
      ? { auditPublicKey: input.source.auditPublicKey }
      : {}),
    ...input.source.spendBinding,
  });
  return {
    ...input.proof,
    ...evidence,
    applicationIdsPlaintext: buildApplicationIdHints({
      sdk: input.source.sdk,
      inputIds: [],
      outputIds: outputApplicationIds({
        applicationId: input.source.applicationId,
        hasFeeOutput: input.hasFeeOutput,
      }),
    }),
  };
}

export async function proveDepositTransact(
  input: PrepareDepositTransactProofInput,
): Promise<ProofResult> {
  const publicDeposit = (
    input.publicDepositStroops ?? BigInt(input.coin.value)
  ).toString();
  const withFee = await appendFeeOutputSlot({
    deposits: [userDepositSlot(input)],
    tokenAddress: input.tokenAddress,
    buildAlignedDepositSlot: (slot) =>
      input.buildAlignedDepositSlot({
        ...slot,
        ownerSpendScalarHex: input.ownerSpendScalarHex,
      }),
    ...(input.feeOutput ? { feeOutput: input.feeOutput } : {}),
  });
  const audit = buildPoolTransactionAuditParameters({
    applicationId: input.applicationId,
    nAuditSlots: input.sdk.getLayout().nAuditSlots,
    ...(input.auditPublicKey ? { auditPublicKey: input.auditPublicKey } : {}),
  });
  const deposits = padDepositSlotsToLayout(input.sdk, withFee.deposits);
  const stateRoot = merkleRootBufferToFrDecimal(input.merkleRootBytes);
  const proof = await input.sdk.proveTransaction(
    withTokenAddressPublicInputs(
      {
        stateRoot,
        privKeyScalar: randomFrDecimal253(),
      },
      input.tokenAddress,
    ) as unknown as Parameters<typeof input.sdk.proveTransaction>[0],
    padPublicLegsToLayout(
      input.sdk,
      buildPublicDepositLegs(input.tokenAddress, publicDeposit),
    ),
    padWithdrawSlotsToLayout(input.sdk, []),
    deposits,
    audit,
  );
  return finishDepositProof({
    source: input,
    proof,
    deposits,
    stateRoot,
    hasFeeOutput: Boolean(withFee.feeCoin),
  });
}
