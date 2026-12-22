import type { StellarPreparedOperation } from '../../types.js';
import { prepareRelayTransactPackage } from './prepare.js';
import type {
  PrepareRelayTransactPackageInput,
  RelayKeyVersionHints,
  RelayTransactPackageV1,
} from './types.js';

export type PrepareRelayTransactPackageFromPreparedInput = {
  prepared: StellarPreparedOperation;
  poolSelector: string;
  zkConfigNonce?: bigint;
  keyVersionHints?: RelayKeyVersionHints;
};

function requirePreparedArtifacts(
  prepared: StellarPreparedOperation,
): Pick<
  PrepareRelayTransactPackageInput,
  | 'proofBytes'
  | 'publicSignals'
  | 'applicationIdHints'
  | 'escrowAuthorization'
  | 'ciphertextBytes'
  | 'outputNoteEphemeralScalars'
  | 'spendBindingEvidence'
> {
  const artifacts = prepared.transactArtifacts;
  if (
    !artifacts?.proofHex ||
    !artifacts.publicHex ||
    !artifacts.applicationIdsPlaintext
  ) {
    throw new Error('Prepared operation is missing transact artifacts.');
  }
  return {
    proofBytes: artifacts.proofHex,
    publicSignals: artifacts.publicHex,
    applicationIdHints: artifacts.applicationIdsPlaintext,
    ...(artifacts.ciphertextHex ? { ciphertextBytes: artifacts.ciphertextHex } : {}),
    ...(artifacts.spendBindingEvidence
      ? { spendBindingEvidence: artifacts.spendBindingEvidence }
      : {}),
    ...(artifacts.outputNoteEphemeralScalars
      ? { outputNoteEphemeralScalars: artifacts.outputNoteEphemeralScalars }
      : {}),
    ...(artifacts.escrowAuthorization
      ? { escrowAuthorization: artifacts.escrowAuthorization }
      : {}),
  };
}

export function prepareRelayTransactPackageFromPrepared(
  input: PrepareRelayTransactPackageFromPreparedInput,
): RelayTransactPackageV1 {
  const zkConfigNonce =
    input.zkConfigNonce ?? input.prepared.transactArtifacts?.zkConfigNonce;
  return prepareRelayTransactPackage({
    poolSelector: input.poolSelector,
    ...requirePreparedArtifacts(input.prepared),
    ...(zkConfigNonce === undefined ? {} : { zkConfigNonce }),
    ...(input.keyVersionHints ? { keyVersionHints: input.keyVersionHints } : {}),
  });
}
