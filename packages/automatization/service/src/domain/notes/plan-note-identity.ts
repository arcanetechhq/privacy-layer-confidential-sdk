import {
  requireNoteRandom,
  type Plan,
} from '@arcanetech/privacy-sdk-automatization-plan';
import type { BoundNoteDeriver, NoteDeriver } from '../../ports/index.js';

export function draftPlanNotes<Bound extends BoundNoteDeriver>(
  deriver: NoteDeriver & { bind(noteRandom: string): Bound },
): { readonly noteRandom: string; readonly notes: Bound } {
  const noteRandom = deriver.freshNoteRandom();
  return { noteRandom, notes: openBound(deriver, noteRandom) };
}

export function openPlanNotes<Bound extends BoundNoteDeriver>(
  deriver: NoteDeriver & { bind(noteRandom: string): Bound },
  plan: Plan,
): Bound {
  return openBound(deriver, plan.noteRandom);
}

function openBound<Bound extends BoundNoteDeriver>(
  deriver: { bind(noteRandom: string): Bound },
  noteRandom: string,
): Bound {
  return deriver.bind(requireNoteRandom(noteRandom));
}
