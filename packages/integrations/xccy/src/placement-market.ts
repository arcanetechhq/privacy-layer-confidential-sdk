import { Address, scValToNative, xdr } from '@stellar/stellar-sdk';

export interface PlacementMarketRead {
  feeBuffer: bigint;
  quote: bigint;
  termStart: bigint;
  closingStart: bigint;
  tokenListed: boolean;
  marketListed: boolean;
  approved: boolean;
  ledgerTime: bigint;
}

export interface PlacementMarket {
  feeBuffer: string;
  quote: string;
  termStart: string;
  closingStart: string;
}

export function placementMarket(
  read: PlacementMarketRead,
): PlacementMarket | undefined {
  if (!listedAndApproved(read) || !termIsOpen(read)) {
    return undefined;
  }
  return {
    feeBuffer: read.feeBuffer.toString(),
    quote: read.quote.toString(),
    termStart: read.termStart.toString(),
    closingStart: read.closingStart.toString(),
  };
}

export function adapterListing(input: {
  token: string;
  tokenValue: xdr.ScVal | undefined;
  marketValue: xdr.ScVal | undefined;
}): { tokenListed: boolean; marketListed: boolean } {
  return {
    tokenListed:
      input.tokenValue?.switch() === xdr.ScValType.scvBool() && input.tokenValue.b(),
    marketListed: marketIsListed(input.token, input.marketValue),
  };
}

function listedAndApproved(read: PlacementMarketRead): boolean {
  return read.tokenListed && read.marketListed && read.approved;
}

function termIsOpen(read: PlacementMarketRead): boolean {
  return read.ledgerTime >= read.termStart && read.ledgerTime < read.closingStart;
}

function marketIsListed(token: string, value: xdr.ScVal | undefined): boolean {
  if (!value || value.switch() !== xdr.ScValType.scvMap()) {
    return false;
  }
  const fields = mapFields(value);
  const listedToken = fields.get('token');
  const enabled = fields.get('enabled');
  return (
    enabled?.switch() === xdr.ScValType.scvBool() &&
    enabled.b() &&
    listedToken !== undefined &&
    addressOf(listedToken) === token
  );
}

function mapFields(value: xdr.ScVal): Map<string, xdr.ScVal> {
  const fields = new Map<string, xdr.ScVal>();
  for (const entry of value.map() ?? []) {
    const key = entry.key();
    if (key.switch() === xdr.ScValType.scvSymbol()) {
      fields.set(key.sym().toString(), entry.val());
    }
  }
  return fields;
}

function addressOf(value: xdr.ScVal): string | undefined {
  try {
    return Address.fromScVal(value).toString();
  } catch {
    const native: unknown = scValToNative(value);
    return typeof native === 'string' ? native : undefined;
  }
}
