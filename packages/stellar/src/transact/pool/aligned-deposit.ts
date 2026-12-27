import {
  PrivacyPoolSDK,
  scalarHexToFrDecimal,
} from '@arcanetech/stellar-privacy-pool-zk-sdk';

declare module '@arcanetech/stellar-privacy-pool-zk-sdk' {
  interface PrivacyPoolSDK {
    nullifierKeyCommitmentFromSpendScalarDecimal(spendScalarDecimal: string): string;
    signPrivateAddressRegistration(input: {
      spendScalarHex: string;
      nonceHex: string;
      ownerPayloadHex: string;
      registryPayloadHex: string;
    }): { r8X: string; r8Y: string; s: string };
  }
}
import type { DepositObject } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import {
  decodePrivateAddress,
  recipientPublicKeysDecimalFromPrivateAddress,
} from '../private-address/codec.js';
import { tokenAddressToAssetLeg } from '../proofs/transaction-input.js';
import { resolvePoolApplicationId } from '../audit/parameters.js';
import type { AlignedDepositSlot } from '../pool/proof-types.js';

const SAMPLE_SCALAR_ATTEMPTS = 10;

type AlignedDepositParameters = {
  privateAddressStpl1: string;
  amountStroops: bigint;
  tokenAddress: string;
  escrowNonce?: string;
  recipientHi?: string;
  recipientLo?: string;
  ownerSpendScalarHex?: string;
  ownerSpendScalarDecimal?: string;
  nkCommitDecimal?: string;
};

function spendScalarDecimalForDeposit(
  parameters: AlignedDepositParameters,
): string | undefined {
  if (parameters.ownerSpendScalarDecimal) {
    return parameters.ownerSpendScalarDecimal;
  }
  if (!parameters.ownerSpendScalarHex) {
    return undefined;
  }
  return scalarHexToFrDecimal(parameters.ownerSpendScalarHex);
}

function nkCommitForDeposit(
  sdk: PrivacyPoolSDK,
  parameters: AlignedDepositParameters,
): string {
  if (parameters.nkCommitDecimal) {
    return parameters.nkCommitDecimal;
  }
  const spendScalarDecimal = spendScalarDecimalForDeposit(parameters);
  if (!spendScalarDecimal) {
    throw new Error(
      'The recipient key commitment is required: read it from the registry',
    );
  }
  return sdk.nullifierKeyCommitmentFromSpendScalarDecimal(spendScalarDecimal);
}

function escrowDepositFields(parameters: {
  escrowNonce?: string;
  recipientHi?: string;
  recipientLo?: string;
}): Partial<Pick<DepositObject, 'escrowNonce' | 'recipientStellar'>> {
  if (!parameters.recipientHi || !parameters.recipientLo) {
    return {};
  }
  return {
    ...(parameters.escrowNonce ? { escrowNonce: parameters.escrowNonce } : {}),
    recipientStellar: [parameters.recipientHi, parameters.recipientLo],
  };
}

function sampleValidDepositScalarHex(): string {
  for (let index = 0; index < SAMPLE_SCALAR_ATTEMPTS; index++) {
    const candidate = PrivacyPoolSDK.generateRandomScalarHex32();
    try {
      scalarHexToFrDecimal(candidate);
      return candidate;
    } catch {
      continue;
    }
  }
  throw new Error('could not sample valid depositor ephemeral scalar');
}

export async function buildAlignedDepositSlotForSdk(
  sdk: PrivacyPoolSDK,
  applicationId: string,
  parameters: AlignedDepositParameters,
): Promise<AlignedDepositSlot> {
  const privateAddressPoint = decodePrivateAddress(parameters.privateAddressStpl1);
  const scalarHex = sampleValidDepositScalarHex();
  const [assetHi, assetLo] = tokenAddressToAssetLeg(parameters.tokenAddress);
  const resolvedApplicationId = resolvePoolApplicationId(applicationId);
  const nkCommit = nkCommitForDeposit(sdk, parameters);
  const generated = sdk.generateCoinForDepositWithOwnerPubHex(
    scalarHex,
    { ...privateAddressPoint, nkCommit },
    parameters.amountStroops,
    assetHi,
    assetLo,
    resolvedApplicationId,
  );
  const recipientPublicKeys = recipientPublicKeysDecimalFromPrivateAddress(
    parameters.privateAddressStpl1,
  ) as [string, string];
  const deposit: DepositObject = {
    value: generated.coin.value,
    nullifier: generated.coin.nullifier,
    ephemeralKeyScalar: scalarHexToFrDecimal(scalarHex),
    asset: [generated.coin.asset_hi, generated.coin.asset_lo],
    applicationId: resolvedApplicationId,
    recipientPublicKeys,
    nkCommit,
    ...escrowDepositFields(parameters),
  };
  return {
    deposit,
    commitment_hex: generated.commitment_hex,
    coin: generated.coin,
    depositScalarHex: scalarHex,
    precommitementHex: generated.precommitementHex,
  };
}
