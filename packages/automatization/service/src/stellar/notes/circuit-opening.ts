import { buildPoseidon } from 'circomlibjs';

const DOM_NULLIFIER_KEY = 1_347_308_337n;
const DOM_NULLIFIER_KEY_COMMITMENT = 1_347_308_355n;
const DOM_NULLIFIER_V4 = 1_346_917_940n;
const NULLIFIER_INDEX_SHIFT = 2_147_483_648n;

export interface Poseidon {
  (inputs: readonly bigint[]): unknown;
  F: { toString(value: unknown): string };
}

export function loadPoseidon(): Promise<Poseidon> {
  return buildPoseidon();
}

function hash(poseidon: Poseidon, inputs: readonly bigint[]): string {
  return poseidon.F.toString(poseidon(inputs));
}

export function nullifierKeyCommitment(poseidon: Poseidon, scalar: string): string {
  const key = hash(poseidon, [DOM_NULLIFIER_KEY, BigInt(scalar)]);
  return hash(poseidon, [DOM_NULLIFIER_KEY_COMMITMENT, BigInt(key)]);
}

export function spentNullifierHash(
  poseidon: Poseidon,
  input: {
    readonly scalar: string;
    readonly ownerX: string;
    readonly ownerY: string;
    readonly leafIndex: string;
  },
): string {
  const key = hash(poseidon, [DOM_NULLIFIER_KEY, BigInt(input.scalar)]);
  const owner = hash(poseidon, [BigInt(input.ownerX), BigInt(input.ownerY)]);
  const domain = DOM_NULLIFIER_V4 * NULLIFIER_INDEX_SHIFT + BigInt(input.leafIndex);
  return hash(poseidon, [domain, BigInt(key), BigInt(owner)]);
}
