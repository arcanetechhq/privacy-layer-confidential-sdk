import { createHash } from 'node:crypto';
import type { NotePlaintext } from '@arcanetech/privacy-sdk-automatization-plan';
import {
  decodeStealthAddress,
  recipientPublicKeysDecimalFromStealthAddress,
  stellarContractAddressToAssetFrDecimals,
} from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { BoundNoteDeriver, NoteDeriver } from '../../ports/index.js';
import {
  FR_ORDER,
  babyJubDecimal,
  decimalToHex,
  hexToDecimal,
  randomBabyJubScalar,
  randomField,
  stripHexPrefix,
  type FieldPair,
} from '../shared/index.js';
import {
  loadPoseidon,
  nullifierKeyCommitment,
  spentNullifierHash,
  type Poseidon,
} from './circuit-opening.js';
import { commitmentHex } from './note-commitment.js';
import { loadNoteWasm, type NoteWasm } from './note-wasm.js';
import { serviceOwnerScalar } from './service-scalar.js';

export interface StellarNoteDeriverConfig {
  readonly sdkWasm: ArrayBuffer | Uint8Array;
  readonly serviceSecretSeed: string;
  readonly noteSalt: string;
  readonly assetContract: string;
  readonly applicationId: string;
}

export interface NoteOpening {
  readonly commitment: string;
  readonly nullifierHash: string;
  readonly nullifier: string;
  readonly secret: string;
  readonly ephemeralScalar: string;
  readonly ownerScalar: string;
  readonly ownerPub: FieldPair;
  readonly ownerPubHex: { readonly x: string; readonly y: string };
  readonly nkCommit: string;
  readonly accumulator: string;
  spentNullifierHash(leafIndex: string): string;
}

export interface BoundStellarNotes extends BoundNoteDeriver {
  openPinned(plaintext: NotePlaintext): NoteOpening;
  openForRecipient(address: string, amount: bigint): NoteOpening;
}

export interface StellarNoteDeriver extends NoteDeriver {
  readonly asset: FieldPair;
  readonly applicationId: string;
  readonly serviceScalar: string;
  readonly servicePublicKey: FieldPair;
  bind(noteRandom: string): BoundStellarNotes;
  openUnspent(amount: bigint, ownerScalar: string): NoteOpening;
  freshEphemeral(): string;
  freshNullifier(): string;
}

interface OwnerKey {
  readonly scalar: string;
  readonly pub: FieldPair;
  readonly pubHex: { readonly x: string; readonly y: string };
}

interface Opener {
  readonly wasm: NoteWasm;
  readonly poseidon: Poseidon;
  readonly config: StellarNoteDeriverConfig;
  readonly asset: FieldPair;
}

function sha256Hex(material: string): string {
  return createHash('sha256').update(material).digest('hex');
}

function saltedMaterial(config: StellarNoteDeriverConfig, label: string): string {
  return `${config.serviceSecretSeed}\0${config.noteSalt}\0${label}`;
}

function scopedLabel(noteRandom: string, label: string): string {
  return `${noteRandom}:${label}`;
}

function ownerKey(wasm: NoteWasm, scalar: string): OwnerKey {
  const point = wasm.ecdhEphemeralPublicKeyFromScalarHex(decimalToHex(scalar));
  return {
    scalar,
    pub: [hexToDecimal(point.x), hexToDecimal(point.y)],
    pubHex: { x: stripHexPrefix(point.x), y: stripHexPrefix(point.y) },
  };
}

function openWithOwner(
  opener: Opener,
  owner: OwnerKey,
  input: { amount: bigint; label: string },
): NoteOpening {
  const { wasm, config, asset } = opener;
  const label = input.label;
  const ephemeralScalar = babyJubDecimal(
    sha256Hex(saltedMaterial(config, `ephemeral:${label}`)),
  );
  const nullifierDigest = sha256Hex(saltedMaterial(config, `nullifier:${label}`));
  const nullifier = (BigInt(`0x${nullifierDigest}`) % FR_ORDER).toString(10);
  const secret = wasm.poseidon1Decimal(ephemeralScalar);
  const accumulator = '0';
  const nkCommit =
    owner.scalar === '0' ? '0' : nullifierKeyCommitment(opener.poseidon, owner.scalar);
  const commitment = commitmentHex(wasm, {
    amount: input.amount.toString(),
    secret,
    nullifier,
    ownerX: owner.pub[0],
    ownerY: owner.pub[1],
    nkCommit,
    asset,
    applicationId: config.applicationId,
    accumulator,
  });
  return {
    commitment: hexToDecimal(commitment),
    nullifierHash: wasm.poseidon1Decimal(nullifier),
    nullifier,
    secret,
    ephemeralScalar,
    ownerScalar: owner.scalar,
    ownerPub: owner.pub,
    ownerPubHex: owner.pubHex,
    nkCommit,
    accumulator,
    spentNullifierHash(leafIndex) {
      return spentNullifierHash(opener.poseidon, {
        scalar: owner.scalar,
        ownerX: owner.pub[0],
        ownerY: owner.pub[1],
        leafIndex,
      });
    },
  };
}

