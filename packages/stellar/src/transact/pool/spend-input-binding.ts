import { buildPoseidon } from 'circomlibjs';
import {
  randomFrDecimal253,
  type DepositSlot,
  type EcdhSharedKeyFn,
} from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { frDecimalToPaddedBytes32 } from '../encoding/fr-decimal-to-bytes.js';
import {
  evidenceHeaderLimbs,
  outputEvidenceNotes,
  sealLimbs,
} from './deposit-spend-binding.js';

const DOM_COMMITMENT_V5 = 1_346_582_069n;
const PATH_DEPTH = 31;

type SpendInputOpening = {
  index: number;
  link0: bigint;
  nkCommit: bigint;
  nullifier: bigint;
  siblings: readonly bigint[];
};

export type SpendWithdrawNote = {
  value: string;
  secret: string;
  nullifier: string;
  privKeyScalar: string;
  escrowNonce: string;
  stateSiblings: readonly string[];
};

type EvidenceSdk = {
  getLayout: () => { nOuts: number };
  nullifierKeyCommitmentFromSpendScalarDecimal: (scalar: string) => string;
  ecdhEphemeralPublicKeyFromScalarHex: (scalarHex: string) => { x: string; y: string };
  ecdhSharedKey: EcdhSharedKeyFn;
};

type FixedEphemeral = {
  scalarDecimal: string;
  publicKeyHex: readonly [string, string];
  ecdhShared: EcdhSharedKeyFn;
};

export type SpendEvidenceInput = {
  sdk: EvidenceSdk;
  auditPublicKey?: readonly [string, string];
  network?: string;
  poolAddress?: string;
  zkConfigNonce: bigint;
  stateRootDecimal: string;
  slots: readonly DepositSlot[];
  outputCount?: number;
  fixedEphemeral?: FixedEphemeral;
};

let poseidonPromise: Promise<Awaited<ReturnType<typeof buildPoseidon>>> | undefined;

function poseidon(): Promise<Awaited<ReturnType<typeof buildPoseidon>>> {
  poseidonPromise ??= buildPoseidon();
  return poseidonPromise;
}

function evidenceReady(input: SpendEvidenceInput): input is SpendEvidenceInput & {
  auditPublicKey: readonly [string, string];
  network: string;
  poolAddress: string;
} {
  return (
    input.auditPublicKey !== undefined &&
    input.network !== undefined &&
    input.network.trim() !== '' &&
    input.poolAddress !== undefined &&
    input.poolAddress.trim() !== ''
  );
}

async function link0FromSpend(note: SpendWithdrawNote): Promise<bigint> {
  const mode = note.escrowNonce === '0' ? 0n : 1n;
  const hasher = await poseidon();
  return BigInt(
    hasher.F.toString(
      hasher([
        hasher.F.e(DOM_COMMITMENT_V5 * 2n + mode),
        hasher.F.e(BigInt(note.value)),
        hasher.F.e(BigInt(note.secret)),
      ]),
    ),
  );
}

function inputTrailer(inputs: readonly SpendInputOpening[]): bigint[] | undefined {
  const limbs = [BigInt(inputs.length)];
  for (const note of inputs) {
    if (note.siblings.length !== PATH_DEPTH) return undefined;
    limbs.push(
      BigInt(note.index),
      note.link0,
      note.nkCommit,
      note.nullifier,
      BigInt(PATH_DEPTH),
      ...note.siblings,
    );
  }
  return limbs;
}

function evidenceEphemeral(input: SpendEvidenceInput): FixedEphemeral {
  if (input.fixedEphemeral !== undefined) return input.fixedEphemeral;
  const scalarDecimal = randomFrDecimal253();
  const point = input.sdk.ecdhEphemeralPublicKeyFromScalarHex(
    frDecimalToPaddedBytes32(scalarDecimal).toString('hex'),
  );
  return {
    scalarDecimal,
    publicKeyHex: [point.x, point.y],
    ecdhShared: input.sdk.ecdhSharedKey,
  };
}

async function evidenceForPreparedSpend(
  input: SpendEvidenceInput & { inputs: readonly SpendInputOpening[] },
): Promise<{ spendBindingEvidenceHex: string } | Record<string, never>> {
  if (!evidenceReady(input)) return {};
  const notes = await outputEvidenceNotes(input.slots);
  const trailer = inputTrailer(input.inputs);
  if (notes === undefined || trailer === undefined) return {};
  const ephemeral = evidenceEphemeral(input);
  const outputCount = input.outputCount ?? input.sdk.getLayout().nOuts;
  return {
    spendBindingEvidenceHex: await sealLimbs(
      {
        auditPublicKey: input.auditPublicKey,
        network: input.network,
        poolAddress: input.poolAddress,
        zkConfigNonce: input.zkConfigNonce,
        outputCount,
        stateRootDecimal: input.stateRootDecimal,
        slots: input.slots,
        ephemeralScalarDecimal: ephemeral.scalarDecimal,
        ephemeralPublicKeyHex: ephemeral.publicKeyHex,
        ecdhShared: ephemeral.ecdhShared,
      },
      [
        ...evidenceHeaderLimbs({
          zkConfigNonce: input.zkConfigNonce,
          outputCount,
          stateRootDecimal: input.stateRootDecimal,
          network: input.network,
          poolAddress: input.poolAddress,
          notes,
        }),
        ...trailer,
      ],
    ),
  };
}

async function openingsFromWithdraws(
  sdk: EvidenceSdk,
  withdraws: ReadonlyArray<SpendWithdrawNote | 'dummy'>,
): Promise<SpendInputOpening[] | undefined> {
  const inputs: SpendInputOpening[] = [];
  for (const [index, note] of withdraws.entries()) {
    if (note === 'dummy' || note.value === '0') continue;
    if (note.stateSiblings.length !== PATH_DEPTH) return undefined;
    inputs.push({
      index,
      link0: await link0FromSpend(note),
      nkCommit: BigInt(
        sdk.nullifierKeyCommitmentFromSpendScalarDecimal(note.privKeyScalar),
      ),
      nullifier: BigInt(note.nullifier),
      siblings: note.stateSiblings.map(BigInt),
    });
  }
  return inputs;
}

export async function spendEvidenceForWithdraw(
  input: SpendEvidenceInput & {
    withdraws: ReadonlyArray<SpendWithdrawNote | 'dummy'>;
  },
): Promise<{ spendBindingEvidenceHex: string } | Record<string, never>> {
  const inputs = await openingsFromWithdraws(input.sdk, input.withdraws);
  if (inputs === undefined) return {};
  return evidenceForPreparedSpend({ ...input, inputs });
}
