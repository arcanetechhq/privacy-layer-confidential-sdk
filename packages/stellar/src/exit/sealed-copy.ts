import { Buffer } from 'buffer';
import { ExitError } from './exit-error.js';

const FORMAT = 'arcane-shared-account-copy';
const PASSWORD_LENGTH = 12;
const ITERATIONS = 600_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

type SealedCopy = { format: typeof FORMAT; salt: string; iv: string; data: string };

const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64');
const fromBase64 = (text: string) => Uint8Array.from(Buffer.from(text, 'base64'));

async function keyOf(password: string, salt: Uint8Array<ArrayBuffer>) {
  const source = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password.normalize('NFKC')),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
    source,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** The copy holds the secrets of the account, so a file with it never exists without a password. */
export async function sealCopy(text: string, password: string): Promise<string> {
  if (password.length < PASSWORD_LENGTH) {
    throw new ExitError(
      'weak_password',
      `Use a password of at least ${PASSWORD_LENGTH} characters.`,
    );
  }
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await keyOf(password, salt),
    new TextEncoder().encode(text),
  );
  const sealed: SealedCopy = {
    format: FORMAT,
    salt: toBase64(salt),
    iv: toBase64(iv),
    data: toBase64(new Uint8Array(data)),
  };
  return JSON.stringify(sealed);
}

function readSealed(text: string): SealedCopy {
  try {
    const sealed = JSON.parse(text) as SealedCopy;
    if (sealed.format === FORMAT) {
      return sealed;
    }
  } catch {
    // The same answer for text that is not a copy at all.
  }
  throw new ExitError('bad_copy', 'This is not a copy of a shared account.');
}

export async function unsealCopy(text: string, password: string): Promise<string> {
  const { salt, iv, data } = readSealed(text);
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(iv) },
      await keyOf(password, fromBase64(salt)),
      fromBase64(data),
    );
    return new TextDecoder().decode(plain);
  } catch {
    throw new ExitError(
      'wrong_password',
      'The password is wrong, or the file is damaged.',
    );
  }
}
