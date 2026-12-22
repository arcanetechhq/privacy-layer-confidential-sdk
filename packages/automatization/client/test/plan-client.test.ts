import type { Plan } from '@arcanetech/privacy-sdk-automatization-plan';
import { Keypair } from '@stellar/stellar-sdk';
import { expect, it, vi } from 'vitest';
import {
  createPlanClient,
  createSecretDepositSigner,
  depositSigningMessage,
  ConfirmValidationError,
  PlanNotFoundError,
  planProgress,
  readPinnedPresence,
  waitingDeposit,
  type PoolView,
} from '../src/index.js';

const plan: Plan = {
  noteRandom: 'draft-random',
  rows: [
    {
      kind: 'deposit',
      amount: 10n,
      step: {
        freeTokens: 2n,
        interval: 0n,
        pinnedInputs: [],
        pinnedOutputs: [
          {
            plaintext: { amount: 8n, accumulator: 'pin' },
            commitment: 'commitment-remainder',
            nullifierHash: 'nullifier-remainder',
          },
        ],
      },
    },
  ],
};

it('sends decimal amounts and reads a Plan back as bigint', async () => {
  const bodies: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.body) {
        bodies.push(JSON.parse(String(init.body)));
      }
      return Response.json(
        {
          noteRandom: 'draft-random',
          rows: [
            {
              kind: 'deposit',
              amount: '10',
              step: {
                freeTokens: '2',
                interval: '0',
                pinnedInputs: [],
                pinnedOutputs: [],
              },
            },
          ],
        },
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      );
    }),
  );

  const client = createPlanClient({ baseUrl: 'http://automation.test' });
  const composed = await client.compose([
    { account: 'bob-account', amount: 30n },
    { account: 'stpl1carol', amount: 20n, delivery: 'private' },
  ]);

  expect(bodies[0]).toEqual({
    recipients: [
      { account: 'bob-account', amount: '30' },
      { account: 'stpl1carol', amount: '20', delivery: 'private' },
    ],
  });
  expect(composed.rows[0]).toMatchObject({ kind: 'deposit', amount: 10n });
  vi.unstubAllGlobals();
});

it('returns the invocation when the draft deposit is ready', async () => {
  stubReads([
    { id: 'job-1', status: 'pending' },
    {
      id: 'job-1',
      status: 'ready',
      root: 'root',
      pinnedOutputCommitments: ['commitment-remainder'],
      authEntries: ['auth-entry'],
    },
  ]);
  const client = createPlanClient({
    baseUrl: 'http://automation.test',
    pollIntervalMs: 0,
  });
  const invocation = await client.initialDepositInvocation(plan);
  expect(invocation).toMatchObject({
    root: 'root',
    pinnedOutputCommitments: ['commitment-remainder'],
    authEntries: ['auth-entry'],
  });
  vi.unstubAllGlobals();
});

it('throws when a draft deposit has no invocation', async () => {
  stubReads([{ id: 'job-1', status: 'empty' }]);
  const client = createPlanClient({
    baseUrl: 'http://automation.test',
    pollIntervalMs: 0,
  });
  await expect(client.initialDepositInvocation(plan)).rejects.toThrow(
    'Missing deposit invocation',
  );
  vi.unstubAllGlobals();
});

it('returns undefined when a saved plan has no deposit due', async () => {
  stubReads([{ id: 'job-1', status: 'empty' }]);
  const client = createPlanClient({
    baseUrl: 'http://automation.test',
    pollIntervalMs: 0,
  });
  await expect(client.depositToSign('plan-1')).resolves.toBeUndefined();
  vi.unstubAllGlobals();
});

it('throws the proof failure reason', async () => {
  stubReads([{ id: 'job-1', status: 'failed', reason: 'kyt refused' }]);
  const client = createPlanClient({
    baseUrl: 'http://automation.test',
    pollIntervalMs: 0,
  });
  await expect(client.depositToSign('plan-1')).rejects.toThrow('kyt refused');
  vi.unstubAllGlobals();
});

it('throws Proof failed when the proof failure has no reason', async () => {
  stubReads([{ id: 'job-1', status: 'failed' }]);
  const client = createPlanClient({
    baseUrl: 'http://automation.test',
    pollIntervalMs: 0,
  });
  await expect(client.depositToSign('plan-1')).rejects.toThrow('Proof failed');
  vi.unstubAllGlobals();
});

