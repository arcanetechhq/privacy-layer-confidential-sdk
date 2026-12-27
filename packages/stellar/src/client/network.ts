import type {
  StellarAddress,
  StellarRegistryLookup,
  StellarTransactionStatus,
} from '../types.js';
import { requireContractContext } from '../contracts/contract-context.js';
import { readNullifierConsumedOnChain } from '../contracts/pool/pool-domain-service.js';
import {
  readRegistryLookupFromChain,
  registerPrivateAddressOnChain,
} from '../contracts/registry/registry-domain-service.js';
import { resolveTransferRecipientFromChain } from '../contracts/registry/resolve-transfer-recipient.js';
import {
  fetchStellarTransactionDetails,
  readStellarTransactionStatus,
  waitForStellarTransactionConfirmation,
  type StellarTransactionDetails,
} from '../rpc/index.js';
import { getPrivacyPoolService } from '../transact/pool/singleton.js';
import { leafIndexDecimalForCommitment } from '../transact/nullifier/commitment-leaf-index.js';
import {
  deriveKytPassageId,
  outputCommitmentsFromSignals,
  resolveZkConfigNonce,
} from '../transact/index.js';
import { privKeyScalarDecimalFromRecipientScalarHex } from '../transact/encoding/priv-key-scalar-from-recipient-hex.js';
import type {
  StellarTransactEnvironment,
  TransferRecipientExecutionContext,
} from '../transact/environment/types.js';

function requireNetworkEnvironment(
  transactEnvironment: StellarTransactEnvironment | undefined,
): StellarTransactEnvironment {
  if (!transactEnvironment) {
    throw new Error(
      'Stellar privacy client network operations require transact environment.',
    );
  }
  return transactEnvironment;
}

export { requireNetworkEnvironment };

export async function checkRegistrationStatusWithEnvironment(input: {
  transactEnvironment: StellarTransactEnvironment | undefined;
  address: StellarAddress;
  walletPublicKey: string;
  saveLookup: (lookup: StellarRegistryLookup) => Promise<void>;
}): Promise<StellarRegistryLookup> {
  const environment = requireNetworkEnvironment(input.transactEnvironment);
  const contractContext = requireContractContext(environment);
  const lookup = await readRegistryLookupFromChain({
    contractContext,
    owner: input.address,
    walletPublicKey: input.walletPublicKey,
  });
  await input.saveLookup(lookup);
  return lookup;
}

export async function registerPrivateAddressWithEnvironment(input: {
  transactEnvironment: StellarTransactEnvironment | undefined;
  owner: StellarAddress;
  walletPublicKey: string;
  privateAddressStpl1: string;
  spendScalarHex: string;
}): Promise<StellarTransactionStatus> {
  const environment = requireNetworkEnvironment(input.transactEnvironment);
  const contractContext = requireContractContext(environment);
  const txHash = await registerPrivateAddressOnChain({
    contractContext,
    owner: input.owner,
    walletPublicKey: input.walletPublicKey,
    privateAddressStpl1: input.privateAddressStpl1,
    spendScalarHex: input.spendScalarHex,
  });
  return {
    txHash,
    status: 'pending',
  };
}

function registeredRecipientFromLookup(
  lookup: StellarRegistryLookup,
  recipientStellarAddress: string,
): TransferRecipientExecutionContext | undefined {
  const privateAddress = lookup.privateAddressStpl1?.trim();
  const nkCommitHex = lookup.nkCommitHex?.trim();
  if (lookup.status !== 'registered' || !privateAddress || !nkCommitHex) {
    return undefined;
  }
  return {
    recipientPrivateAddressStpl1: privateAddress,
    recipientStellarAddress,
    recipientNkCommitDecimal: BigInt(`0x${nkCommitHex}`).toString(10),
  };
}

export async function resolveTransferRecipientWithEnvironment(input: {
  transactEnvironment: StellarTransactEnvironment | undefined;
  recipientStellarAddress: StellarAddress;
  walletPublicKey: StellarAddress;
  readCachedLookup: (
    address: StellarAddress,
  ) => Promise<StellarRegistryLookup | undefined>;
  saveLookup: (lookup: StellarRegistryLookup) => Promise<void>;
}): Promise<TransferRecipientExecutionContext> {
  const environment = requireNetworkEnvironment(input.transactEnvironment);
  const contractContext = requireContractContext(environment);
  const recipientStellarAddress = input.recipientStellarAddress.trim();
  const cachedLookup = await input.readCachedLookup(recipientStellarAddress);
  const cachedRecipient = cachedLookup
    ? registeredRecipientFromLookup(cachedLookup, recipientStellarAddress)
    : undefined;
  if (cachedRecipient) {
    return cachedRecipient;
  }
  const lookup = await readRegistryLookupFromChain({
    contractContext,
    owner: recipientStellarAddress,
    walletPublicKey: input.walletPublicKey,
  });
  await input.saveLookup(lookup);
  return resolveTransferRecipientFromChain({
    contractContext,
    recipientStellarAddress,
    walletPublicKey: input.walletPublicKey,
    cachedLookup: lookup,
  });
}

