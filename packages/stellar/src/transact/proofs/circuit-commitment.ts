import { Buffer } from 'buffer';
import type { CoinData } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { commitmentBufferToDecimal } from '../merkle/encoding.js';

const PUBLIC_HEX_HEADER_BYTES = 4;
const FIELD_BYTES = 32;

function circuitOutputCommitmentHex(
  publicHex: string,
  inputCount: number,
  outputIndex: number,
): string {
  const hex = publicHex.trim().replace(/^0x/i, '');
  const start =
    (PUBLIC_HEX_HEADER_BYTES + (inputCount + outputIndex) * FIELD_BYTES) * 2;
  const field = hex.slice(start, start + FIELD_BYTES * 2);
  if (field.length !== FIELD_BYTES * 2) {
    throw new Error('Public signals do not contain the output commitment.');
  }
  return field;
}

export function withCircuitCommitment<
  T extends { commitment_hex: string; coin: CoinData },
>(slot: T, publicHex: string, inputCount: number, outputIndex: number): T {
  const commitmentHex = circuitOutputCommitmentHex(publicHex, inputCount, outputIndex);
  return {
    ...slot,
    commitment_hex: commitmentHex,
    coin: {
      ...slot.coin,
      commitment: commitmentBufferToDecimal(Buffer.from(commitmentHex, 'hex')),
    },
  };
}
