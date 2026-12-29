import {
  SHARED_ACCOUNT_ZK_NONCE,
  type sharedAccount,
} from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { Book, Runtime } from './book.js';
import { closedError } from './closing.js';
import { core, type SharedRequest } from './core.js';
import { SharedAccountError } from './errors.js';
import { notesFor, notesForChange } from './note-choice.js';
import type { PoolSnapshot, SharedAccountSubmission } from './ports.js';
import { checkPayment } from './requests.js';
import type { AccountState, RequestState } from './state.js';
import { fullChange } from './team-change.js';

/** The place of the application id among the fields of one audit slot. */
const AUDIT_APPLICATION_ID = 8;

export type SendInput = {
  state: AccountState;
  request: RequestState;
  snapshot: PoolSnapshot;
};

export function requireOpen({ status }: RequestState): void {
  if (status === 'closed') {
    throw closedError();
  }
  if (status !== 'open') {
    throw new SharedAccountError('request_not_open', `The request is ${status}.`);
  }
}

async function whatToSend(
  runtime: Runtime,
  book: Book,
  { state, request }: SendInput,
): Promise<{ request: SharedRequest; notes: sharedAccount.PlacedNote[] }> {
  const { message } = request;
  if (message.kind === 'change') {
    return {
      request: fullChange(book, request, message),
      notes: notesForChange(state.money),
    };
  }
  await checkPayment(runtime, message);
  return { request: message.request, notes: notesFor(message, state.money) };
}

/** Everything that can be checked before the long work of proving. */
export async function prepareSubmission(
  runtime: Runtime,
  book: Book,
  input: SendInput,
): Promise<sharedAccount.SharedOperation> {
  const { record, now } = input.state;
  requireOpen(input.request);
  if (record === undefined || !now) {
    throw new SharedAccountError('not_in_team', 'You are not in the team in force.');
  }
  const { approvals } = input.request;
  if (BigInt(approvals.length) < now.team.threshold) {
    throw new SharedAccountError(
      'not_enough_approvals',
      `${approvals.length} of ${now.team.threshold} approvals.`,
    );
  }
  const { auditPublicKey } = runtime.config;
  return core.prepareOperation({
    account: book.account,
    record,
    approvals,
    ...(await whatToSend(runtime, book, input)),
    tree: input.snapshot,
    auditKey: [BigInt(auditPublicKey[0]), BigInt(auditPublicKey[1])],
  });
}

export async function proveSubmission(
  { config: { pool, prover } }: Runtime,
  operation: sharedAccount.SharedOperation,
): Promise<SharedAccountSubmission> {
  const { keys, audit } = operation;
  return {
    ...(await prover.prove(operation)),
    poolContract: pool.address,
    zkConfigNonce: BigInt(SHARED_ACCOUNT_ZK_NONCE),
    outputNoteEphemeralScalars: keys.outputs.map(({ eph }) => eph.toString()),
    applicationIdHints: audit.map((slot) => String(slot[AUDIT_APPLICATION_ID])),
  };
}
