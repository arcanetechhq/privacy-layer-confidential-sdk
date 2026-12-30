import type { StellarTransactEnvironment } from '../transact/environment/types.js';
import { privKeyScalarDecimalFromRecipientScalarHex } from '../transact/encoding/priv-key-scalar-from-recipient-hex.js';
import { getPrivacyPoolService } from '../transact/pool/singleton.js';
import { findCommitmentLeafIndex } from '../transact/private-address/record-coin.js';
import {
  getTransactionDetailsWithEnvironment,
  requireNetworkEnvironment,
} from './network.js';
import {
  matchOwnTransaction,
  type StellarOwnTransactionDetails,
} from './own-transaction.js';
import { syncPoolMerkleStateWithEnvironment } from './pool-sync.js';

export type OwnTransactionInput = {
  txHash: string;
  poolContractId?: string;
  walletPublicKey: string;
  privKeyScalarHex: string;
  /** Commitments of the notes that the wallet holds or held. */
  commitments: readonly string[];
};

export async function getOwnTransactionDetailsWithEnvironment(
  input: OwnTransactionInput & {
    transactEnvironment: StellarTransactEnvironment | undefined;
  },
): Promise<StellarOwnTransactionDetails> {
  const environment = requireNetworkEnvironment(input.transactEnvironment);
  const details = await getTransactionDetailsWithEnvironment(input);
  const pool = await syncPoolMerkleStateWithEnvironment(environment, {
    poolContractId: input.poolContractId?.trim() || environment.network.poolContract,
    walletPublicKey: input.walletPublicKey,
  });
  const privKeyScalar = privKeyScalarDecimalFromRecipientScalarHex(
    input.privKeyScalarHex,
  );
  return matchOwnTransaction({
    details,
    commitments: input.commitments,
    nullifierHashOf: async (commitment) => {
      const leafIndex = findCommitmentLeafIndex(pool.commitments, commitment);
      return leafIndex < 0
        ? undefined
        : getPrivacyPoolService().calculateNullifierHash(
            privKeyScalar,
            String(leafIndex),
          );
    },
  });
}
