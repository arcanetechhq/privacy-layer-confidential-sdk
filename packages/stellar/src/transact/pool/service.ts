import {
  PrivacyPoolSDK,
  decodeDecodedEphemeralKey,
  type CoinData,
  type StateFile,
} from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { privateAddressSdk, type SpendScalarDomain } from '../private-address/codec.js';
import {
  proveWithdrawTransact,
  proveWithdrawTransactDual,
} from '../proofs/withdraw/transact-proof.js';
import { resolvePoolApplicationId } from '../audit/parameters.js';
import type { StellarBrowserAssets } from '../../types.js';
import type { StellarZkCircuitDefinition } from '../zk/circuit-config.js';
import type {
  AlignedDepositSlot,
  ProofResult,
  ProofWithChange,
} from '../pool/proof-types.js';
import { buildAlignedDepositSlotForSdk } from '../pool/aligned-deposit.js';
import { PrivacyPoolSdkCache } from '../pool/initialize-sdk.js';
import type { FeeOutputSpec } from '../fees/append-fee-output.js';
import type { FeeOutputKindInput } from '../fees/should-attach-fee-output.js';
import {
  configuredNonceSpread,
  zkConfigNonceForFeeBearingKind,
} from '../fees/zk-config-nonce-for-kind.js';
import { proveDepositTransact } from '../pool/prepare-deposit-proof.js';

export class PrivacyPoolService {
  private readonly sdkCache: PrivacyPoolSdkCache;

  constructor(
    assets?: StellarBrowserAssets,
    private readonly applicationId?: string,
    private readonly auditPublicKey?: [string, string],
    zkCircuits?: Record<string, StellarZkCircuitDefinition>,
    private readonly zkConfigNonce?: bigint,
    zkArtifactBaseUrl?: string,
  ) {
    this.sdkCache = new PrivacyPoolSdkCache(
      assets,
      zkCircuits,
      zkConfigNonce,
      zkArtifactBaseUrl,
    );
  }

  async getInitializedSdk(nonce?: bigint): Promise<PrivacyPoolSDK> {
    return this.sdkCache.getInitializedSdk(nonce);
  }

  feeBearingZkConfigNonce(input: FeeOutputKindInput): bigint {
    return zkConfigNonceForFeeBearingKind({
      ...input,
      ...configuredNonceSpread(this.zkConfigNonce),
    });
  }

  getAuditPublicKey(): [string, string] | undefined {
    return this.auditPublicKey;
  }

  getApplicationId(): string {
    return resolvePoolApplicationId(this.applicationId);
  }

  async generatePrivateAddressFromStellarSignature(
    signature: string,
    domain: SpendScalarDomain,
  ): Promise<string> {
    const sdk = await this.getInitializedSdk();
    return privateAddressSdk(sdk).generatePrivateAddressFromStellarSignature(
      signature,
      domain,
    );
  }

  async sharedSecretX(
    recipientScalarHex: string,
    ephemeralKeyEncoded: string,
  ): Promise<string> {
    const sdk = await this.getInitializedSdk();
    return sdk.sharedSecretFromRecipientPreimage({
      recipientScalar: recipientScalarHex,
      ephemeralKey: decodeDecodedEphemeralKey(ephemeralKeyEncoded),
    }).x;
  }

  async buildAlignedDepositSlot(parameters: {
    privateAddressStpl1: string;
    amountStroops: bigint;
    tokenAddress: string;
    escrowNonce?: string;
    recipientHi?: string;
    recipientLo?: string;
    ownerSpendScalarHex?: string;
    ownerSpendScalarDecimal?: string;
    nkCommitDecimal?: string;
  }) {
    const sdk = await this.getInitializedSdk();
    return buildAlignedDepositSlotForSdk(sdk, this.getApplicationId(), parameters);
  }

  async createAlignedShieldCoinData(parameters: {
    privateAddressStpl1: string;
    amountStroops: bigint;
    tokenAddress: string;
  }): Promise<Omit<AlignedDepositSlot, 'deposit'>> {
    const { commitment_hex, coin, depositScalarHex, precommitementHex } =
      await this.buildAlignedDepositSlot(parameters);
    return { commitment_hex, coin, depositScalarHex, precommitementHex };
  }

