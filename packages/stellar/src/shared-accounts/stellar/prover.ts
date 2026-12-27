import { SHARED_ACCOUNT_ZK_CONFIG_NONCE } from '../../transact/environment/zk-config-nonce.js';
import { getPrivacyPoolService } from '../../transact/pool/singleton.js';
import { fieldHex, hexToField } from '../core.js';
import type { SharedAccountProver } from '../ports.js';

/** Proves in this application. The large files of the circuit are loaded with the first operation. */
export async function createStellarSharedAccountProver(): Promise<SharedAccountProver> {
  const service = getPrivacyPoolService();
  const sdk = await service.getInitializedSdk();
  return {
    sharedKey: (secret, [x, y]) => {
      const point = sdk.ecdhSharedKey(fieldHex(secret), fieldHex(x), fieldHex(y));
      return [hexToField(point.x), hexToField(point.y)];
    },
    prove: async (operation) => {
      const prover = await service.getInitializedSdk(SHARED_ACCOUNT_ZK_CONFIG_NONCE);
      const proof = await prover.proveSharedOperation(operation);
      return {
        proofHex: proof.proof_hex,
        publicSignalsHex: proof.public_hex,
        ciphertextHex: proof.ciphertext_hex,
      };
    },
  };
}
