import type { Plan } from './document.js';

const EMPTY_COMMITMENTS =
  'A Plan ID requires initial Deposit pinned output commitments';

export async function planId(plan: Plan): Promise<string> {
  const commitments = initialDepositCommitments(plan);
  if (commitments.length === 0) {
    throw new Error(EMPTY_COMMITMENTS);
  }
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(commitments.join('\n')),
  );
  return hex(digest);
}

function initialDepositCommitments(plan: Plan): readonly string[] {
  const row = plan.rows[0];
  if (row?.kind !== 'deposit') {
    throw new Error('Plan must start with an Initial Deposit');
  }
  return row.step.pinnedOutputs.map((note) => note.commitment);
}

function hex(digest: ArrayBuffer): string {
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}
