import { Buffer } from 'buffer';
import { buildPoseidon } from 'circomlibjs';
import {
  encryptNoteAuditSlot,
  randomFrDecimal253,
  secretFromDepositEphemeralScalarDecimal,
  type DepositSlot,
  type EcdhSharedKeyFn,
} from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { frDecimalToPaddedBytes32 } from '../encoding/fr-decimal-to-bytes.js';

const DOM_COMMITMENT_V4 = 1_346_582_068n;
const CHUNK_LIMBS = 12;
const UTF8_CHUNK_BYTES = 31;
const EVIDENCE_SLOT = 64;
const EVIDENCE_VERSION = 2;

type RealNote = Exclude<DepositSlot, 'dummy'>;

type DepositSpendBindingInput = {
  auditPublicKey?: readonly [string, string];
  network: string;
  poolAddress: string;
  zkConfigNonce: bigint;
  outputCount: number;
  stateRootDecimal: string;
  slots: readonly DepositSlot[];
  ephemeralScalarDecimal: string;
  ephemeralPublicKeyHex: readonly [string, string];
  ecdhShared: EcdhSharedKeyFn;
};

export type OutputEvidenceNote = {
  index: number;
  link0: bigint;
  ownerMode: bigint;
  secret: bigint;
};

let poseidonPromise: Promise<Awaited<ReturnType<typeof buildPoseidon>>> | undefined;

function poseidon(): Promise<Awaited<ReturnType<typeof buildPoseidon>>> {
  poseidonPromise ??= buildPoseidon();
  return poseidonPromise;
}

function packUtf8(text: string): bigint[] {
  const bytes = Buffer.from(text, 'utf8');
  const limbs = [BigInt(bytes.length)];
  for (let offset = 0; offset < bytes.length; offset += UTF8_CHUNK_BYTES) {
    const chunk = bytes.subarray(offset, offset + UTF8_CHUNK_BYTES);
    limbs.push(BigInt(`0x${chunk.toString('hex')}`));
  }
  return limbs;
}

export function ownerModeFromEscrowNonce(escrowNonce: string | undefined): bigint {
  return escrowNonce === undefined || escrowNonce === '0' ? 0n : 1n;
}

async function noteSecret(slot: RealNote): Promise<bigint> {
  return BigInt(await secretFromDepositEphemeralScalarDecimal(slot.ephemeralKeyScalar));
}

async function link0(slot: RealNote, secret: bigint): Promise<bigint> {
  const hasher = await poseidon();
  const hash = hasher([
    hasher.F.e(DOM_COMMITMENT_V4),
    hasher.F.e(BigInt(slot.value)),
    hasher.F.e(secret),
  ]);
  return BigInt(hasher.F.toString(hash));
}

export async function outputEvidenceNotes(
  slots: readonly DepositSlot[],
): Promise<OutputEvidenceNote[]> {
  const notes: OutputEvidenceNote[] = [];
  for (const [index, slot] of slots.entries()) {
    if (slot === 'dummy') {
      throw new Error('Spend evidence requires resolved output openings.');
    }
    const secret = await noteSecret(slot);
    notes.push({
      index,
      link0: await link0(slot, secret),
      ownerMode: ownerModeFromEscrowNonce(slot.escrowNonce),
      secret,
    });
  }
  return notes;
}

export function evidenceHeaderLimbs(input: {
  zkConfigNonce: bigint;
  outputCount: number;
  stateRootDecimal: string;
  network: string;
  poolAddress: string;
  notes: ReadonlyArray<OutputEvidenceNote>;
}): bigint[] {
  return [
    BigInt(EVIDENCE_VERSION),
    input.zkConfigNonce,
    BigInt(input.outputCount),
    BigInt(input.stateRootDecimal),
    ...packUtf8(input.network),
    ...packUtf8(input.poolAddress),
    BigInt(input.notes.length),
    ...input.notes.flatMap((note) => [
      BigInt(note.index),
      note.link0,
      note.ownerMode,
      note.secret,
    ]),
  ];
}

async function evidenceLimbs(
  input: DepositSpendBindingInput,
): Promise<bigint[] | undefined> {
  const notes = await outputEvidenceNotes(input.slots);
  return evidenceHeaderLimbs({ ...input, notes });
}

function fieldBytes(decimal: string): Buffer {
  return frDecimalToPaddedBytes32(decimal);
}

function padChunk(plaintext: bigint[]): bigint[] {
  if (plaintext.length > CHUNK_LIMBS) {
    throw new Error('Spend evidence chunk exceeds the audit slot length.');
  }
  return [
    ...plaintext,
    ...Array.from({ length: CHUNK_LIMBS - plaintext.length }, () => 0n),
  ];
}

