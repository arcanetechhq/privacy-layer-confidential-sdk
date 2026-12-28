import { encodePrivateAddressFromHexCoordinates } from '../transact/private-address/codec.js';
import type { Book, Runtime } from './book.js';
import { core, fieldHex, hexToField, type PublishedNote } from './core.js';
import type { KeptNote, PoolSnapshot } from './ports.js';

const FIELD_HEX_LENGTH = 64;

function readKept(
  { account }: Book,
  kept: KeptNote,
  places: ReadonlyMap<bigint, number>,
): PublishedNote | undefined {
  const leaf = hexToField(kept.commitment ?? '');
  const index = places.get(leaf);
  if (index === undefined) {
    return undefined;
  }
  const hex = kept.encryptedData.trim().replace(/^0x/iu, '');
  const note = {
    leaf,
    index,
    ephemeralKey: [hexToField(kept.ephemeralX), hexToField(kept.ephemeralY)] as const,
    ciphertext: Array.from({ length: hex.length / FIELD_HEX_LENGTH }, (_, place) =>
      hexToField(hex.slice(place * FIELD_HEX_LENGTH, (place + 1) * FIELD_HEX_LENGTH)),
    ),
  };
  const tag = core.noteTag(account, note);
  return tag === undefined ? undefined : { ...note, tag };
}

/** One damaged entry must not hide the others. */
function readSafely(...input: Parameters<typeof readKept>): [PublishedNote] | [] {
  try {
    const note = readKept(...input);
    return note ? [note] : [];
  } catch {
    return [];
  }
}

/** Payments the network has forgotten. The pool confirms each of them, so the service cannot invent money. */
export async function findKeptNotes(
  { config }: Runtime,
  book: Book,
  snapshot: PoolSnapshot,
): Promise<PublishedNote[]> {
  const { findNotes, assets } = config;
  if (!findNotes) {
    return [];
  }
  const [x, y] = book.account.address.pub;
  const privateAddress = encodePrivateAddressFromHexCoordinates(
    fieldHex(x),
    fieldHex(y),
  );
  const places = new Map(snapshot.leaves.map((leaf, place) => [leaf, place]));
  const answers = await Promise.allSettled(
    assets.map(async (asset) => {
      const notes = await findNotes({ privateAddress, asset });
      return notes.flatMap((kept) => readSafely(book, kept, places));
    }),
  );
  // Without the service the account works as before.
  return answers.flatMap((answer) =>
    answer.status === 'fulfilled' ? answer.value : [],
  );
}
