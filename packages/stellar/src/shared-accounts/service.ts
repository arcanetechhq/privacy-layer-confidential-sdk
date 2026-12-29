import {
  approveRequest,
  askAbout,
  confirmRequest,
  signRequest,
  submitRequest,
  waitUntilDone,
} from './actions.js';
import { agree, forgetAgreed } from './agreed.js';
import { createRuntime, type Runtime } from './book.js';
import { post } from './channels.js';
import { requireNotClosed } from './closing.js';
import { fieldHex } from './core.js';
import { newAccount, finishCreation, type NewAccountIntent } from './creation.js';
import { exportCopy } from './export-copy.js';
import type { PaymentMessage } from './messages.js';
import { packInvitation, packRequest } from './passing.js';
import type { OpenedFile } from './unpacking.js';
import type { SharedAccountsConfig } from './ports.js';
import { buildMerge, buildPayment, type PaymentIntent } from './requests.js';
import { carryRequest } from './carry.js';
import { requireNotSending } from './sending.js';
import { payDebts } from './sign-agreed.js';
import { readState } from './state.js';
import { openStoreFile } from './store.js';
import { proposeTeam, type TeamChangeIntent } from './team-change.js';
import type { SharedAccountView } from './views.js';
import { askWallet, consentText } from './wallet-consent.js';
import { findRequest, teamInForce, Workspace, type Opened } from './workspace.js';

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
      await payDebts(this.workspace);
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
        await post(this.runtime, book, now, { kind: 'opened' });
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
    return this.change(accountId, async ({ book, state }) => {
      await post(this.runtime, book, teamInForce(state), { kind: 'rename', name });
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
      buildMerge(this.runtime, input.asset, input.expiresAt),
    );
  }

  /** Everybody of the next team confirms it, then the present team approves it. `sync()` adds the approval of the author then. */
  changeTeam(accountId: string, intent: TeamChangeIntent): Promise<string> {
    const { workspace, runtime } = this;
    return workspace.inTurn(async () => {
      const { book, state } = await workspace.open(accountId);
      requireNotClosed(book);
      let text = '';
      const id = await proposeTeam(runtime, book, state, {
        ...intent,
        ask: async (change) => {
          text = await consentText(runtime, book, 'Propose', change);
          await askWallet(runtime, text);
        },
      });
      agree(book, { request: id, text });
      const requestId = fieldHex(id);
      const next = await workspace.open(accountId);
      await confirmRequest(runtime, next, requestId);
      await workspace.open(accountId);
      return requestId;
    });
  }

  /** "I hold the secrets of the next team." */
  confirm(accountId: string, requestId: string): Promise<void> {
    return this.change(
      accountId,
      (opened) => confirmRequest(this.runtime, opened, requestId),
      () => askAbout(this.workspace, accountId, requestId, 'Confirm'),
    );
  }

  /** Checks a request, shows it in the wallet, and signs it. Throws `needs_attention` with warnings that a person has to read first. */
  approve(
    accountId: string,
    requestId: string,
    options: { warningsRead?: boolean } = {},
  ): Promise<void> {
    const { workspace } = this;
    return workspace.inTurn(async () => {
      await approveRequest(workspace, accountId, { requestId, ...options });
      await workspace.open(accountId);
    });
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

  /**
   * Text with one request and the answers to it, for a file or a link when the exchange does not work.
   * Only members can read it. New members get their invitation in it too. It needs no network.
   */
  async exportRequest(accountId: string, requestId: string): Promise<string> {
    const book = this.workspace.book(accountId);
    findRequest(readState(this.runtime, book), requestId);
    return packRequest(this.runtime, book, requestId);
  }

  /** Text that lets the other members of the team in force find the account without the exchange. */
  async exportInvitation(accountId: string): Promise<string> {
    const book = this.workspace.book(accountId);
    const team = teamInForce(readState(this.runtime, book));
    return packInvitation(this.runtime, book, team);
  }

  /** Reads what `exportRequest()` or `exportInvitation()` of another member made. Nothing is approved by it. */
  openFile(text: string): Promise<OpenedFile> {
    return this.workspace.inTurn(() => this.workspace.openFile(text));
  }

  /** False when the exchange did not answer the last time. The pool is read all the same. */
  get isExchangeReachable(): boolean {
    return this.workspace.isExchangeReachable;
  }

  /** Does one thing with the newest state and reads the result back. */
  private change(
    accountId: string,
    work: (opened: Opened) => Promise<void>,
    ask?: () => Promise<void>,
  ): Promise<void> {
    return this.workspace.inTurn(async () => {
      await ask?.();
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
      const { book } = await workspace.open(accountId);
      requireNotClosed(book);
      const message = await build();
      const requestId = fieldHex(message.request.id);
      const text = await consentText(runtime, book, 'Approve', message);
      // Before anything leaves the device: after a refusal the others see no request.
      await askWallet(runtime, text);
      const { state, book: known } = await workspace.open(accountId);
      requireNotClosed(known);
      await post(runtime, known, teamInForce(state), message);
      const opened = await workspace.open(accountId);
      await signRequest({ runtime, opened }, { requestId, text });
      await workspace.open(accountId);
      return requestId;
    });
  }

  private answer(
    accountId: string,
    requestId: string,
    kind: 'decline' | 'cancel',
  ): Promise<void> {
    const work = async ({ book, state }: Opened) => {
      const request = findRequest(state, requestId);
      const { id } = request.message.request;
      forgetAgreed(book, id);
      requireNotSending(this.runtime, request);
      await carryRequest(this.runtime, book, state, request);
      await post(this.runtime, book, teamInForce(state), {
        kind,
        request: id,
        at: BigInt(this.runtime.now()),
      });
    };
    return kind === 'decline'
      ? this.change(accountId, work)
      : this.change(accountId, work, () =>
          askAbout(this.workspace, accountId, requestId, 'Cancel'),
        );
  }
}

export async function createSharedAccounts(
  config: SharedAccountsConfig,
): Promise<SharedAccountsService> {
  const runtime = await createRuntime(config);
  const file = await openStoreFile(runtime);
  return new SharedAccountsService(new Workspace(runtime, file, await file.load()));
}
