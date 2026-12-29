import { Buffer } from 'buffer';
import { StrKey } from '@stellar/stellar-sdk';
import { sharedAccount } from '@arcanetech/stellar-privacy-pool-zk-sdk';

export const core = sharedAccount;

export type Pair = sharedAccount.Pair;
export type SharedAccount = sharedAccount.SharedAccount;
export type SharedRequest = sharedAccount.SharedRequest;
export type PlacedNote = sharedAccount.PlacedNote;
export type PublishedNote = sharedAccount.PublishedNote;
export type PublishedOperation = sharedAccount.PublishedOperation;
export type RegistryEntry = sharedAccount.RegistryEntry;
export type OpenTeam = sharedAccount.OpenTeam;
export type TeamRecord = sharedAccount.TeamRecord;
export type FormerTeam = sharedAccount.FormerTeam;
export type PublicTeam = FormerTeam['team'];
export type Signature = sharedAccount.Signature;

const FIELD_HEX_LENGTH = 64;
const FIELD_BYTES = 32;

export const fieldHex = (value: bigint): string =>
  value.toString(16).padStart(FIELD_HEX_LENGTH, '0');

export const fieldBytes = (value: bigint): Buffer =>
  Buffer.from(fieldHex(value), 'hex');

export const hexToField = (hex: string): bigint =>
  BigInt(`0x${hex.replace(/^0x/u, '') || '0'}`);

export const samePoint = (a: Pair, b: Pair): boolean => a[0] === b[0] && a[1] === b[1];

/** Raw 32 bytes behind a Stellar account or contract address. */
export function addressBytes(address: string): Buffer {
  const trimmed = address.trim();
  if (StrKey.isValidEd25519PublicKey(trimmed)) {
    return Buffer.from(StrKey.decodeEd25519PublicKey(trimmed));
  }
  if (StrKey.isValidContract(trimmed)) {
    return Buffer.from(StrKey.decodeContract(trimmed));
  }
  throw new Error('This is not a Stellar account or contract address.');
}

export const addressPair = (address: string): Pair =>
  core.halves(addressBytes(address));

function pairBytes([hi, lo]: Pair): Buffer {
  return Buffer.concat([
    fieldBytes(hi).subarray(FIELD_BYTES / 2),
    fieldBytes(lo).subarray(FIELD_BYTES / 2),
  ]);
}

export const contractFromPair = (asset: Pair): string =>
  StrKey.encodeContract(pairBytes(asset));

export const accountFromPair = (address: Pair): string =>
  StrKey.encodeEd25519PublicKey(pairBytes(address));
