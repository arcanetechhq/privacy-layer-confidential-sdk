import type { ExitNetwork } from '../network.js';

type Money = { asset: string; amount: bigint };

/** 12345678n with 7 decimals is "1.2345678". */
function decimalAmount(amount: bigint, decimals: number): string {
  if (decimals === 0) {
    return amount.toString();
  }
  const digits = amount.toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, -decimals);
  let fraction = digits.slice(-decimals);
  while (fraction.endsWith('0')) {
    fraction = fraction.slice(0, -1);
  }
  return fraction ? `${whole}.${fraction}` : whole;
}

/** One line for each token, with its contract: anybody can give a token any name. */
export async function describeMoney(
  network: ExitNetwork,
  parts: readonly Money[],
): Promise<string[]> {
  const totals = new Map<string, bigint>();
  for (const { asset, amount } of parts) {
    totals.set(asset, (totals.get(asset) ?? 0n) + amount);
  }
  return Promise.all(
    [...totals].map(async ([asset, amount]) => {
      const { symbol, decimals } = await network.token(asset);
      return `${decimalAmount(amount, decimals)} ${symbol} (token ${asset})`;
    }),
  );
}
