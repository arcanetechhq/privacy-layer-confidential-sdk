import { Buffer } from 'buffer';
import { readBook, type Book, type Runtime } from './book.js';
import { recallAnswers, withAnswers } from './checked-signatures.js';
import { core, fieldBytes } from './core.js';
import { createCipher, deriveKey, sha256, type Cipher } from './secrets.js';

export type Store = {
  books: Book[];
  /** The last invitation that was looked at. */
  invitations: number;
};

export type StoreFile = {
  load: () => Promise<Store>;
  save: (store: Store) => Promise<void>;
};

const emptyStore = (): Store => ({ books: [], invitations: 0 });

async function readStore(cipher: Cipher, sealed: string): Promise<Store> {
  const text = await cipher.open(Buffer.from(sealed, 'base64'));
  if (text === undefined) {
    throw new Error(
      'The stored shared accounts belong to another wallet or are damaged.',
    );
  }
  const { books, invitations } = core.fromMessage<{
    books: string[];
    invitations: number;
  }>(text);
  const opened = books.map((book) => readBook(book));
  for (const book of opened) {
    recallAnswers(book);
  }
  return { books: opened, invitations };
}

/** One encrypted text for each wallet and pool. Its name does not show whose it is. */
export async function openStoreFile(runtime: Runtime): Promise<StoreFile> {
  const { storage, pool } = runtime.config;
  const secret = fieldBytes(runtime.secret);
  const cipher = await createCipher(await deriveKey(secret, 'storage'));
  const label = await deriveKey(secret, 'storage-name');
  const name = await sha256(Buffer.concat([label, Buffer.from(pool.address)]));
  const key = `shared-accounts-${name.toString('hex')}`;
  return {
    load: async () => {
      const sealed = await storage.read(key);
      return sealed === undefined ? emptyStore() : readStore(cipher, sealed);
    },
    save: async ({ books, invitations }) => {
      const text = core.toMessage({
        books: books.map((book) => core.toMessage(withAnswers(book))),
        invitations,
      });
      const sealed = await cipher.seal(text);
      await storage.write(key, sealed.toString('base64'));
    },
  };
}
