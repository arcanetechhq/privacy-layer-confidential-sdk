import type { PrivacyPoolSDK } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { buildPublicWithdrawLegs } from '../../proofs/transaction-input.js';
import {
  buildApplicationIdHints,
  padDepositSlotsToLayout,
  padPublicLegsToLayout,
  padWithdrawSlotsToLayout,
} from '../../zk/slots.js';
import {
  prepareDualWithdrawProofInputs,
  type DualWithdrawProofParameters,
} from '../../proofs/withdraw/helpers.js';
import { withdrawOutputApplicationIds } from '../../proofs/withdraw/fee-deposits.js';
import type { ProofWithChange } from '../../pool/proof-types.js';
import { spendEvidenceForWithdraw } from '../../pool/spend-input-binding.js';

export function withdrawSpendEvidence(
  parameters: {
    sdk: PrivacyPoolSDK;
    auditPublicKey?: [string, string];
    zkConfigNonce?: bigint;
    spendBinding?: { network: string; poolAddress: string };
  },
  prepared: {
    stateRoot: string;
    deposits: Parameters<typeof spendEvidenceForWithdraw>[0]['slots'];
    withdraws: Parameters<typeof spendEvidenceForWithdraw>[0]['withdraws'];
  },
) {
  if (parameters.zkConfigNonce === undefined) return {};
  return spendEvidenceForWithdraw({
    sdk: parameters.sdk,
    zkConfigNonce: parameters.zkConfigNonce,
    stateRootDecimal: prepared.stateRoot,
    slots: prepared.deposits,
    withdraws: prepared.withdraws,
    ...(parameters.auditPublicKey ? { auditPublicKey: parameters.auditPublicKey } : {}),
    ...parameters.spendBinding,
  });
}

function requiredStateRoot(stateRoot: string | undefined): string {
  if (stateRoot === undefined) {
    throw new Error('Withdraw proof is missing its pool root');
  }
  return stateRoot;
}

export async function proveWithdrawTransactDual(
  parameters: DualWithdrawProofParameters & { applicationId: string },
): Promise<ProofWithChange> {
  const prepared = await prepareDualWithdrawProofInputs(parameters);
  const { publicInput, audit, withdrawLegs, deposits, changeCoin, feeCoin } = prepared;
  const resolvedDeposits = padDepositSlotsToLayout(parameters.sdk, deposits);
  const proof = await parameters.sdk.proveTransaction(
    publicInput as unknown as Parameters<typeof parameters.sdk.proveTransaction>[0],
    padPublicLegsToLayout(
      parameters.sdk,
      buildPublicWithdrawLegs(
        parameters.tokenAddress,
        parameters.withdrawAmountStroops.toString(),
      ),
    ),
    padWithdrawSlotsToLayout(parameters.sdk, withdrawLegs),
    resolvedDeposits,
    audit,
  );
  return {
    ...proof,
    ...(await withdrawSpendEvidence(parameters, {
      stateRoot: requiredStateRoot(publicInput.stateRoot),
      deposits: resolvedDeposits,
      withdraws: withdrawLegs,
    })),
    applicationIdsPlaintext: buildApplicationIdHints({
      sdk: parameters.sdk,
      inputIds: [audit.applicationId, audit.applicationId],
      outputIds: withdrawOutputApplicationIds({
        applicationId: audit.applicationId,
        hasChange: Boolean(changeCoin),
        hasFeeOutput: Boolean(feeCoin),
      }),
    }),
    ...(changeCoin ? { changeCoin } : {}),
  };
}
