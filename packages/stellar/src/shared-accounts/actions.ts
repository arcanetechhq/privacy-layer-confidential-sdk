import type { Runtime } from './book.js';
import { requireCancellable } from './carry.js';
import { post } from './channels.js';
import { core, type Signature } from './core.js';
import { SharedAccountError } from './errors.js';
import type { ChangeMessage, PaymentMessage } from './messages.js';
import { checkPayment } from './requests.js';
import { prepareSubmission, proveSubmission, requireOpen } from './send.js';
import { requireNobodyElseSending, SENDING_MS } from './sending.js';
import type { RequestState } from './state.js';
import { approveChange, confirmChange } from './team-change.js';
import { askWallet, consentText } from './wallet-consent.js';
import { findRequest, teamInForce, type Opened, type Workspace } from './workspace.js';

const SETTLE_ATTEMPTS = 10;
const SETTLE_MS = 2000;

type Asked = { requestId: string; warningsRead?: boolean };
type Checked = {
  message: PaymentMessage | ChangeMessage;
  sign: () => Promise<Signature>;
};

function requireChange(message: Checked['message']): ChangeMessage {
  if (message.kind !== 'change') {
    throw new SharedAccountError('unknown_request', 'This is not a team change.');
  }
  return message;
}

async function checkChange(
  runtime: Runtime,
  { book, state, snapshot }: Opened,
  request: RequestState,
  warningsRead: boolean,
): Promise<Checked> {
  const change = requireChange(request.message);
  const input = { request, change, snapshot };
  const { warnings, approve } = await approveChange(runtime, book, state, input);
  if (warnings.length > 0 && !warningsRead) {
    throw new SharedAccountError(
      'needs_attention',
      'Read the warnings before you approve.',
      warnings,
    );
  }
  return { message: change, sign: async () => approve() };
}

async function checkMoney(
  runtime: Runtime,
  { book, state }: Opened,
  message: PaymentMessage,
): Promise<Checked> {
  await checkPayment(runtime, message);
  const sign = async () => {
    const now = teamInForce(state);
    if (!state.requests.get(message.request.id)?.teams.has(now.team.hash)) {
      // Prepared before a team change: the new members have not seen it.
      await post(runtime, book, now, message);
    }
    return core.approvePayment(book.account, message.request, runtime.secret);
  };
  return { message, sign };
}

async function checkRequest(
  runtime: Runtime,
  opened: Opened,
  { requestId, warningsRead = false }: Asked,
): Promise<Checked> {
  const request = findRequest(opened.state, requestId);
  requireOpen(request);
  teamInForce(opened.state);
  const { message } = request;
  return message.kind === 'change'
    ? checkChange(runtime, opened, request, warningsRead)
    : checkMoney(runtime, opened, message);
}

/** Signs what the person saw in the wallet. Everything is checked again: the account may have moved meanwhile. */
export async function signRequest(
  { runtime, opened }: { runtime: Runtime; opened: Opened },
  asked: Asked & { text: string },
): Promise<void> {
  const { message, sign } = await checkRequest(runtime, opened, asked);
  if ((await consentText(runtime, opened.book, 'Approve', message)) !== asked.text) {
    throw new SharedAccountError('unknown_request', 'The request has changed.');
  }
  await post(runtime, opened.book, teamInForce(opened.state), {
    kind: 'approval',
    request: message.request.id,
    signature: await sign(),
  });
}

export async function approveRequest(
  workspace: Workspace,
  accountId: string,
  asked: Asked,
): Promise<void> {
  const { runtime } = workspace;
  const seen = await workspace.open(accountId);
  const { message } = await checkRequest(runtime, seen, asked);
  const text = await consentText(runtime, seen.book, 'Approve', message);
  await askWallet(runtime, text);
  const opened = await workspace.open(accountId);
  await signRequest({ runtime, opened }, { ...asked, text });
}

export async function confirmRequest(
  runtime: Runtime,
  { book, state, snapshot }: Opened,
  requestId: string,
): Promise<void> {
  const request = findRequest(state, requestId);
  requireOpen(request);
  const change = requireChange(request.message);
  await confirmChange(runtime, book, state, { request, change, snapshot });
}

/** The wallet of the member agrees to an action with a known request. */
export async function askAbout(
  workspace: Workspace,
  accountId: string,
  requestId: string,
  action: 'Confirm' | 'Cancel',
): Promise<void> {
  const { book, state } = await workspace.open(accountId);
  const request = findRequest(state, requestId);
  const { runtime } = workspace;
  if (action === 'Confirm') {
    requireOpen(request);
    requireChange(request.message);
  } else {
    requireCancellable(runtime, state, request);
  }
  await askWallet(runtime, await consentText(runtime, book, action, request.message));
}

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

/** The others see that the request is being sent, until it is done or has surely failed. */
async function attempt(
  workspace: Workspace,
  opened: Opened,
  requestId: string,
): Promise<{ txHash?: string }> {
  const { runtime } = workspace;
  const { book, state, snapshot } = opened;
  const request = findRequest(state, requestId);
  requireNobodyElseSending(runtime, request);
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
    const submission = await proveSubmission(runtime, operation);
    await requireStillOpen(workspace, opened, requestId);
    isOnItsWay = true;
    return await runtime.config.relay.submit(submission);
  } catch (error) {
    if (!isOnItsWay || wasRefused(error)) {
      await tellStopped(runtime, opened, id);
    }
    throw error;
  }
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
