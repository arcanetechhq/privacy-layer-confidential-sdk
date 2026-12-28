import { isTerminalRelayStatus } from './poll-pending-operation.js';
import { createRelayApi } from './relay-api.js';
import { RelayApiError } from './relay-api-error.js';
import { requireRelayOrigin } from './relay-config.js';
import { RELAY_PACKAGE_VERSION_V1, serializeRelayPackage } from './serialize.js';
import {
  RELAY_STATUS,
  type CreateRelayApiInput,
  type RelayRequestStatus,
} from './types.js';

const ADDRESSES_SEGMENT = 'shared-account-addresses';
const DEFAULT_POLL_INTERVAL_MS = 2000;
const DEFAULT_MAX_ATTEMPTS = 60;
const SERVER_ERROR = 500;

export type SharedAccountRelaySubmission = {
  poolContract: string;
  zkConfigNonce: bigint;
  proofHex: string;
  publicSignalsHex: string;
  ciphertextHex: string;
  outputNoteEphemeralScalars: string[];
  applicationIdHints: string[];
};

export type SharedAccountRelayClient = {
  /** Resolves when the network has accepted the operation, throws when it was refused. */
  submit: (submission: SharedAccountRelaySubmission) => Promise<{ txHash?: string }>;
  /** Submits a signed registration of a shared account address and waits for the network. */
  registerAddress: (signedAuthorizationXdr: string) => Promise<void>;
};

export type CreateSharedAccountRelayInput = CreateRelayApiInput & {
  pollIntervalMs?: number;
  maxAttempts?: number;
};

type AddressState = { status: string };

function readAddressState(payload: unknown): AddressState {
  const { status } = (payload ?? {}) as Partial<AddressState>;
  return { status: String(status ?? '') };
}

async function requestAddress(
  fetchImpl: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
): Promise<AddressState> {
  const response = await fetchImpl(url, init);
  const payload: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const { reason } = payload as { reason?: unknown };
    throw new RelayApiError({
      reason: typeof reason === 'string' ? reason : 'infrastructure_failed',
      httpStatus: response.status,
    });
  }
  return readAddressState(payload);
}

type Limits = { pollIntervalMs: number; maxAttempts: number };

/** The relayer already has the work. A lost answer about its state says nothing about the work. */
function ignoreLostRead(error: unknown): undefined {
  if (error instanceof RelayApiError && error.httpStatus < SERVER_ERROR) {
    throw error;
  }
}

/** Looks again until `isOver`, and returns the last answer. */
async function poll<T>(
  input: { read: () => Promise<T>; isOver: (value: T) => boolean },
  limits: Limits,
): Promise<T> {
  for (let attempt = 0; attempt < limits.maxAttempts; attempt += 1) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, limits.pollIntervalMs));
    }
    const value = await input.read().catch(ignoreLostRead);
    if (value !== undefined && input.isOver(value)) {
      return value;
    }
  }
  throw new RelayApiError({ reason: 'settlement_timed_out', httpStatus: 0 });
}

function settled(status: RelayRequestStatus): { txHash?: string } {
  if (status.status !== RELAY_STATUS.succeeded) {
    throw new RelayApiError({
      reason: status.publicReason ?? status.status,
      httpStatus: 0,
    });
  }
  return status.transactionHash ? { txHash: status.transactionHash } : {};
}

const packageOf = (submission: SharedAccountRelaySubmission) =>
  serializeRelayPackage({
    version: RELAY_PACKAGE_VERSION_V1,
    poolSelector: submission.poolContract,
    zkConfigNonce: submission.zkConfigNonce,
    proofBytes: submission.proofHex,
    publicSignals: submission.publicSignalsHex,
    ciphertextBytes: submission.ciphertextHex,
    outputNoteEphemeralScalars: submission.outputNoteEphemeralScalars,
    applicationIdHints: submission.applicationIdHints,
  });

async function registerAddress(
  input: { fetchImpl: typeof globalThis.fetch; url: string; limits: Limits },
  authorization: string,
): Promise<void> {
  const { fetchImpl, url, limits } = input;
  const init = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ authorization }),
  };
  await requestAddress(fetchImpl, url, init);
  const last = await poll(
    {
      read: () => requestAddress(fetchImpl, `${url}/state`, init),
      isOver: ({ status }) => status !== 'accepted',
    },
    limits,
  );
  if (last.status !== 'registered') {
    throw new RelayApiError({ reason: 'address_not_registered', httpStatus: 0 });
  }
}

/** The relayer for accounts that several people hold: no member shows up on the network. */
export function createSharedAccountRelay(
  input: CreateSharedAccountRelayInput,
): SharedAccountRelayClient {
  const api = createRelayApi(input);
  const fetchImpl = input.fetch ?? globalThis.fetch.bind(globalThis);
  const url = `${requireRelayOrigin(input.origin)}/${ADDRESSES_SEGMENT}`;
  const limits = {
    pollIntervalMs: input.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    maxAttempts: input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
  };
  return {
    submit: async (submission) => {
      const { relayRequestId } = await api.createRequest(packageOf(submission));
      const last = await poll(
        {
          read: () => api.readStatus(relayRequestId),
          isOver: ({ status }) => isTerminalRelayStatus(status),
        },
        limits,
      );
      return settled(last);
    },
    registerAddress: (authorization) =>
      registerAddress({ fetchImpl, url, limits }, authorization),
  };
}