function openRecipientNote(
  opener: Opener,
  address: string,
  amount: bigint,
  noteRandom: string,
): NoteOpening {
  const decoded = decodeStealthAddress(address);
  const pub = recipientPublicKeysDecimalFromStealthAddress(address);
  const { wasm, config, asset } = opener;
  const label = scopedLabel(noteRandom, `recipient:${address}:${amount.toString()}`);
  const ephemeralScalar = babyJubDecimal(
    sha256Hex(saltedMaterial(config, `ephemeral:${label}`)),
  );
  const nullifierDigest = sha256Hex(saltedMaterial(config, `nullifier:${label}`));
  const nullifier = (BigInt(`0x${nullifierDigest}`) % FR_ORDER).toString(10);
  const secret = wasm.poseidon1Decimal(ephemeralScalar);
  const owner = {
    scalar: '0',
    pub,
    pubHex: { x: decoded.x, y: decoded.y },
  };
  const commitment = commitmentHex(wasm, {
    amount: amount.toString(),
    secret,
    nullifier,
    ownerX: owner.pub[0],
    ownerY: owner.pub[1],
    nkCommit: '0',
    asset,
    applicationId: config.applicationId,
    accumulator: '0',
  });
  return {
    commitment: hexToDecimal(commitment),
    nullifierHash: '0',
    nullifier,
    secret,
    ephemeralScalar,
    ownerScalar: '0',
    ownerPub: pub,
    ownerPubHex: owner.pubHex,
    nkCommit: '0',
    accumulator: '0',
    spentNullifierHash: () => '0',
  };
}

function boundNotes(
  opener: Opener,
  service: OwnerKey,
  noteRandom: string,
): BoundStellarNotes {
  const openPinned = (plaintext: NotePlaintext): NoteOpening =>
    openWithOwner(opener, service, {
      amount: plaintext.amount,
      label: scopedLabel(
        noteRandom,
        `pinned:${plaintext.amount.toString()}:${plaintext.accumulator}`,
      ),
    });
  const openForRecipient = (address: string, amount: bigint): NoteOpening =>
    openRecipientNote(opener, address, amount, noteRandom);
  return {
    derive(plaintext, owner) {
      const opened =
        owner === undefined
          ? openPinned(plaintext)
          : openForRecipient(owner, plaintext.amount);
      return { commitment: opened.commitment, nullifierHash: opened.nullifierHash };
    },
    openPinned,
    openForRecipient,
  };
}

function stellarDeriver(opener: Opener, service: OwnerKey): StellarNoteDeriver {
  return {
    asset: opener.asset,
    applicationId: opener.config.applicationId,
    serviceScalar: service.scalar,
    servicePublicKey: service.pub,
    freshNoteRandom: randomField,
    bind(noteRandom) {
      return boundNotes(opener, service, noteRandom);
    },
    openUnspent(amount, ownerScalar) {
      return openWithOwner(opener, ownerKey(opener.wasm, ownerScalar), {
        amount,
        label: `unspent:${ownerScalar}:${amount.toString()}`,
      });
    },
    freshEphemeral: randomBabyJubScalar,
    freshNullifier: randomField,
  };
}

export async function createStellarNoteDeriver(
  config: StellarNoteDeriverConfig,
): Promise<StellarNoteDeriver> {
  if (config.noteSalt.trim().length === 0) {
    throw new Error('Note derivation needs a persisted salt');
  }
  const wasm = await loadNoteWasm(config.sdkWasm);
  const opener: Opener = {
    wasm,
    poseidon: await loadPoseidon(),
    config,
    asset: stellarContractAddressToAssetFrDecimals(config.assetContract),
  };
  const service = ownerKey(wasm, serviceOwnerScalar(config.serviceSecretSeed));
  return stellarDeriver(opener, service);
}
