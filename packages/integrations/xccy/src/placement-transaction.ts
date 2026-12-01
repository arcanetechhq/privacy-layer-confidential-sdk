import type { RelayTransactPackageV1 } from '@arcanetech/privacy-sdk-stellar/transact';
import { deriveInterestDepositSeed } from './derive-interest-deposit-seed.js';
import { interestDepositAccount } from './interest-deposit-account.js';
import { signedPlacementAccountSetup } from './placement-account-setup.js';
import { buildPlacementEnvelope } from './placement-envelope.js';
import { placementAuthorization } from './placement-authorization.js';
import {
  assertPublicWithdrawalPays,
  interestDepositRelayPackage,
  publicSignalBytes,
  publicSignalFields,
  SIX_BY_SIX_BINDING_STATE_ROOT_INDEX,
} from './placement-signals.js';

export interface PlacementTransaction {
  chainIndex: number;
  account: string;
  envelope: string;
  setup: string;
  relay: RelayTransactPackageV1;
}

export interface PlacementTransactionInput {
  spendScalar: Uint8Array;
  marketId: Uint8Array;
  tokenContractId: Uint8Array;
  publicSignals: string;
  ciphertext: Uint8Array;
  proof: Uint8Array;
  amount: bigint;
  sqrtPriceLimit: bigint;
  adapterContractId: string;
  token: string;
  poolContractId: string;
  relayAccount: string;
  networkPassphrase: string;
  sourceSequence: string;
  signatureExpirationLedger: number;
  kytExpirationLedger: number;
  kytSignature: Uint8Array;
  applicationIdHints: string[];
  chainIndex: number;
  trustline?: { assetCode: string; issuer: string };
}

export async function placementTransaction(
  input: PlacementTransactionInput,
): Promise<PlacementTransaction> {
  const seed = await deriveInterestDepositSeed({
    spendScalar: input.spendScalar,
    marketId: input.marketId,
    tokenContractId: input.tokenContractId,
    chainIndex: input.chainIndex,
  });
  const account = interestDepositAccount(seed);
  const relay = interestDepositRelayPackage(input);
  assertPublicWithdrawalPays({ relay, account, amount: input.amount });
  const authorization = await placementAuthorization({
    publicSignals: publicSignalFields(input.publicSignals),
    stateRootIndex: SIX_BY_SIX_BINDING_STATE_ROOT_INDEX,
    ciphertext: input.ciphertext,
  });
  const envelope = await buildPlacementEnvelope({
    ...input,
    seed,
    account,
    signedSignals: authorization.signedSignals,
    publicSignals: publicSignalBytes(input.publicSignals),
  });
  const setup = signedPlacementAccountSetup({
    relayAccount: input.relayAccount,
    sourceSequence: input.sourceSequence,
    account,
    assetCode: input.trustline?.assetCode ?? 'XLM',
    issuer: input.trustline?.issuer ?? input.relayAccount,
    networkPassphrase: input.networkPassphrase,
    seed,
    ...(input.trustline ? {} : { includeTrustline: false }),
  });
  return { chainIndex: input.chainIndex, account, envelope, setup, relay };
}
