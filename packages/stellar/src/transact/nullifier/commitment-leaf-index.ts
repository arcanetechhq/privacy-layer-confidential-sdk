import type { StellarTransactEnvironment } from '../environment/types.js';
import { fetchAndMergeMerkleState } from '../merkle/fetch-contract.js';
import { findCommitmentLeafIndex } from '../private-address/record-coin.js';

export async function leafIndexDecimalForCommitment(input: {
  environment: StellarTransactEnvironment;
  poolContractId: string;
  walletPublicKey: string;
  commitment: string;
}): Promise<string> {
  const merged = await fetchAndMergeMerkleState({
    poolContractId: input.poolContractId,
    walletPublicKey: input.walletPublicKey,
    transactEnvironment: input.environment,
    ...(input.environment.poolMerkleState
      ? { poolMerkleState: input.environment.poolMerkleState }
      : {}),
  });
  const leafIndex = findCommitmentLeafIndex(merged.commitments, input.commitment);
  if (leafIndex < 0) {
    throw new Error('Coin commitment not found in on-chain Merkle state.');
  }
  return String(leafIndex);
}
