import type { DepositSlot } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { getPrivacyPoolService } from '../../pool/singleton.js';
import {
  spendEvidenceForWithdraw,
  type SpendWithdrawNote,
} from '../../pool/spend-input-binding.js';

type PoolService = ReturnType<typeof getPrivacyPoolService>;
type SpendSdk = Parameters<typeof spendEvidenceForWithdraw>[0]['sdk'];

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
