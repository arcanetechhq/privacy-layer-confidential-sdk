const WAD = 10n ** 18n;
const WAD_DIGITS = 18;

export function interestDepositRow(input: {
  principal: bigint;
  lockedRateWad: bigint;
  exitTime: bigint;
  creditedPayout?: bigint;
}): {
  principal: string;
  lockedRate: string;
  exitTime: string;
  amount: string;
  creditedPayout?: string;
} {
  const amount = input.creditedPayout ?? input.principal;
  return {
    principal: input.principal.toString(),
    lockedRate: lockedRateFraction(input.lockedRateWad),
    exitTime: input.exitTime.toString(),
    amount: amount.toString(),
    ...(input.creditedPayout === undefined
      ? {}
      : { creditedPayout: input.creditedPayout.toString() }),
  };
}

function lockedRateFraction(wad: bigint): string {
  const whole = wad / WAD;
  const remainder = wad % WAD;
  if (remainder === 0n) {
    return whole.toString();
  }
  const digits = trimTrailingZeros(remainder.toString().padStart(WAD_DIGITS, '0'));
  return `${whole.toString()}.${digits}`;
}

function trimTrailingZeros(digits: string): string {
  let end = digits.length;
  while (end > 0 && digits[end - 1] === '0') {
    end -= 1;
  }
  return digits.slice(0, end);
}
