import { derivePassageFromTransactContext } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { DEFAULT_ZK_CONFIG_NONCE } from '../environment/zk-config-nonce.js';
import { publicLegContextFromSignals } from './public-leg-from-signals.js';

export function deriveKytPassageId(input: {
  owner: string;
  publicSignals: string;
  zkConfigNonce?: bigint;
  ciphertextHex?: string;
}): string {
  const zkConfigNonce = input.zkConfigNonce ?? DEFAULT_ZK_CONFIG_NONCE;
  return derivePassageFromTransactContext({
    owner: input.owner.trim(),
    nonce: zkConfigNonce,
    publicSignalsBytes: input.publicSignals,
    publicLegContext: publicLegContextFromSignals({
      owner: input.owner.trim(),
      publicSignals: input.publicSignals,
      zkConfigNonce,
    }),
    ...(input.ciphertextHex ? { ciphertextBytes: input.ciphertextHex } : {}),
  }).passageId;
}
