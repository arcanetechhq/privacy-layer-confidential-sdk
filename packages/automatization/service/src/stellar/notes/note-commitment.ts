import type { FieldPair } from '../shared/index.js';
import type { NoteWasm } from './note-wasm.js';

export function commitmentHex(
  wasm: NoteWasm,
  input: {
    readonly amount: string;
    readonly secret: string;
    readonly nullifier: string;
    readonly ownerX: string;
    readonly ownerY: string;
    readonly nkCommit: string;
    readonly asset: FieldPair;
    readonly applicationId: string;
    readonly accumulator: string;
  },
): string {
  return wasm.commitmentChainHexWithAccumulator(
    input.amount,
    input.secret,
    input.nullifier,
    input.ownerX,
    input.ownerY,
    '0',
    input.nkCommit,
    input.asset[0],
    input.asset[1],
    input.applicationId,
    input.accumulator,
  );
}
