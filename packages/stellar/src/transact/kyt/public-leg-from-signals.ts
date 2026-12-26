import { StrKey } from '@stellar/stellar-sdk';
import type { PublicLegContextInput } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { sliceSupportedPublicSignalFields } from '../relay/signals.js';
import { relayLayoutProfileForNonce } from '../relay/layout-profile.js';

const FIELD_HALF_OFFSET = 16;
const FIELD_HALF_BYTES = 16;
const FIELD_BYTES = 32;

function fieldDecimal(field: Buffer): string {
  return BigInt(`0x${field.toString('hex')}`).toString();
}

function fieldAt(fields: readonly Buffer[], index: number): Buffer {
  const field = fields.at(index);
  if (!field) {
    throw new Error(`Missing packed public signal at index ${String(index)}.`);
  }
  return field;
}

function withdrawAddressFromHiLo(hi: Buffer, lo: Buffer): string {
  const publicKey = Buffer.alloc(FIELD_BYTES);
  hi.copy(publicKey, 0, FIELD_HALF_OFFSET, FIELD_HALF_OFFSET + FIELD_HALF_BYTES);
  lo.copy(
    publicKey,
    FIELD_HALF_BYTES,
    FIELD_HALF_OFFSET,
    FIELD_HALF_OFFSET + FIELD_HALF_BYTES,
  );
  return StrKey.encodeEd25519PublicKey(publicKey);
}

export function publicLegContextFromSignals(input: {
  owner: string;
  publicSignals: string;
  zkConfigNonce: bigint;
}): PublicLegContextInput {
  const profile = relayLayoutProfileForNonce(input.zkConfigNonce);
  const fields = sliceSupportedPublicSignalFields(
    input.publicSignals,
    input.zkConfigNonce,
  );
  const { indices } = profile;
  return {
    owner: input.owner,
    withdrawAddress: withdrawAddressFromHiLo(
      fieldAt(fields, indices.withdrawAddressHi),
      fieldAt(fields, indices.withdrawAddressLo),
    ),
    publicDeposits: [fieldDecimal(fieldAt(fields, indices.publicDeposit))],
    publicWithdrawals: [fieldDecimal(fieldAt(fields, indices.publicWithdrawal))],
    publicDepositedAssets: [
      [
        fieldDecimal(fieldAt(fields, indices.publicDepositAssetHi)),
        fieldDecimal(fieldAt(fields, indices.publicDepositAssetLo)),
      ],
    ],
    publicWithdrawnAssets: [
      [
        fieldDecimal(fieldAt(fields, indices.publicWithdrawalAssetHi)),
        fieldDecimal(fieldAt(fields, indices.publicWithdrawalAssetLo)),
      ],
    ],
  };
}

export function outputCommitmentsFromSignals(input: {
  publicSignals: string;
  zkConfigNonce: bigint;
}): string[] {
  const fields = sliceSupportedPublicSignalFields(
    input.publicSignals,
    input.zkConfigNonce,
  );
  const nIns = input.zkConfigNonce === 6n || input.zkConfigNonce === 7n ? 6 : 2;
  const nOuts = nIns;
  return Array.from({ length: nOuts }, (_unused, index) =>
    fieldAt(fields, nIns + index).toString('hex'),
  );
}
