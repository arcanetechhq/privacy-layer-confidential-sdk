import type { CoinData, StateFile } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { getPrivacyPoolService } from '../../pool/singleton.js';
import { buildZeroPublicLegs } from '../../proofs/transaction-input.js';
import {
  padDepositSlotsToLayout,
  padPublicLegsToLayout,
  padWithdrawSlotsToLayout,
} from '../../zk/slots.js';
import {
  MIN_CONFIDENTIAL_TRANSFER_STROOPS,
  requireChangeRecipientWhenPartial,
  withdrawWitnessForCoin,
} from '../../proofs/confidential/helpers.js';
import { privKeyScalarDecimalFromRecipientScalarHex } from '../../encoding/priv-key-scalar-from-recipient-hex.js';
import type { KytApplicationIdHints } from '../../pool/proof-types.js';
import {
  buildSenderTransferDepositsAndPublicInput,
  generatedOutputCoinFromSlot,
  stampWithdrawEscrowLimbs,
  sweepWithdrawStamp,
  type GeneratedOutputCoin,
} from './shared.js';
import type {
  TransferEscrowClaimantLimbs,
  TransferEscrowSend,
} from '../../environment/types.js';
import type { FeeOutputSpec } from '../../fees/append-fee-output.js';
import { remainingAfterRequiredFee } from '../../fees/quote-fee-output-for-prepared.js';
import {
  buildSingleTransferApplicationIds,
  buildTransferAuditParameters,
  sealedTransferEvidence,
} from './transfer-evidence.js';

type PrepareConfidentialTransferProofParameters = {
  coin: CoinData;
  state: StateFile;
  senderPrivKeyScalarHex: string;
  depositorEphemeralKey: string;
  transferStroops: bigint;
  recipientPrivateAddressStpl1: string;
  selfPrivateAddressStpl1ForChange: string | undefined;
  tokenAddress: string;
  escrowSend?: TransferEscrowSend;
  escrowClaimantLimbs?: TransferEscrowClaimantLimbs;
  feeOutput?: FeeOutputSpec;
  spendBinding?: { network: string; poolAddress: string };
};

type PrepareConfidentialTransferProofResult = {
  proof_hex: string;
  public_hex: string;
  ciphertext_hex?: string;
  output_note_ephemeral_scalars?: string[];
  applicationIdsPlaintext: KytApplicationIdHints;
  spendBindingEvidenceHex?: string;
  recipientCoin: GeneratedOutputCoin;
  changeCoin?: GeneratedOutputCoin;
};
type SenderTransferBuild = Awaited<
  ReturnType<typeof buildSenderTransferDepositsAndPublicInput>
>;
type InitializedPrivacySdk = Awaited<
  ReturnType<ReturnType<typeof getPrivacyPoolService>['getInitializedSdk']>
>;

function validateSingleCoinTransferAmounts(
  transferStroops: bigint,
  noteStroops: bigint,
  selfPrivateAddressStpl1ForChange: string | undefined,
  requiredFee: bigint,
): bigint {
  if (transferStroops < MIN_CONFIDENTIAL_TRANSFER_STROOPS) {
    throw new Error('Transfer amount must be positive');
  }
  const changeStroops = remainingAfterRequiredFee({
    available: noteStroops,
    instructed: transferStroops,
    requiredFee,
  });
  requireChangeRecipientWhenPartial(changeStroops, selfPrivateAddressStpl1ForChange);
  return changeStroops;
}

async function proveTransaction(parameters: {
  sdk: InitializedPrivacySdk;
  publicInput: SenderTransferBuild['publicInput'];
  withdrawObject: ReturnType<typeof withdrawWitnessForCoin>['withdrawObject'];
  deposits: SenderTransferBuild['deposits'];
  audit: ReturnType<typeof buildTransferAuditParameters>;
}) {
  return parameters.sdk.proveTransaction(
    parameters.publicInput as unknown as Parameters<
      typeof parameters.sdk.proveTransaction
    >[0],
    padPublicLegsToLayout(parameters.sdk, buildZeroPublicLegs()),
    padWithdrawSlotsToLayout(parameters.sdk, [parameters.withdrawObject]),
    padDepositSlotsToLayout(parameters.sdk, parameters.deposits),
    parameters.audit,
  );
}

type TransferProofInputs = {
  witness: ReturnType<typeof withdrawWitnessForCoin>['witness'];
  withdrawObject: ReturnType<typeof withdrawWitnessForCoin>['withdrawObject'];
  recipientSlot: SenderTransferBuild['recipientSlot'];
  deposits: SenderTransferBuild['deposits'];
  changeCoin: SenderTransferBuild['changeCoin'];
  feeCoin: SenderTransferBuild['feeCoin'];
  publicInput: SenderTransferBuild['publicInput'];
};