export async function checkPrivateRecordSpendStatusWithEnvironment(input: {
  transactEnvironment: StellarTransactEnvironment | undefined;
  poolContractId?: string;
  nullifier: string;
  commitment: string;
  walletPublicKey: string;
  privKeyScalarHex: string;
}): Promise<{ spent: boolean; nullifierHashHex: string }> {
  const environment = requireNetworkEnvironment(input.transactEnvironment);
  const contractContext = requireContractContext(environment);
  const poolContractId =
    input.poolContractId?.trim() || contractContext.network.poolContract;
  const leafIndex = await leafIndexDecimalForCommitment({
    environment,
    poolContractId,
    walletPublicKey: input.walletPublicKey,
    commitment: input.commitment,
  });
  const nullifierHashHex = await getPrivacyPoolService().calculateNullifierHash(
    privKeyScalarDecimalFromRecipientScalarHex(input.privKeyScalarHex),
    leafIndex,
  );
  const spent = await readNullifierConsumedOnChain({
    contractContext,
    poolContractId,
    walletPublicKey: input.walletPublicKey,
    nullifierHashHex,
  });
  return { spent, nullifierHashHex };
}

export async function waitForTransactionConfirmationWithEnvironment(input: {
  transactEnvironment: StellarTransactEnvironment | undefined;
  txHash: string;
  pollIntervalMs?: number;
  timeoutMs?: number;
}): Promise<StellarTransactionStatus> {
  const environment = requireNetworkEnvironment(input.transactEnvironment);
  const contractContext = requireContractContext(environment);
  return waitForStellarTransactionConfirmation({
    server: contractContext.rpcServer,
    txHash: input.txHash,
    ...(input.pollIntervalMs === undefined
      ? {}
      : { pollIntervalMs: input.pollIntervalMs }),
    ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
  });
}

export async function fetchTransactionConfirmationStatusWithEnvironment(input: {
  transactEnvironment: StellarTransactEnvironment | undefined;
  txHash: string;
}): Promise<StellarTransactionStatus | undefined> {
  const environment = requireNetworkEnvironment(input.transactEnvironment);
  const contractContext = requireContractContext(environment);
  const status = await readStellarTransactionStatus(
    contractContext.rpcServer,
    input.txHash,
  );
  if ('kind' in status) {
    if (status.kind === 'not_found') {
      return {
        txHash: input.txHash.trim(),
        status: 'pending',
      };
    }
    throw new Error(status.message);
  }
  return status;
}

export async function getTransactionDetailsWithEnvironment(input: {
  transactEnvironment: StellarTransactEnvironment | undefined;
  txHash: string;
}): Promise<StellarTransactionDetails> {
  const environment = requireNetworkEnvironment(input.transactEnvironment);
  const contractContext = requireContractContext(environment);
  const details = await fetchStellarTransactionDetails(
    contractContext.rpcServer,
    input.txHash,
  );
  if ('kind' in details) {
    throw new Error(details.message);
  }
  return withOutputCommitments(details);
}

function withOutputCommitments(
  details: StellarTransactionDetails,
): StellarTransactionDetails {
  if (!details.publicSignals || !details.zkConfigNonce) {
    return details;
  }
  try {
    return {
      ...details,
      commitments: outputCommitmentsFromSignals({
        publicSignals: details.publicSignals,
        zkConfigNonce: BigInt(details.zkConfigNonce),
      }),
    };
  } catch {
    return details;
  }
}

export function deriveKytPassageIdWithEnvironment(input: {
  transactEnvironment: StellarTransactEnvironment | undefined;
  owner: string;
  publicSignals: string;
  zkConfigNonce?: bigint;
  ciphertextHex?: string;
}): string {
  const environment = requireNetworkEnvironment(input.transactEnvironment);
  return deriveKytPassageId({
    owner: input.owner,
    publicSignals: input.publicSignals,
    zkConfigNonce: input.zkConfigNonce ?? resolveZkConfigNonce(environment),
    ...(input.ciphertextHex ? { ciphertextHex: input.ciphertextHex } : {}),
  });
}

export { type StellarTransactionDetails } from '../rpc/index.js';
