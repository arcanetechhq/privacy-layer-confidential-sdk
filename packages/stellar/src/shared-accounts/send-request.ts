import type { Runtime } from './book.js';
import { post } from './channels.js';
import { SharedAccountError } from './errors.js';
import { tellStage, type SendOptions } from './send-stage.js';
import { prepareSubmission, proveSubmission, requireOpen } from './send.js';
import { requireNobodyElseSending, SENDING_MS } from './sending.js';
import { findRequest, teamInForce, type Opened, type Workspace } from './workspace.js';

const SETTLE_ATTEMPTS = 10;
const SETTLE_MS = 2000;

const TIMED_OUT = 'settlement_timed_out';

function wasRefused(error: unknown): boolean {
  const { reason } = (error ?? {}) as { reason?: unknown };
  return typeof reason === 'string' && reason !== TIMED_OUT;
}

const tellSending = (
  runtime: Runtime,
  { book, state }: Opened,
  request: bigint,
  until: number,
): Promise<void> =>
  post(runtime, book, teamInForce(state), {
    kind: 'sending',
    request,
    until: BigInt(until),
  });

/** Says that nothing is being sent any more. Every time with another number: the same words twice are one message. */
function tellStopped(runtime: Runtime, opened: Opened, request: bigint): Promise<void> {
  const told = opened.book.items.filter(
    ({ message }) => message.kind === 'sending' && message.request === request,
  );
  return tellSending(runtime, opened, request, told.length);
}

/** A "no" that came before the others knew about the sending, or while the proof was made. */
async function requireStillOpen(
  workspace: Workspace,
  opened: Opened,
  requestId: string,
): Promise<void> {
  requireOpen(findRequest(await workspace.hear(opened), requestId));
}

type Sending = SendOptions & { requestId: string };

/** The others see that the request is being sent, until it is done or has surely failed. */
async function attempt(
  workspace: Workspace,
  opened: Opened,
  sending: Sending,
): Promise<{ txHash?: string }> {
  const { requestId } = sending;
  const { runtime } = workspace;
  const { book, state, snapshot } = opened;
  const request = findRequest(state, requestId);
  requireNobodyElseSending(runtime, request);
  tellStage(sending, 'preparing');
  const operation = await prepareSubmission(runtime, book, {
    state,
    snapshot,
    request,
  });
  const { id } = request.message.request;
  await tellSending(runtime, opened, id, runtime.now() + SENDING_MS);
  let isOnItsWay = false;
  try {
    await requireStillOpen(workspace, opened, requestId);
    tellStage(sending, 'proving');
    const submission = await proveSubmission(runtime, operation);
    tellStage(sending, 'rechecking');
    await requireStillOpen(workspace, opened, requestId);
    isOnItsWay = true;
    tellStage(sending, 'submitting');
    return await runtime.config.relay.submit(submission);
  } catch (error) {
    if (!isOnItsWay || wasRefused(error)) {
      await tellStopped(runtime, opened, id);
    }
    throw error;
  }
}

/** Another operation of the account may come first. Then this one is computed again, once. */
async function submitRequest(
  workspace: Workspace,
  accountId: string,
  sending: Sending,
): Promise<{ txHash?: string }> {
  const { requestId } = sending;
  tellStage(sending, 'checking');
  const opened = await workspace.open(accountId);
  const before = opened.book.operations.length;
  try {
    return await attempt(workspace, opened, sending);
  } catch (error) {
    if (error instanceof SharedAccountError) {
      throw error;
    }
    tellStage(sending, 'checking');
    const next = await workspace.open(accountId);
    if (findRequest(next.state, requestId).status === 'done') {
      return {};
    }
    if (next.book.operations.length === before) {
      throw error;
    }
    return attempt(workspace, next, sending);
  }
}

async function isDone(
  workspace: Workspace,
  accountId: string,
  requestId: string,
): Promise<boolean> {
  try {
    const { state } = await workspace.open(accountId);
    return findRequest(state, requestId).status === 'done';
  } catch {
    return false;
  }
}

/** The network has accepted the operation. The node this device reads may show it a little later. */
async function waitUntilDone(
  workspace: Workspace,
  accountId: string,
  requestId: string,
): Promise<void> {
  for (let look = 0; look < SETTLE_ATTEMPTS; look += 1) {
    if (await isDone(workspace, accountId, requestId)) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  }
}

/** Sends an approved request and waits until this device sees it done. */
export async function sendRequest(
  workspace: Workspace,
  accountId: string,
  sending: Sending,
): Promise<{ txHash?: string }> {
  const sent = await submitRequest(workspace, accountId, sending);
  tellStage(sending, 'verifying');
  await waitUntilDone(workspace, accountId, sending.requestId);
  return sent;
}