function confidentialEscrowFields(input: PrepareConfidentialTransferProofParameters) {
  return {
    ...(input.escrowSend ? { escrowSend: input.escrowSend } : {}),
    ...(input.escrowClaimantLimbs
      ? { escrowClaimantLimbs: input.escrowClaimantLimbs }
      : {}),
  };
}

function transferDepositInputFromProof(
  input: PrepareConfidentialTransferProofParameters,
  changeStroops: bigint,
  stateRoot: string,
) {
  return {
    senderPrivKeyScalarHex: input.senderPrivKeyScalarHex,
    recipientPrivateAddressStpl1: input.recipientPrivateAddressStpl1,
    transferStroops: input.transferStroops,
    changeStroops,
    selfPrivateAddressStpl1ForChange: input.selfPrivateAddressStpl1ForChange,
    tokenAddress: input.tokenAddress,
    stateRoot,
    ...confidentialEscrowFields(input),
    ...(input.feeOutput ? { feeOutput: input.feeOutput } : {}),
  };
}

async function buildTransferProofInputs(parameters: {
  sdk: InitializedPrivacySdk;
  applicationId: string;
  input: PrepareConfidentialTransferProofParameters;
  noteStroops: bigint;
}): Promise<TransferProofInputs> {
  const changeStroops = validateSingleCoinTransferAmounts(
    parameters.input.transferStroops,
    parameters.noteStroops,
    parameters.input.selfPrivateAddressStpl1ForChange,
    parameters.input.feeOutput?.requiredFee ?? 0n,
  );
  const privKeyScalar = privKeyScalarDecimalFromRecipientScalarHex(
    parameters.input.senderPrivKeyScalarHex,
  );
  const { witness, withdrawObject } = withdrawWitnessForCoin({
    sdk: parameters.sdk,
    coin: parameters.input.coin,
    state: parameters.input.state,
    ownerPubHex: parameters.sdk.ecdhEphemeralPublicKeyFromScalarHex(
      parameters.input.senderPrivKeyScalarHex,
    ),
    privKeyScalar,
    applicationId: parameters.applicationId,
  });
  const stampedWithdraw = stampWithdrawEscrowLimbs(
    withdrawObject,
    sweepWithdrawStamp(confidentialEscrowFields(parameters.input)),
  );
  const { recipientSlot, deposits, changeCoin, feeCoin, publicInput } =
    await buildSenderTransferDepositsAndPublicInput(
      transferDepositInputFromProof(parameters.input, changeStroops, witness.stateRoot),
    );
  return {
    witness,
    withdrawObject: stampedWithdraw,
    recipientSlot,
    deposits,
    changeCoin,
    feeCoin,
    publicInput,
  };
}

export async function prepareConfidentialTransferProof(
  parameters: PrepareConfidentialTransferProofParameters,
): Promise<PrepareConfidentialTransferProofResult> {
  const poolService = getPrivacyPoolService();
  const sdk = await poolService.getInitializedSdk(
    poolService.feeBearingZkConfigNonce({
      kind: 'transfer',
      ...(parameters.escrowClaimantLimbs ? { spendSource: 'escrow' } : {}),
    }),
  );
  const applicationId = poolService.getApplicationId();
  const built = await buildTransferProofInputs({
    sdk,
    applicationId,
    input: parameters,
    noteStroops: BigInt(parameters.coin.value),
  });
  const audit = buildTransferAuditParameters({
    poolService,
    applicationId,
    nAuditSlots: sdk.getLayout().nAuditSlots,
  });
  const deposits = padDepositSlotsToLayout(sdk, built.deposits);
  const proof = await proveTransaction({
    sdk,
    publicInput: built.publicInput,
    withdrawObject: built.withdrawObject,
    deposits,
    audit,
  });
  return {
    ...proof,
    ...(await sealedTransferEvidence({
      poolService,
      sdk,
      parameters,
      stateRootDecimal: built.witness.stateRoot,
      slots: deposits,
      withdraws: [built.withdrawObject],
    })),
    applicationIdsPlaintext: buildSingleTransferApplicationIds(
      sdk,
      applicationId,
      built.changeCoin,
      built.feeCoin,
    ),
    recipientCoin: generatedOutputCoinFromSlot(built.recipientSlot),
    ...(built.changeCoin ? { changeCoin: built.changeCoin } : {}),
  };
}

export { prepareConfidentialTransferProofDual } from '../../proofs/confidential/dual.js';
