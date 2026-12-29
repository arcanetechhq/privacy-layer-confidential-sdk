import { viewId, type Book, type Runtime } from './book.js';
import { carryRequests } from './carry.js';
import { readChannels, sendAgain, whenOpen } from './channels.js';
import type { PublishedNote } from './core.js';
import { SharedAccountError } from './errors.js';
import { finishCreation } from './creation.js';
import { readAll } from './exchange.js';
import { mergeBook, openInvitation } from './invitations.js';
import { findKeptNotes } from './kept-notes.js';
import { accountAddress, sendInvites } from './members.js';
import { unpack, type OpenedFile } from './unpacking.js';
import { syncPool } from './pool-sync.js';
import type { PoolSnapshot } from './ports.js';
import { readState, type AccountState, type RequestState } from './state.js';
import type { Store, StoreFile } from './store.js';
import { viewAccount, type SharedAccountView } from './views.js';

export type Opened = { book: Book; state: AccountState; snapshot: PoolSnapshot };

export function teamInForce({ now }: AccountState): NonNullable<AccountState['now']> {
  if (!now) {
    throw new SharedAccountError('not_in_team', 'You are not in the team in force.');
  }
  return now;
}

export function findRequest(state: AccountState, requestId: string): RequestState {
  const request = state.requests.get(BigInt(`0x${requestId}`));
  if (!request) {
    throw new SharedAccountError('unknown_request', 'There is no such request.');
  }
  return request;
}

/** The accounts of one person on this device, and how they are brought up to date. */
export class Workspace {
  /** Accounts whose last look at the pool was complete. */
  private readonly upToDate = new WeakSet<Book>();
  private queue: Promise<unknown> = Promise.resolve();
  /** False when the last look at the exchange failed: messages of others may be missing. */
  isExchangeReachable = true;

  constructor(
    readonly runtime: Runtime,
    private readonly file: StoreFile,
    readonly store: Store,
  ) {}

  /** One thing at a time, and the device remembers it afterwards also when it failed half-way. */
  inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(async () => {
      try {
        return await work();
      } finally {
        await this.save();
      }
    });
    this.queue = result.catch(() => {});
    return result;
  }

  save(): Promise<void> {
    return this.file.save(this.store);
  }

  book(accountId: string): Book {
    const book = this.store.books.find((known) => viewId(known) === accountId);
    if (!book) {
      throw new SharedAccountError('unknown_account', 'There is no such account.');
    }
    return book;
  }

  /** Tells the present team about own requests that are still open. */
  async carry(): Promise<void> {
    if (this.isExchangeReachable) {
      await carryRequests(this.runtime, this.store, (book) => this.upToDate.has(book));
    }
  }

  views(): Promise<SharedAccountView[]> {
    return Promise.all(this.store.books.map((book) => this.view(book)));
  }

  async view(book: Book): Promise<SharedAccountView> {
    return viewAccount(this.runtime, book, {
      state: readState(this.runtime, book),
      address: await accountAddress(book.account),
      isUpToDate: this.upToDate.has(book),
    });
  }

  async sync(): Promise<void> {
    const snapshot = await this.runtime.config.pool.read();
    this.isExchangeReachable = true;
    await this.ask(() => this.readInvitations(snapshot));
    for (const book of this.store.books) {
      await this.syncBook(
        book,
        snapshot,
        await findKeptNotes(this.runtime, book, snapshot),
      );
    }
  }

  /** The newest state of one account, before anything is signed or sent. */
  async open(accountId: string): Promise<Opened> {
    const book = this.book(accountId);
    const snapshot = await this.runtime.config.pool.read();
    this.isExchangeReachable = true;
    await this.syncBook(book, snapshot);
    if (!this.upToDate.has(book)) {
      throw new SharedAccountError(
        'account_is_behind',
        'The account did something this device has not seen yet. Try again when another member has been online.',
      );
    }
    return { book, state: readState(this.runtime, book), snapshot };
  }

  /** What the members have said by now. The pool is not read again. */
  async hear({ book }: Opened): Promise<AccountState> {
    // One failed read before says nothing about this one, and here an answer matters.
    this.isExchangeReachable = true;
    await this.ask(() => readChannels(this.runtime, book));
    return readState(this.runtime, book);
  }

  private async syncBook(
    book: Book,
    snapshot: PoolSnapshot,
    kept: readonly PublishedNote[] = [],
  ): Promise<void> {
    this.upToDate.delete(book);
    if (book.unfinished) {
      await finishCreation(this.runtime, book);
    }
    await this.ask(() => readChannels(this.runtime, book));
    await this.sendRest(book);
    const { complete } = await syncPool(this.runtime, book, snapshot, kept);
    if (complete) {
      this.upToDate.add(book);
    }
  }

  /** Takes a file another member made. The pool confirms what is in it, as with everything else. */
  async openFile(text: string): Promise<OpenedFile> {
    const snapshot = await this.runtime.config.pool.read();
    const { book, opened } = await unpack(
      this.runtime,
      this.store.books,
      text,
      snapshot,
    );
    this.isExchangeReachable = true;
    await this.syncBook(book, snapshot);
    return opened;
  }

  /** The pool and the files of the members do the same without the exchange, so its failure stops nothing. */
  private async ask(read: () => Promise<void>): Promise<void> {
    if (this.isExchangeReachable) {
      this.isExchangeReachable = (await whenOpen(read)) === 'taken';
    }
  }

  private async sendRest(book: Book): Promise<void> {
    if (this.isExchangeReachable) {
      await sendAgain(this.runtime, book);
      await sendInvites(this.runtime, book);
    }
  }

  private async readInvitations(snapshot: PoolSnapshot): Promise<void> {
    const { exchange } = this.runtime.config;
    await readAll(
      (after) => exchange.readInvitations(after),
      this.store.invitations,
      async ({ seq, body }) => {
        const found = await openInvitation(this.runtime, body, snapshot);
        if (found) {
          mergeBook(this.store.books, found, this.runtime.me);
        }
        this.store.invitations = seq;
      },
    );
  }
}