async function encryptChunk(
  input: DepositSpendBindingInput,
  plaintext: bigint[],
  index: number,
): Promise<Buffer> {
  const auditPublicKey = input.auditPublicKey;
  if (auditPublicKey === undefined) throw new Error('audit public key is required');
  const encrypted = await encryptNoteAuditSlot({
    auditPublicKey,
    auditEphemeralScalar: input.ephemeralScalarDecimal,
    plaintext: padChunk(plaintext).map((limb) => limb.toString()),
    slotIndex: EVIDENCE_SLOT + index,
    ecdhShared: input.ecdhShared,
  });
  const limbCount = Buffer.alloc(2);
  limbCount.writeUInt16BE(encrypted.ciphertext.length);
  return Buffer.concat([
    fieldBytes(encrypted.tag),
    limbCount,
    ...encrypted.ciphertext.map((limb) => fieldBytes(limb)),
  ]);
}

export async function sealLimbs(
  input: DepositSpendBindingInput,
  limbs: bigint[],
): Promise<string> {
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < limbs.length; offset += CHUNK_LIMBS) {
    chunks.push(
      await encryptChunk(
        input,
        limbs.slice(offset, offset + CHUNK_LIMBS),
        chunks.length,
      ),
    );
  }
  const chunkCount = Buffer.alloc(2);
  chunkCount.writeUInt16BE(chunks.length);
  return Buffer.concat([
    Buffer.from([EVIDENCE_VERSION]),
    fieldBytes(BigInt(`0x${input.ephemeralPublicKeyHex[0]}`).toString()),
    fieldBytes(BigInt(`0x${input.ephemeralPublicKeyHex[1]}`).toString()),
    chunkCount,
    ...chunks,
  ]).toString('hex');
}

function evidenceEphemeral(input: Parameters<typeof evidenceForPreparedDeposit>[0]): {
  scalarDecimal: string;
  publicKeyHex: readonly [string, string];
  ecdhShared: EcdhSharedKeyFn;
} {
  if (input.fixedEphemeral !== undefined) return input.fixedEphemeral;
  const scalarDecimal = randomFrDecimal253();
  const point = input.sdk.ecdhEphemeralPublicKeyFromScalarHex(
    frDecimalToPaddedBytes32(scalarDecimal).toString('hex'),
  );
  return {
    scalarDecimal,
    publicKeyHex: [point.x, point.y],
    ecdhShared: (scalarHex, recipientX, recipientY) =>
      input.sdk.ecdhSharedKey(scalarHex, recipientX, recipientY),
  };
}

export async function evidenceForPreparedDeposit(input: {
  sdk: {
    getLayout: () => { nOuts: number };
    ecdhEphemeralPublicKeyFromScalarHex: (scalarHex: string) => {
      x: string;
      y: string;
    };
    ecdhSharedKey: EcdhSharedKeyFn;
  };
  auditPublicKey?: readonly [string, string];
  network?: string;
  poolAddress?: string;
  zkConfigNonce: bigint;
  stateRootDecimal: string;
  slots: readonly DepositSlot[];
  outputCount?: number;
  fixedEphemeral?: {
    scalarDecimal: string;
    publicKeyHex: readonly [string, string];
    ecdhShared: EcdhSharedKeyFn;
  };
}): Promise<{ spendBindingEvidenceHex: string } | Record<string, never>> {
  if (
    input.auditPublicKey === undefined ||
    input.network === undefined ||
    input.poolAddress === undefined
  ) {
    return {};
  }
  const ephemeral = evidenceEphemeral(input);
  const spendBindingEvidenceHex = await depositSpendBindingHex({
    auditPublicKey: input.auditPublicKey,
    network: input.network,
    poolAddress: input.poolAddress,
    zkConfigNonce: input.zkConfigNonce,
    outputCount: input.outputCount ?? input.sdk.getLayout().nOuts,
    stateRootDecimal: input.stateRootDecimal,
    slots: input.slots,
    ephemeralScalarDecimal: ephemeral.scalarDecimal,
    ephemeralPublicKeyHex: ephemeral.publicKeyHex,
    ecdhShared: ephemeral.ecdhShared,
  });
  return spendBindingEvidenceHex === undefined ? {} : { spendBindingEvidenceHex };
}

async function depositSpendBindingHex(
  input: DepositSpendBindingInput,
): Promise<string | undefined> {
  if (
    input.auditPublicKey === undefined ||
    input.network.trim() === '' ||
    input.poolAddress.trim() === ''
  ) {
    return undefined;
  }
  const limbs = await evidenceLimbs(input);
  if (limbs === undefined || limbs.length === 0) return undefined;
  return sealLimbs(input, limbs);
}
