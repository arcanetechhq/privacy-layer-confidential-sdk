import { getJson } from '../transport/index.js';
import type { PreparedDepositInvocation } from './plan-client.js';

const DEFAULT_POLL_INTERVAL_MS = 1000;
const DEFAULT_POLL_ATTEMPTS = 180;

export interface DepositSigningPoll {
  readonly intervalMs: number;
  readonly attempts: number;
}

type JobView =
  | { readonly kind: 'pending' }
  | { readonly kind: 'empty' }
  | { readonly kind: 'failed'; readonly reason: string }
  | { readonly kind: 'ready'; readonly invocation: PreparedDepositInvocation };

export function depositSigningPoll(options: {
  readonly pollIntervalMs?: number;
  readonly pollAttempts?: number;
}): DepositSigningPoll {
  return {
    intervalMs: finiteInterval(options.pollIntervalMs),
    attempts: wholeAttempts(options.pollAttempts),
  };
}

export async function waitForDepositSigning(
  baseUrl: string,
  started: Promise<unknown>,
  poll: DepositSigningPoll,
): Promise<PreparedDepositInvocation | undefined> {
  const jobId = signingJobId(await started);
  for (let attempt = 0; attempt < poll.attempts; attempt += 1) {
    const view = jobView(
      await getJson(baseUrl, `/plans/signing-jobs/${encodeURIComponent(jobId)}`),
    );
    if (view.kind === 'pending') {
      await pauseBeforeNextRead(poll, attempt);
      continue;
    }
    if (view.kind === 'empty') {
      return undefined;
    }
    if (view.kind === 'failed') {
      throw new Error(view.reason);
    }
    return view.invocation;
  }
  throw new Error('Proof generation timed out');
}

function finiteInterval(value: number | undefined): number {
  const intervalMs = value ?? DEFAULT_POLL_INTERVAL_MS;
  if (!Number.isFinite(intervalMs) || intervalMs < 0) {
    throw new TypeError(
      'pollIntervalMs must be a finite number greater than or equal to 0',
    );
  }
  return intervalMs;
}

function wholeAttempts(value: number | undefined): number {
  const attempts = value ?? DEFAULT_POLL_ATTEMPTS;
  if (!Number.isInteger(attempts) || attempts < 1) {
    throw new TypeError('pollAttempts must be an integer greater than or equal to 1');
  }
  return attempts;
}

async function pauseBeforeNextRead(
  poll: DepositSigningPoll,
  attempt: number,
): Promise<void> {
  if (attempt + 1 >= poll.attempts) {
    return;
  }
  await delay(poll.intervalMs);
}

function signingJobId(body: unknown): string {
  const id = record(body).id;
  if (typeof id !== 'string' || id.length === 0) {
    throw new TypeError('Missing signing job');
  }
  return id;
}

function jobView(body: unknown): JobView {
  const status = record(body).status;
  if (status === 'pending') {
    return { kind: 'pending' };
  }
  if (status === 'empty') {
    return { kind: 'empty' };
  }
  if (status === 'failed') {
    return { kind: 'failed', reason: reasonOf(record(body).reason) };
  }
  if (status === 'ready') {
    return { kind: 'ready', invocation: invocationOf(body) };
  }
  throw new TypeError('Missing signing job');
}

function invocationOf(body: unknown): PreparedDepositInvocation {
  const source = record(body);
  if (
    typeof source.root !== 'string' ||
    !Array.isArray(source.pinnedOutputCommitments)
  ) {
    throw new TypeError('Missing deposit invocation');
  }
  const authEntries = Array.isArray(source.authEntries)
    ? source.authEntries.filter((entry): entry is string => typeof entry === 'string')
    : [];
  return {
    root: source.root,
    pinnedOutputCommitments: source.pinnedOutputCommitments.map(String),
    ...(authEntries.length > 0 ? { authEntries } : {}),
  };
}

function record(body: unknown): Record<string, unknown> {
  if (body === null || typeof body !== 'object') {
    throw new TypeError('Missing signing job');
  }
  return body as Record<string, unknown>;
}

function reasonOf(value: unknown): string {
  return typeof value === 'string' && value.length > 0 ? value : 'Proof failed';
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}
