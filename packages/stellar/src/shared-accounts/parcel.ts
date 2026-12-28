import { Buffer } from 'buffer';
import { core } from './core.js';
import { SharedAccountError } from './errors.js';
import type { Signed } from './messages.js';
import type { Channel } from './secrets.js';

const MAGIC = 'ASA1';
const LENGTH_BYTES = 4;
const HEADER_BYTES = LENGTH_BYTES + 1;
/** Larger texts are refused before anything is computed. */
const MOST_CHARACTERS = 4_000_000;
const MOST_UNPACKED_BYTES = 1_000_000;
const MOST_PARTS = 40;
/** One for each team a request was sent to. */
const MOST_MESSAGE_PARTS = 8;
const MOST_MESSAGES = 100;
const TEXT = /^[\w-]+$/u;

type PartKind = 'invitation' | 'messages';
type Part = { kind: PartKind; body: Uint8Array };
const KINDS: readonly PartKind[] = ['invitation', 'messages'];

const refuse = (): never => {
  throw new SharedAccountError('bad_file', 'This is not a file of a shared account.');
};

/** Parts one after another. Everything in them is sealed, and nothing outside tells whose they are. */
export function writeParcel(parts: readonly Part[]): string {
  const chunks = parts.flatMap(({ kind, body }) => {
    const header = Buffer.alloc(HEADER_BYTES);
    header.writeUInt8(KINDS.indexOf(kind), 0);
    header.writeUInt32BE(body.length, 1);
    return [header, Buffer.from(body)];
  });
  return Buffer.concat([Buffer.from(MAGIC), ...chunks])
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

export function readParcel(given: string): Part[] {
  const text = given.trim();
  if (text.length > MOST_CHARACTERS || !TEXT.test(text)) {
    return refuse();
  }
  const bytes = Buffer.from(text.replaceAll('-', '+').replaceAll('_', '/'), 'base64');
  if (bytes.subarray(0, MAGIC.length).toString() !== MAGIC) {
    return refuse();
  }
  const parts: Part[] = [];
  let at = MAGIC.length;
  while (at < bytes.length) {
    if (at + HEADER_BYTES > bytes.length || parts.length === MOST_PARTS) {
      return refuse();
    }
    const kind = KINDS[bytes.readUInt8(at)] ?? refuse();
    const end = at + HEADER_BYTES + bytes.readUInt32BE(at + 1);
    if (end > bytes.length) {
      return refuse();
    }
    parts.push({ kind, body: bytes.subarray(at + HEADER_BYTES, end) });
    at = end;
  }
  if (parts.filter(({ kind }) => kind === 'messages').length > MOST_MESSAGE_PARTS) {
    return refuse();
  }
  return parts;
}

const sizeOf = (messages: readonly Signed[]): number =>
  Buffer.byteLength(core.toMessage(messages));

async function through(
  bytes: Uint8Array,
  step: CompressionStream | DecompressionStream,
  most: number,
): Promise<Buffer> {
  const source = new Blob([Uint8Array.from(bytes)]).stream();
  const reader = source.pipeThrough(step).getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      return Buffer.concat(chunks);
    }
    length += value.length;
    if (length > most) {
      await reader.cancel();
      return refuse();
    }
    chunks.push(value);
  }
}

/** What fits into one part: all that is needed, then as much of the rest as there is room for, in the same order. */
export function fitting(needed: readonly Signed[], rest: readonly Signed[]): Signed[] {
  const chosen = new Set(needed);
  let room = MOST_UNPACKED_BYTES - sizeOf(needed);
  for (const signed of rest) {
    room -= sizeOf([signed]);
    if (room < 0 || chosen.size === MOST_MESSAGES) {
      break;
    }
    chosen.add(signed);
  }
  return [...chosen];
}

/** Packed first: a link has to be short, and sealed bytes cannot be packed. */
export async function sealAll(
  channel: Channel,
  messages: readonly Signed[],
): Promise<Buffer> {
  const plain = Buffer.from(core.toMessage(messages));
  const step = new CompressionStream('gzip');
  return channel.seal(await through(plain, step, MOST_UNPACKED_BYTES));
}

/** `undefined` when the messages are for another team. */
export async function openAll(
  channel: Channel,
  body: Uint8Array,
): Promise<Signed[] | undefined> {
  const packed = await channel.openBytes(body);
  if (!packed) {
    return undefined;
  }
  try {
    const step = new DecompressionStream('gzip');
    const plain = await through(packed, step, MOST_UNPACKED_BYTES);
    const messages = core.fromMessage<unknown>(plain.toString('utf8'));
    return Array.isArray(messages) && messages.length <= MOST_MESSAGES
      ? (messages as Signed[])
      : refuse();
  } catch {
    return refuse();
  }
}
