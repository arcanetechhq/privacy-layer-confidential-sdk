import type { Runtime } from './book.js';
import { post } from './channels.js';
import { core } from './core.js';
import { SharedAccountError } from './errors.js';
import type { PaymentMessage } from './messages.js';
import { checkPayment } from './requests.js';
import { buildSubmission, requireOpen } from './send.js';
import { approveChange, confirmChange } from './team-change.js';
import { findRequest, teamInForce, type Opened, type Workspace } from './workspace.js';

const SETTLE_ATTEMPTS = 10;
const SETTLE_MS = 2000;

export async function confirmRequest(
  runtime: Runtime,
  { book, state, snapshot }: Opened,
  requestId: string,
): Promise<void> {
  const request = findRequest(state, requestId);
  requireOpen(request);
  if (request.message.kind !== 'change') {
    throw new SharedAccountError('unknown_request', 'This is not a team change.');
  }
  await confirmChange(runtime, book, state, {
    request,
    change: request.message,
    snapshot,
  });
}

async function signChange(
  runtime: Runtime,
  { book, state, snapshot }: Opened,
  requestId: string,
  warningsRead: boolean,
) {
  const request = findRequest(state, requestId);
  if (request.message.kind !== 'change') {
    return;
  }
  const { warnings, approve } = await approveChange(runtime, book, state, {
    request,
    change: request.message,
    snapshot,
  });
  if (warnings.length > 0 && !warningsRead) {
    throw new SharedAccountError(
      'needs_attention',
      'Read the warnings before you approve.',
      warnings,
    );
  }
  return approve();
}

async function signPayment(
  runtime: Runtime,
  { book, state }: Opened,
  message: PaymentMessage,
) {
  await checkPayment(runtime, message);
  const now = teamInForce(state);
  if (!state.requests.get(message.request.id)?.teams.has(now.team.hash)) {
    // Prepared before a team change: the new members have not seen it.
    await post(runtime, now, message);
  }
  return core.approvePayment(book.account, message.request, runtime.secret);
}

export async function approveRequest(
  runtime: Runtime,
  opened: Opened,
  requestId: string,
  warningsRead: boolean,
): Promise<void> {
  const request = findRequest(opened.state, requestId);
  requireOpen(request);
  const now = teamInForce(opened.state);
  const { message } = request;
  const signature =
    message.kind === 'change'
      ? await signChange(runtime, opened, requestId, warningsRead)
      : await signPayment(runtime, opened, message);
  if (signature) {
    await post(runtime, now, {
      kind: 'approval',
      request: message.request.id,
      signature,
    });
  }
}

async function attempt(
  { runtime }: Workspace,
  { book, state, snapshot }: Opened,
  requestId: string,
): Promise<{ txHash?: string }> {
  const request = findRequest(state, requestId);
  const submission = await buildSubmission(runtime, book, { state, snapshot, request });
  return runtime.config.relay.submit(submission);
}

/** Another operation of the account may come first. Then this one is computed again, once. */
export async function submitRequest(
  workspace: Workspace,
  accountId: string,
  requestId: string,
): Promise<{ txHash?: string }> {
  const opened = await workspace.open(accountId);
  const before = opened.book.operations.length;
  try {
    return await attempt(workspace, opened, requestId);
  } catch (error) {
    if (error instanceof SharedAccountError) {
      throw error;
    }
    const next = await workspace.open(accountId);
    if (findRequest(next.state, requestId).status === 'done') {
      return {};
    }
    if (next.book.operations.length === before) {
      throw error;
    }
    return attempt(workspace, next, requestId);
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
export async function waitUntilDone(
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
