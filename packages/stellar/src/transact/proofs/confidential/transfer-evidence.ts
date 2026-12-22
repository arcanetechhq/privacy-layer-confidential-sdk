import type {
  DepositSlot,
  PrivacyPoolSDK,
} from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { buildPoolTransactionAuditParameters } from '../../audit/parameters.js';
import type { getPrivacyPoolService } from '../../pool/singleton.js';
import type { KytApplicationIdHints } from '../../pool/proof-types.js';
import { buildApplicationIdHints } from '../../zk/slots.js';
import {
  spendEvidenceForWithdraw,
  type SpendWithdrawNote,
} from '../../pool/spend-input-binding.js';
import type { GeneratedOutputCoin } from './shared.js';

type PoolService = ReturnType<typeof getPrivacyPoolService>;
type SpendSdk = Parameters<typeof spendEvidenceForWithdraw>[0]['sdk'];
export function buildSingleTransferApplicationIds(
  sdk: PrivacyPoolSDK,
  applicationId: string,
  changeCoin?: GeneratedOutputCoin,
  feeCoin?: GeneratedOutputCoin,
): KytApplicationIdHints {
  const outputIds = [applicationId];
  if (changeCoin) {
    outputIds.push(applicationId);
  } else if (!feeCoin) {
    outputIds.push('0');
  }
  if (feeCoin) {
    outputIds.push(applicationId);
  }
  return buildApplicationIdHints({
    sdk,
    inputIds: [applicationId],
    outputIds,
  });
}

export function buildTransferAuditParameters(parameters: {
  poolService: PoolService;
  applicationId: string;
  nAuditSlots: number;
}) {
  const auditPublicKey = parameters.poolService.getAuditPublicKey();
  return buildPoolTransactionAuditParameters({
    applicationId: parameters.applicationId,
    nAuditSlots: parameters.nAuditSlots,
    ...(auditPublicKey ? { auditPublicKey } : {}),
  });
}

export function sealedTransferEvidence(input: {
  poolService: PoolService;
  sdk: SpendSdk;
  parameters: {
    escrowClaimantLimbs?: { recipientHi: string; recipientLo: string };
    spendBinding?: { network: string; poolAddress: string };
  };
  stateRootDecimal: string;
  slots: readonly DepositSlot[];
  withdraws: ReadonlyArray<SpendWithdrawNote | 'dummy'>;
}) {
  const auditPublicKey = input.poolService.getAuditPublicKey();
  return spendEvidenceForWithdraw({
    sdk: input.sdk,
    zkConfigNonce: input.poolService.feeBearingZkConfigNonce({
      kind: 'transfer',
      ...(input.parameters.escrowClaimantLimbs ? { spendSource: 'escrow' } : {}),
    }),
    stateRootDecimal: input.stateRootDecimal,
    slots: input.slots,
    withdraws: input.withdraws,
    ...(auditPublicKey ? { auditPublicKey } : {}),
    ...input.parameters.spendBinding,
  });
}

export function sealedDualTransferEvidence(input: {
  poolService: PoolService;
  sdk: SpendSdk;
  parameters: {
    escrowClaimantLimbs?: { recipientHi: string; recipientLo: string };
    spendBinding?: { network: string; poolAddress: string };
  };
  primary: { witness: { stateRoot: string }; withdrawObject: SpendWithdrawNote };
  secondary: { withdrawObject: SpendWithdrawNote };
  slots: readonly DepositSlot[];
}) {
  return sealedTransferEvidence({
    poolService: input.poolService,
    sdk: input.sdk,
    parameters: input.parameters,
    stateRootDecimal: input.primary.witness.stateRoot,
    slots: input.slots,
    withdraws: [input.primary.withdrawObject, input.secondary.withdrawObject],
  });
}