  async prepareDepositTransactProof(parameters: {
    privateAddressStpl1: string;
    coin: CoinData;
    depositScalarHex: string;
    ownerSpendScalarHex: string;
    merkleRootBytes: Buffer;
    tokenAddress: string;
    publicDepositStroops?: bigint;
    feeOutput?: FeeOutputSpec;
    spendBinding?: { network: string; poolAddress: string };
  }): Promise<ProofResult> {
    const zkConfigNonce = this.feeBearingZkConfigNonce({ kind: 'deposit' });
    const sdk = await this.getInitializedSdk(zkConfigNonce);
    return proveDepositTransact({
      sdk,
      zkConfigNonce,
      applicationId: this.getApplicationId(),
      privateAddressStpl1: parameters.privateAddressStpl1,
      coin: parameters.coin,
      depositScalarHex: parameters.depositScalarHex,
      ownerSpendScalarHex: parameters.ownerSpendScalarHex,
      merkleRootBytes: parameters.merkleRootBytes,
      tokenAddress: parameters.tokenAddress,
      buildAlignedDepositSlot: (input) => this.buildAlignedDepositSlot(input),
      ...(this.auditPublicKey ? { auditPublicKey: this.auditPublicKey } : {}),
      ...(parameters.publicDepositStroops === undefined
        ? {}
        : { publicDepositStroops: parameters.publicDepositStroops }),
      ...(parameters.feeOutput ? { feeOutput: parameters.feeOutput } : {}),
      ...(parameters.spendBinding ? { spendBinding: parameters.spendBinding } : {}),
    });
  }

  async calculateNullifierHash(
    nullifier: string,
    privKeyScalar: string,
    leafIndex: string,
  ): Promise<string> {
    const sdk = await this.getInitializedSdk();
    return sdk.calculateNullifierHash(nullifier, privKeyScalar, leafIndex);
  }
  async prepareWithdrawTransactProof(parameters: {
    coin: CoinData;
    state: StateFile;
    destinationStellarAddress: string;
    privKeyScalarHex: string;
    depositorEphemeralKey: string;
    withdrawAmountStroops: bigint;
    changePrivateAddressStpl1: string | undefined;
    tokenAddress: string;
    feeOutput?: FeeOutputSpec;
    spendBinding?: { network: string; poolAddress: string };
  }): Promise<ProofWithChange> {
    const zkConfigNonce = this.feeBearingZkConfigNonce({ kind: 'withdraw' });
    const sdk = await this.getInitializedSdk(zkConfigNonce);
    return proveWithdrawTransact({
      sdk,
      applicationId: this.getApplicationId(),
      buildAlignedDepositSlot: (input) =>
        this.buildAlignedDepositSlot({
          ...input,
          ownerSpendScalarHex: parameters.privKeyScalarHex,
        }),
      ...(this.auditPublicKey ? { auditPublicKey: this.auditPublicKey } : {}),
      coin: parameters.coin,
      state: parameters.state,
      destinationStellarAddress: parameters.destinationStellarAddress,
      privKeyScalarHex: parameters.privKeyScalarHex,
      depositorEphemeralKey: parameters.depositorEphemeralKey,
      withdrawAmountStroops: parameters.withdrawAmountStroops,
      changePrivateAddressStpl1: parameters.changePrivateAddressStpl1,
      tokenAddress: parameters.tokenAddress,
      zkConfigNonce,
      ...(parameters.feeOutput ? { feeOutput: parameters.feeOutput } : {}),
      ...(parameters.spendBinding ? { spendBinding: parameters.spendBinding } : {}),
    });
  }
  async prepareWithdrawTransactProofDual(parameters: {
    coinA: CoinData;
    coinB: CoinData;
    state: StateFile;
    destinationStellarAddress: string;
    privKeyScalarHex: string;
    depositorEphemeralAKey: string;
    depositorEphemeralBKey: string;
    withdrawAmountStroops: bigint;
    changePrivateAddressStpl1: string | undefined;
    tokenAddress: string;
    feeOutput?: FeeOutputSpec;
    spendBinding?: { network: string; poolAddress: string };
  }): Promise<ProofWithChange> {
    const zkConfigNonce = this.feeBearingZkConfigNonce({ kind: 'withdraw' });
    const sdk = await this.getInitializedSdk(zkConfigNonce);
    return proveWithdrawTransactDual({
      sdk,
      applicationId: this.getApplicationId(),
      buildAlignedDepositSlot: (input) =>
        this.buildAlignedDepositSlot({
          ...input,
          ownerSpendScalarHex: parameters.privKeyScalarHex,
        }),
      ...(this.auditPublicKey ? { auditPublicKey: this.auditPublicKey } : {}),
      coinA: parameters.coinA,
      coinB: parameters.coinB,
      state: parameters.state,
      destinationStellarAddress: parameters.destinationStellarAddress,
      privKeyScalarHex: parameters.privKeyScalarHex,
      ephemeralAKey: parameters.depositorEphemeralAKey,
      ephemeralBKey: parameters.depositorEphemeralBKey,
      withdrawAmountStroops: parameters.withdrawAmountStroops,
      changePrivateAddressStpl1: parameters.changePrivateAddressStpl1,
      tokenAddress: parameters.tokenAddress,
      zkConfigNonce,
      ...(parameters.feeOutput ? { feeOutput: parameters.feeOutput } : {}),
      ...(parameters.spendBinding ? { spendBinding: parameters.spendBinding } : {}),
    });
  }
}
