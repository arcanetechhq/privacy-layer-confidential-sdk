import { PrivacyPoolSDK } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { StellarBrowserAssets } from '../../types.js';
import { DEFAULT_ZK_CONFIG_NONCE } from '../environment/zk-config-nonce.js';
import {
  materializeSelectedZkCircuit,
  optionalZkArtifactBaseUrl,
  type StellarZkCircuitDefinition,
} from '../zk/circuit-config.js';

type PrivacyPoolSdkInitInput = {
  assets: StellarBrowserAssets;
  zkCircuits?: Record<string, StellarZkCircuitDefinition>;
  zkConfigNonce?: bigint;
  zkArtifactBaseUrl?: string;
};

async function initializePrivacyPoolSdk(
  input: PrivacyPoolSdkInitInput,
  nonce?: bigint,
): Promise<PrivacyPoolSDK> {
  const zkConfigNonce = nonce ?? input.zkConfigNonce ?? DEFAULT_ZK_CONFIG_NONCE;
  const zkCircuits = await materializeSelectedZkCircuit(
    input.zkCircuits,
    zkConfigNonce,
    input.zkArtifactBaseUrl,
  );
  return PrivacyPoolSDK.init({
    wasmBinary: input.assets.sdkWasm,
    zkCircuits,
    zkConfigNonce,
    ...optionalZkArtifactBaseUrl(input.zkArtifactBaseUrl),
  });
}

export class PrivacyPoolSdkCache {
  private readonly sdks = new Map<string, PrivacyPoolSDK>();
  private readonly initPromises = new Map<string, Promise<PrivacyPoolSDK>>();

  constructor(
    private readonly assets: StellarBrowserAssets | undefined,
    private readonly zkCircuits: Record<string, StellarZkCircuitDefinition> | undefined,
    private readonly zkConfigNonce: bigint | undefined,
    private readonly zkArtifactBaseUrl: string | undefined,
  ) {}

  async getInitializedSdk(nonce?: bigint): Promise<PrivacyPoolSDK> {
    const zkConfigNonce = nonce ?? this.zkConfigNonce ?? DEFAULT_ZK_CONFIG_NONCE;
    const key = zkConfigNonce.toString();
    const existing = this.sdks.get(key);
    if (existing) return existing;
    const pending = this.initPromises.get(key);
    if (pending) return pending;
    const started = this.initializeSdk(zkConfigNonce);
    this.initPromises.set(key, started);
    try {
      const sdk = await started;
      this.sdks.set(key, sdk);
      return sdk;
    } finally {
      this.initPromises.delete(key);
    }
  }

  private async initializeSdk(nonce: bigint): Promise<PrivacyPoolSDK> {
    if (!this.assets) {
      throw new Error(
        'PrivacyPoolService requires browser ZK assets before initialization.',
      );
    }
    return initializePrivacyPoolSdk(
      {
        assets: this.assets,
        ...(this.zkCircuits ? { zkCircuits: this.zkCircuits } : {}),
        ...(this.zkConfigNonce === undefined
          ? {}
          : { zkConfigNonce: this.zkConfigNonce }),
        ...optionalZkArtifactBaseUrl(this.zkArtifactBaseUrl),
      },
      nonce,
    );
  }
}
