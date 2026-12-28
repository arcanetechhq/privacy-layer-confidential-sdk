import { buildPoseidon } from 'circomlibjs';

const DOM_COMMITMENT_V6 = 1_346_582_070n;

let poseidonPromise: Promise<Awaited<ReturnType<typeof buildPoseidon>>> | undefined;

async function hash(inputs: bigint[]): Promise<bigint> {
  poseidonPromise ??= buildPoseidon();
  const poseidon = await poseidonPromise;
  return BigInt(poseidon.F.toString(poseidon(inputs.map((v) => poseidon.F.e(v)))));
}

/**
 * The first link of a note commitment. It hashes the precommitment and never the
 * secret itself, the same as `circuits/commitment.circom`.
 */
export async function commitmentLink0(note: {
  value: string;
  secret: string;
  ownerPub: readonly [string, string];
  escrowNonce?: string;
}): Promise<bigint> {
  const isEscrow = note.escrowNonce !== undefined && note.escrowNonce !== '0';
  const mode = isEscrow ? 1n : 0n;
  const owner = await hash(note.ownerPub.map(BigInt));
  const precommitment = await hash([BigInt(note.secret), mode, owner]);
  return hash([DOM_COMMITMENT_V6 * 2n + mode, BigInt(note.value), precommitment]);
}
