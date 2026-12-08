import type { BoundNoteDeriver, NoteOwnership } from '../ports/index.js';

export function createDerivedNoteOwnership(serviceScalar: string): NoteOwnership {
  return {
    isOwnedByServiceScalar(note, scalar, notes: BoundNoteDeriver) {
      if (scalar !== serviceScalar) {
        return Promise.resolve(false);
      }
      const derived = notes.derive(note.plaintext);
      return Promise.resolve(
        derived.commitment === note.commitment &&
          derived.nullifierHash === note.nullifierHash,
      );
    },
  };
}
