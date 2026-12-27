import { expect, it } from 'vitest';
import { planId, type Plan } from '../src/index.js';

function planWithCommitments(commitments: readonly string[]): Plan {
  return {
    noteRandom: 'draft-random',
    rows: [
      {
        kind: 'deposit',
        amount: 10n,
        step: {
          freeTokens: 2n,
          interval: 0n,
          pinnedInputs: [],
          pinnedOutputs: commitments.map((commitment) => ({
            plaintext: { amount: 8n, accumulator: 'pin' },
            commitment,
            nullifierHash: `nullifier-${commitment}`,
          })),
        },
      },
    ],
  };
}

it('derives the Plan ID from the initial Deposit pinned output commitments', async () => {
  await expect(planId(planWithCommitments(['commitment-remainder']))).resolves.toBe(
    'a943ad55bf173ad96cb22ff1d64dea68a389ad4ee567e6ed95c0856122aa95f4',
  );
  await expect(planId(planWithCommitments(['c0', 'c1']))).resolves.toBe(
    '859b98bf7d208afd1f02ba9b02ffca30a51c6bf3b6b5c828efda268b4cc1d56b',
  );
});

it('refuses a Plan whose initial Deposit has no pinned output commitments', async () => {
  await expect(planId(planWithCommitments([]))).rejects.toThrow(
    'A Plan ID requires initial Deposit pinned output commitments',
  );
});
