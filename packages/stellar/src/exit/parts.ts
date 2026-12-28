import {
  contractFromPair,
  core,
  fieldHex,
  type PlacedNote,
  type SharedAccount,
  type TeamRecord,
} from '../shared-accounts/core.js';
import type { ExitOpening, ExitPart } from './copy.js';

export const partsOf = (known: {
  account: SharedAccount;
  record: TeamRecord | null;
  money: readonly PlacedNote[];
}): ExitPart[] =>
  known.money.map((note) => ({
    asset: contractFromPair(note.asset),
    amount: note.value.toString(),
    nullifier: fieldHex(core.noteNullifier(known.account, note)),
    // Plain values only, as they are after a file was written and read.
    opening: core.exitOpening(known.account, known.record, note) as ExitOpening,
  }));