it('throws when the configured reads run out', async () => {
  const seen = stubReads([{ id: 'job-1', status: 'pending' }]);
  const client = createPlanClient({
    baseUrl: 'http://automation.test',
    pollIntervalMs: 0,
    pollAttempts: 2,
  });
  await expect(client.depositToSign('plan-1')).rejects.toThrow(
    'Proof generation timed out',
  );
  expect(seen.reads).toBe(2);
  vi.unstubAllGlobals();
});

it('rejects a poll setting before a request', () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  expect(() =>
    createPlanClient({ baseUrl: 'http://automation.test', pollIntervalMs: -1 }),
  ).toThrow(TypeError);
  expect(() =>
    createPlanClient({
      baseUrl: 'http://automation.test',
      pollIntervalMs: Number.NaN,
    }),
  ).toThrow(TypeError);
  expect(() =>
    createPlanClient({
      baseUrl: 'http://automation.test',
      pollIntervalMs: Number.POSITIVE_INFINITY,
    }),
  ).toThrow(TypeError);
  expect(() =>
    createPlanClient({ baseUrl: 'http://automation.test', pollAttempts: 0 }),
  ).toThrow(TypeError);
  expect(() =>
    createPlanClient({ baseUrl: 'http://automation.test', pollAttempts: 1.5 }),
  ).toThrow(TypeError);
  expect(fetchMock).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

function stubReads(reads: readonly unknown[]): { reads: number } {
  const seen = { reads: 0 };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return Response.json({ id: 'job-1', status: 'pending' }, { status: 202 });
      }
      const body = reads[Math.min(seen.reads, reads.length - 1)];
      seen.reads += 1;
      return Response.json(body);
    }),
  );
  return seen;
}

it('treats a missing deposit signature as not waiting', async () => {
  const pool: PoolView = {
    merkleRoot: async () => 'root',
    isNullifierConsumed: async () => false,
    commitmentsInTree: async () => [],
  };
  const presence = await readPinnedPresence(plan, pool);
  const progress = planProgress(plan, presence);
  expect(waitingDeposit(plan, progress)).toBeUndefined();
  expect(
    waitingDeposit(plan, progress, {
      root: 'root',
      pinnedOutputCommitments: ['commitment-remainder'],
    }),
  ).toBe(0);
  expect(presence.outputCommitmentsInPoolTree).toEqual([]);
});

const derivedPlanId =
  'a943ad55bf173ad96cb22ff1d64dea68a389ad4ee567e6ed95c0856122aa95f4';

function planJson(source: Plan): unknown {
  return {
    noteRandom: source.noteRandom,
    rows: source.rows.map((row) => {
      if (row.kind !== 'deposit') {
        throw new Error('expected a Deposit');
      }
      return {
        kind: 'deposit',
        amount: row.amount.toString(),
        step: {
          freeTokens: row.step.freeTokens.toString(),
          interval: row.step.interval.toString(),
          pinnedInputs: [],
          pinnedOutputs: row.step.pinnedOutputs.map((note) => ({
            plaintext: {
              amount: note.plaintext.amount.toString(),
              accumulator: note.plaintext.accumulator,
            },
            commitment: note.commitment,
            nullifierHash: note.nullifierHash,
          })),
        },
      };
    }),
  };
}

it('returns the Plan ID derived from the draft after Confirm', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ id: derivedPlanId })),
  );
  const client = createPlanClient({ baseUrl: 'http://automation.test' });
  await expect(client.confirm(plan, 'soroban-authorization')).resolves.toEqual({
    id: derivedPlanId,
  });
  vi.unstubAllGlobals();
});

it('fails Confirm when the stored Plan has different initial Deposit commitments', async () => {
  const stored: Plan = {
    ...plan,
    rows: [
      {
        kind: 'deposit',
        amount: 10n,
        step: {
          freeTokens: 2n,
          interval: 0n,
          pinnedInputs: [],
          pinnedOutputs: [
            {
              plaintext: { amount: 8n, accumulator: 'pin' },
              commitment: 'other-commitment',
              nullifierHash: 'nullifier-other',
            },
          ],
        },
      },
    ],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        throw new TypeError('Failed to fetch');
      }
      return Response.json(planJson(stored));
    }),
  );
  const client = createPlanClient({ baseUrl: 'http://automation.test' });
  await expect(client.confirm(plan, 'soroban-authorization')).rejects.toThrow(
    'Plan ID does not match the initial Deposit',
  );
  vi.unstubAllGlobals();
});

