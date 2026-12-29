import type { Runtime } from './book.js';
import { requireCancellable } from './carry.js';
import { post } from './channels.js';
import { core, type Signature } from './core.js';
import { SharedAccountError } from './errors.js';
import type { ChangeMessage, PaymentMessage } from './messages.js';
import { checkPayment } from './requests.js';
import { requireOpen } from './send.js';
import type { RequestState } from './state.js';
import { approveChange, confirmChange } from './team-change.js';
import { askWallet, consentText } from './wallet-consent.js';
import { findRequest, teamInForce, type Opened, type Workspace } from './workspace.js';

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
