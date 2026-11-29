import type { InterestDepositChainRecord } from './restore-interest-deposits.js';

export function interestDepositChainRecord(
  value: unknown,
): InterestDepositChainRecord | undefined {
  const record = unwrapRecord(value);
  if (!record) {
    return undefined;
  }
  return {
    principal: asBigint(record.principal),
    creditedPayout: asBigint(record.credited_payout ?? 0),
    lockedRateWad: asBigint(record.locked_rate),
    exitTime: asBigint(record.exit_time),
  };
}

function unwrapRecord(value: unknown): Record<string, unknown> | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  if (!isRecord(value)) {
    throw new Error('Interest Deposit could not be read back.');
  }
  if (value.tag === 'None') {
    return undefined;
  }
  if (value.tag === 'Some') {
    return someValue(value.values);
  }
  if ('principal' in value) {
    return value;
  }
  throw new Error('Interest Deposit could not be read back.');
}

function someValue(value: unknown): Record<string, unknown> {
  const first = Array.isArray(value) ? value.at(0) : undefined;
  if (!isRecord(first)) {
    throw new Error('Interest Deposit could not be read back.');
  }
  return first;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function asBigint(value: unknown): bigint {
  if (
    typeof value === 'bigint' ||
    typeof value === 'number' ||
    typeof value === 'string'
  ) {
    return BigInt(value);
  }
  throw new Error('Interest Deposit could not be read back.');
}