it('recovers Confirm when the Plan is readable after a lost response', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        throw new TypeError('Failed to fetch');
      }
      return Response.json(planJson(plan));
    }),
  );
  const client = createPlanClient({ baseUrl: 'http://automation.test' });
  await expect(client.confirm(plan, 'soroban-authorization')).resolves.toEqual({
    id: derivedPlanId,
  });
  vi.unstubAllGlobals();
});

it('rethrows the Confirm error when the Plan is missing after a lost response', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        throw new TypeError('Failed to fetch');
      }
      return new Response('gone', { status: 404 });
    }),
  );
  const client = createPlanClient({ baseUrl: 'http://automation.test' });
  await expect(client.confirm(plan, 'soroban-authorization')).rejects.toThrow(
    'Failed to fetch',
  );
  vi.unstubAllGlobals();
});

it('throws the read error when Confirm recovery cannot read the Plan', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        throw new TypeError('Failed to fetch');
      }
      return new Response('service unavailable', { status: 503 });
    }),
  );
  const client = createPlanClient({ baseUrl: 'http://automation.test' });
  await expect(client.confirm(plan, 'soroban-authorization')).rejects.toThrow(
    'service unavailable',
  );
  vi.unstubAllGlobals();
});

it('recovers Confirm when HTTP 400 finds the matching Plan', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return new Response('Plan ID does not match the initial Deposit', {
          status: 400,
        });
      }
      return Response.json(planJson(plan));
    }),
  );
  const client = createPlanClient({ baseUrl: 'http://automation.test' });
  await expect(client.confirm(plan, 'soroban-authorization')).resolves.toEqual({
    id: derivedPlanId,
  });
  vi.unstubAllGlobals();
});

it('throws a validation error when Confirm HTTP 400 is not recovered', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return new Response('Step is underfunded', { status: 400 });
      }
      return new Response('gone', { status: 404 });
    }),
  );
  const client = createPlanClient({ baseUrl: 'http://automation.test' });
  await expect(client.confirm(plan, 'soroban-authorization')).rejects.toSatisfy(
    (error: unknown) =>
      error instanceof ConfirmValidationError &&
      error.message === 'Step is underfunded',
  );
  vi.unstubAllGlobals();
});

it('does not treat a missing Plan body on HTTP 500 as a missing Plan', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('Plan was not found', { status: 500 })),
  );
  const client = createPlanClient({ baseUrl: 'http://automation.test' });
  await expect(client.read(derivedPlanId)).rejects.not.toBeInstanceOf(
    PlanNotFoundError,
  );
  vi.unstubAllGlobals();
});

it('throws a missing Plan error when read gets HTTP 404', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('gone', { status: 404 })),
  );
  const client = createPlanClient({ baseUrl: 'http://automation.test' });
  await expect(client.read(derivedPlanId)).rejects.toBeInstanceOf(PlanNotFoundError);
  vi.unstubAllGlobals();
});

it('rejects a Confirm response whose Plan ID does not match the draft', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ id: 'plan-1' })),
  );
  const client = createPlanClient({ baseUrl: 'http://automation.test' });
  await expect(client.confirm(plan, 'soroban-authorization')).rejects.toThrow(
    'Confirm returned a different Plan ID',
  );
  vi.unstubAllGlobals();
});

it('signs the deposit message with a Stellar secret key', async () => {
  const keypair = Keypair.random();
  const signer = createSecretDepositSigner({ secretKey: keypair.secret() });
  const invocation = {
    root: 'root',
    pinnedOutputCommitments: ['commitment-remainder'],
  };
  const signature = await signer.sign(invocation);
  expect(
    keypair.verify(
      Buffer.from(depositSigningMessage(invocation)),
      Buffer.from(signature, 'base64'),
    ),
  ).toBe(true);
});
