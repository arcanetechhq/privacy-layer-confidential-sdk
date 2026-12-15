import type { AuditPublicKey } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { StellarAssetId, StellarNetworkConfig } from '../../types.js';
import type {
  LeafEphemeralStatePort,
  PoolMerkleStatePort,
} from '../merkle/state-port.js';
import type { StellarSignTransaction } from '../../contracts/signing.js';
import type { StellarZkCircuitDefinition } from '../zk/circuit-config.js';

export interface TransferTemporaryRecipientKey {
  temporaryScalarHex: string;
  temporaryPrivateAddressStpl1: string;
}

export interface TransferEscrowSend {
  nonceDecimal: string;
  recipientHi: string;
  recipientLo: string;
  recipientStellarAddress: string;
}

export interface TransferEscrowClaimantLimbs {
  recipientHi: string;
  recipientLo: string;
  nonceDecimal?: string;
}

export interface TransferRecipientExecutionContext {
  recipientPrivateAddressStpl1: string;
  recipientStellarAddress?: string;
  recipientNkCommitDecimal?: string;
  escrowSend?: TransferEscrowSend;
  temporaryRecipientKey?: TransferTemporaryRecipientKey;
}

export interface StellarKytEnvironment {
  apiBaseUrl: string;
  kytPassageRegistryContract: string;
  registerPassageOnChain?: boolean;
  inspectAuthorization?: string;
}

export interface StellarTransactEnvironment {
  network: StellarNetworkConfig;
  /**
   * Nonce (persistent storage key) of the pool's `ZkConfig` entry this
   * environment's proofs/circuit shape target. Defaults to `3n` (bundled 2×2
   * binding layout) when omitted. Also bundled: `7n` (6×6). The value must
   * match the on-chain pool config or bootstrap/execute fails with
   * `no zk circuit configured for nonce …`.
   */
  zkConfigNonce?: bigint;
  /**
   * Optional nonce-keyed circuit map. Defaults to the SDK bundled 2×2 (nonce 3)
   * and 6×6 (nonce 7) schemes. URL fields are only for a custom/dev circuit.
   */
  zkCircuits?: Record<string, StellarZkCircuitDefinition>;
  /**
   * Directory or HTTP prefix for graph / r1cs / proving-key files.
   * Defaults to the CDN prefix baked into `@arcanetech/stellar-privacy-pool-zk-sdk`.
   * Staging and local stands override this to serve files from disk.
   */
  zkArtifactBaseUrl?: string;
  auditPublicKey?: AuditPublicKey;
  kyt: StellarKytEnvironment;
  signTransaction?: StellarSignTransaction;
  resolveTokenContractId?: (assetId: StellarAssetId) => string | Promise<string>;
  resolveSenderPrivKeyScalarHex?: (privateAddressStpl1: string) => Promise<string>;
  readSenderPrivKeyScalarHex?: (
    privateAddressStpl1: string,
  ) => Promise<string | undefined>;
  ensureSenderPrivKeyScalarHex?: (privateAddressStpl1: string) => Promise<string>;
  resolveSenderPrivKeyScalarFromState?: (input: {
    owner: string;
    privateAddressStpl1: string;
  }) => Promise<string | undefined>;
  resolveTransferRecipientAtExecute?: (input: {
    recipientStellarAddress: string;
    walletPublicKey: string;
  }) => Promise<TransferRecipientExecutionContext>;
  resolveWalletPublicKey?: () => Promise<string>;
  poolMerkleState?: PoolMerkleStatePort;
  leafEphemeral?: LeafEphemeralStatePort;
}
