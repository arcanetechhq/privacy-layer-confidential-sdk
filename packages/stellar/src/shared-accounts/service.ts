import {
  approveRequest,
  confirmRequest,
  submitRequest,
  waitUntilDone,
} from './actions.js';
import { createRuntime, type Runtime } from './book.js';
import { post } from './channels.js';
import { requireNotClosed } from './closing.js';
import { fieldHex } from './core.js';
import { newAccount, finishCreation, type NewAccountIntent } from './creation.js';
import { exportCopy } from './export-copy.js';
import type { PaymentMessage } from './messages.js';
import type { SharedAccountsConfig } from './ports.js';
import { buildMerge, buildPayment, type PaymentIntent } from './requests.js';
import { readState } from './state.js';
import { openStoreFile } from './store.js';
import { proposeTeam, type TeamChangeIntent } from './team-change.js';
import type { SharedAccountView } from './views.js';
import { findRequest, teamInForce, Workspace } from './workspace.js';

/** Accounts that several people hold together: M of N members approve each operation. */
export class SharedAccountsService {
  private readonly runtime: Runtime;

  constructor(private readonly workspace: Workspace) {
    this.runtime = workspace.runtime;
  }

  /** What was known at the last `sync`. */
  list(): Promise<SharedAccountView[]> {
    return this.workspace.views();
  }

  /** Reads invitations, messages and the pool. */
  sync(): Promise<SharedAccountView[]> {
    return this.workspace.inTurn(async () => {
      await this.workspace.sync();
      return this.workspace.views();
    });
  }

  create(intent: NewAccountIntent): Promise<SharedAccountView> {
    const { workspace, runtime } = this;
    return workspace.inTurn(async () => {
      const book = await newAccount(runtime, intent);
      workspace.store.books.push(book);
      // Saved first: the registration is permanent, and only this device has the secrets.
      await workspace.save();
      await finishCreation(runtime, book);
      return workspace.view(book);
    });
  }

  /** Puts an invited account among the own ones, or away. Nothing is lost by hiding. */
  setStatus(accountId: string, status: 'added' | 'hidden'): Promise<void> {
    return this.workspace.inTurn(async () => {
      const book = this.workspace.book(accountId);
      const { now } = readState(this.runtime, book);
      if (status === 'added' && now) {
        await post(this.runtime, now, { kind: 'opened' });
      }
      book.status = status;
    });
  }

  /** The name only this person sees. An empty name brings the name of the team back. */
  setOwnName(accountId: string, name: string): Promise<void> {
    return this.workspace.inTurn(async () => {
      const book = this.workspace.book(accountId);
      delete book.ownName;
      if (name.trim()) {
        book.ownName = name.trim();
      }
    });
  }

  /** The name everybody sees. */
  rename(accountId: string, name: string): Promise<void> {
    return this.change(accountId, async ({ state }) => {
      await post(this.runtime, teamInForce(state), { kind: 'rename', name });
    });
  }

  /** Prepares a payment or a withdrawal and approves it. Returns the id of the request. */
  pay(accountId: string, intent: PaymentIntent): Promise<string> {
    return this.propose(accountId, () => buildPayment(this.runtime, intent));
  }

  /** Joins the two largest parts of one token into one. */
  merge(
    accountId: string,
    input: { asset: string; expiresAt: number },
  ): Promise<string> {
    return this.propose(accountId, async () =>
      buildMerge(input.asset, input.expiresAt),
    );
  }

  /** Prepares a team change. Everybody of the next team confirms it, then the present team approves it. */
  changeTeam(accountId: string, intent: TeamChangeIntent): Promise<string> {
    const { workspace, runtime } = this;
    return workspace.inTurn(async () => {
      const { book, state } = await workspace.open(accountId);
      requireNotClosed(book);
      const id = await proposeTeam(runtime, book, state, intent);
      const requestId = fieldHex(id);
      const next = await workspace.open(accountId);
      await confirmRequest(runtime, next, requestId);
      await workspace.open(accountId);
      return requestId;
    });
  }

  /** "I hold the secrets of the next team." */
  confirm(accountId: string, requestId: string): Promise<void> {
    return this.change(accountId, (opened) =>
      confirmRequest(this.runtime, opened, requestId),
    );
  }

  /** Checks a request and signs it. Throws `needs_attention` with warnings that a person has to read first. */
  approve(
    accountId: string,
    requestId: string,
    options: { warningsRead?: boolean } = {},
  ): Promise<void> {
    return this.change(accountId, (opened) =>
      approveRequest(this.runtime, opened, requestId, options.warningsRead === true),
    );
  }

  /** Tells the others "no". An approval given before stays valid until the request expires. */
  decline(accountId: string, requestId: string): Promise<void> {
    return this.answer(accountId, requestId, 'decline');
  }

  /** Applications no longer sign or send the request. Only its author can cancel it. */
  cancel(accountId: string, requestId: string): Promise<void> {
    return this.answer(accountId, requestId, 'cancel');
  }

  /** Any member of the team can send an approved request. */
  send(accountId: string, requestId: string): Promise<{ txHash?: string }> {
    return this.workspace.inTurn(async () => {
      const sent = await submitRequest(this.workspace, accountId, requestId);
      await waitUntilDone(this.workspace, accountId, requestId);
      return sent;
    });
  }

  /** An encrypted file with the secrets and the money of one account. It works without any service, and nobody can restore its password. */
  exportCopy(accountId: string, password: string): Promise<string> {
    return this.workspace.inTurn(async () =>
      exportCopy(this.runtime, await this.workspace.open(accountId), password),
    );
  }

  /** Does one thing with the newest state and reads the result back. */
  private change(
    accountId: string,
    work: (opened: Awaited<ReturnType<Workspace['open']>>) => Promise<void>,
  ): Promise<void> {
    return this.workspace.inTurn(async () => {
      await work(await this.workspace.open(accountId));
      await this.workspace.open(accountId);
    });
  }

  private propose(
    accountId: string,
    build: () => Promise<PaymentMessage>,
  ): Promise<string> {
    const { workspace, runtime } = this;
    return workspace.inTurn(async () => {
      const { book, state } = await workspace.open(accountId);
      requireNotClosed(book);
      const message = await build();
      await post(runtime, teamInForce(state), message);
      const requestId = fieldHex(message.request.id);
      await approveRequest(runtime, await workspace.open(accountId), requestId, false);
      await workspace.open(accountId);
      return requestId;
    });
  }

  private answer(
    accountId: string,
    requestId: string,
    kind: 'decline' | 'cancel',
  ): Promise<void> {
    return this.change(accountId, async ({ state }) => {
      const { message } = findRequest(state, requestId);
      await post(this.runtime, teamInForce(state), {
        kind,
        request: message.request.id,
      });
    });
  }
}

export async function createSharedAccounts(
  config: SharedAccountsConfig,
): Promise<SharedAccountsService> {
  const runtime = await createRuntime(config);
  const file = await openStoreFile(runtime);
  return new SharedAccountsService(new Workspace(runtime, file, await file.load()));
}
