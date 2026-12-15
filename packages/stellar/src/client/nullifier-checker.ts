import type { StellarTransactEnvironment } from '../transact/environment/types.js';
import { checkPrivateRecordSpendStatusWithEnvironment } from './network.js';

function requireLeafBoundCommitment(commitment: string | undefined): string {
  const trimmed = commitment?.trim();
  if (!trimmed) {
    throw new Error('Coin commitment is required to check a leaf-bound nullifier.');
  }
  return trimmed;
}

export function createNullifierSpentChecker(
  transactEnvironment: StellarTransactEnvironment | undefined,
) {
  if (!transactEnvironment) {
    return;
  }
  return async ({
    nullifier,
    walletPublicKey,
    privKeyScalarHex,
    privateAddressStpl1,
    commitment,
  }: {
    nullifier: string;
    walletPublicKey: string;
    privKeyScalarHex?: string;
    privateAddressStpl1?: string;
    commitment?: string;
  }) => {
    const addressHint = privateAddressStpl1?.trim() ?? '';
    const resolvedFromEnsure = transactEnvironment.ensureSenderPrivKeyScalarHex
      ? await transactEnvironment.ensureSenderPrivKeyScalarHex(addressHint)
      : undefined;
    const resolvedFromState =
      addressHint && transactEnvironment.resolveSenderPrivKeyScalarFromState
        ? await transactEnvironment.resolveSenderPrivKeyScalarFromState({
            owner: walletPublicKey,
            privateAddressStpl1: addressHint,
          })
        : undefined;
    const resolvedScalarHex =
      privKeyScalarHex?.trim() ||
      resolvedFromEnsure?.trim() ||
      resolvedFromState?.trim();
    if (!resolvedScalarHex) {
      throw new Error('Spend scalar is required to check owner-bound nullifiers.');
    }
    const status = await checkPrivateRecordSpendStatusWithEnvironment({
      transactEnvironment,
      nullifier,
      commitment: requireLeafBoundCommitment(commitment),
      walletPublicKey,
      privKeyScalarHex: resolvedScalarHex,
    });
    return status.spent;
  };
}
