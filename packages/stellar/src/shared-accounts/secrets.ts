import { Buffer } from 'buffer';
import { Keypair } from '@stellar/stellar-sdk';
import { core, fieldBytes, fieldHex, hexToField, type Pair } from './core.js';

const IV_BYTES = 12;
const COORDINATE_BYTES = 32;
const POINT_BYTES = 64;
const KEY_BYTES = 32;
const DOMAIN = 'arcane-shared-account-v1';

/** `secret` times a point, as hex coordinates. Rejects a point that is not on the curve. */
export type SharedKey = (secret: bigint, point: Pair) => Pair;

type Bytes = Uint8Array<ArrayBuffer>;

const bytesOf = (value: Uint8Array | string): Bytes =>
  Uint8Array.from(typeof value === 'string' ? Buffer.from(value) : value);

export async function sha256(value: Uint8Array | string): Promise<Buffer> {
  return Buffer.from(await crypto.subtle.digest('SHA-256', bytesOf(value)));
}

/** One secret gives independent keys for independent uses. */
export async function deriveKey(secret: Uint8Array, use: string): Promise<Buffer> {
  const source = await crypto.subtle.importKey('raw', bytesOf(secret), 'HKDF', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: bytesOf(DOMAIN),
      info: bytesOf(use),
    },
    source,
    KEY_BYTES * 8,
  );
  return Buffer.from(bits);
}

export type Cipher = {
  seal: (content: string | Uint8Array) => Promise<Buffer>;
  /** The text, or `undefined` when it was sealed with another key or changed on the way. */
  open: (sealed: Uint8Array) => Promise<string | undefined>;
  openBytes: (sealed: Uint8Array) => Promise<Buffer | undefined>;
};

export async function createCipher(key: Uint8Array): Promise<Cipher> {
  const imported = await crypto.subtle.importKey(
    'raw',
    bytesOf(key),
    'AES-GCM',
    false,
    ['encrypt', 'decrypt'],
  );
  const openBytes: Cipher['openBytes'] = async (sealed) => {
    try {
      const content = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: bytesOf(sealed.subarray(0, IV_BYTES)) },
        imported,
        bytesOf(sealed.subarray(IV_BYTES)),
      );
      return Buffer.from(content);
    } catch {
      return;
    }
  };
  return {
    openBytes,
    seal: async (content) => {
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const sealed = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        imported,
        bytesOf(content),
      );
      return Buffer.concat([iv, Buffer.from(sealed)]);
    },
    open: async (sealed) => {
      const content = await openBytes(sealed);
      return content?.toString('utf8');
    },
  };
}

const sealingKey = (shared: Pair, ephemeral: Buffer): Promise<Buffer> =>
  deriveKey(
    Buffer.concat([fieldBytes(shared[0]), fieldBytes(shared[1]), ephemeral]),
    'sealed',
  );

/** Text for the owner of one private address. Nobody else learns who that is. */
export async function sealFor(
  sharedKey: SharedKey,
  to: Pair,
  text: string,
): Promise<Buffer> {
  const secret = core.randomScalar();
  const [x, y] = core.publicKey(secret);
  const ephemeral = Buffer.concat([fieldBytes(x), fieldBytes(y)]);
  const cipher = await createCipher(await sealingKey(sharedKey(secret, to), ephemeral));
  return Buffer.concat([ephemeral, await cipher.seal(text)]);
}

export async function openSealed(
  sharedKey: SharedKey,
  secret: bigint,
  sealed: Uint8Array,
): Promise<string | undefined> {
  if (sealed.length <= POINT_BYTES + IV_BYTES) {
    return undefined;
  }
  const ephemeral = Buffer.from(sealed.subarray(0, POINT_BYTES));
  const coordinate = (from: number) =>
    hexToField(ephemeral.subarray(from, from + COORDINATE_BYTES).toString('hex'));
  let shared: Pair;
  try {
    shared = sharedKey(secret, [coordinate(0), coordinate(COORDINATE_BYTES)]);
  } catch {
    return undefined;
  }
  const cipher = await createCipher(await sealingKey(shared, ephemeral));
  return cipher.open(sealed.subarray(POINT_BYTES));
}

/** The place where one team exchanges messages. Everybody who has the seed can read and write there. */
export type Channel = Cipher & {
  id: string;
  sign: (statement: string) => string;
};

export const channelSeed = (epochSecret: bigint): Promise<Buffer> =>
  deriveKey(fieldBytes(epochSecret), 'channel');

export async function openChannel(seed: Uint8Array): Promise<Channel> {
  const keypair = Keypair.fromRawEd25519Seed(await deriveKey(seed, 'channel-address'));
  const cipher = await createCipher(await deriveKey(seed, 'channel-messages'));
  return {
    ...cipher,
    id: Buffer.from(keypair.rawPublicKey()).toString('hex'),
    sign: (statement) =>
      Buffer.from(keypair.sign(Buffer.from(statement))).toString('hex'),
  };
}

/** The Stellar account that holds the registry entry of a shared account. Every member can compute it. */
export async function registrationKeypair(account: {
  nk: bigint;
  id: bigint;
}): Promise<Keypair> {
  const seed = await deriveKey(
    Buffer.from(`${fieldHex(account.nk)}${fieldHex(account.id)}`, 'hex'),
    'registry-address',
  );
  return Keypair.fromRawEd25519Seed(seed);
}
