import { publicLegContextFromSignals } from '../transact/index.js';
import { relayLayoutProfileForNonce } from '../transact/relay/layout-profile.js';
import { sliceSupportedPublicSignalFields } from '../transact/relay/signals.js';
import type { StellarTransactionDetails } from '../rpc/index.js';

export type StellarPublicWithdrawal = {
  /** In the smallest unit of the asset. */
  amount: string;
  recipient: string;
};

export type StellarOwnTransactionDetails = StellarTransactionDetails & {
  /** The given commitments that this transaction spent. Empty when somebody else sent it. */
  spentCommitments: string[];
  publicWithdrawal?: StellarPublicWithdrawal;
};

type PoolEvidence = { owner: string; publicSignals: string; zkConfigNonce: bigint };

function poolEvidence(details: StellarTransactionDetails): PoolEvidence | undefined {
  const { owner, publicSignals, zkConfigNonce } = details;
  return owner && publicSignals && zkConfigNonce
    ? { owner, publicSignals, zkConfigNonce: BigInt(zkConfigNonce) }
    : undefined;
}

/** The nullifiers of the inputs are the first public signals. */
function nullifiersFromSignals(evidence: PoolEvidence): Set<bigint> {
  const { inputCount } = relayLayoutProfileForNonce(evidence.zkConfigNonce);
  const fields = sliceSupportedPublicSignalFields(
    evidence.publicSignals,
    evidence.zkConfigNonce,
  );
  return new Set(
    fields.slice(0, inputCount).map((field) => BigInt(`0x${field.toString('hex')}`)),
  );
}

function publicWithdrawalFromSignals(
  evidence: PoolEvidence,
): StellarPublicWithdrawal | undefined {
  const { publicWithdrawals, withdrawAddress } = publicLegContextFromSignals(evidence);
  const [amount = '0'] = publicWithdrawals;
  return BigInt(amount) > 0n ? { amount, recipient: withdrawAddress } : undefined;
}

/** Tells the transactions of the wallet itself from the payments of others: only the owner can spend a note. */
export async function matchOwnTransaction(input: {
  details: StellarTransactionDetails;
  commitments: readonly string[];
  /** Resolves to `undefined` for a commitment that is not in the pool. */
  nullifierHashOf: (commitment: string) => Promise<string | undefined>;
}): Promise<StellarOwnTransactionDetails> {
  const evidence = poolEvidence(input.details);
  if (!evidence) {
    return { ...input.details, spentCommitments: [] };
  }
  const nullifiers = nullifiersFromSignals(evidence);
  const spentCommitments: string[] = [];
  for (const commitment of input.commitments) {
    const hash = await input.nullifierHashOf(commitment);
    if (hash && nullifiers.has(BigInt(`0x${hash.replace(/^0x/iu, '')}`))) {
      spentCommitments.push(commitment);
    }
  }
  const publicWithdrawal = publicWithdrawalFromSignals(evidence);
  return {
    ...input.details,
    spentCommitments,
    ...(publicWithdrawal ? { publicWithdrawal } : {}),
  };
}
