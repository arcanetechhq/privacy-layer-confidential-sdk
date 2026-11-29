import { Address, StrKey, xdr } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import {
  adapterListing,
  placementMarket,
  windowPair,
  type PlacementMarketRead,
} from '../src/index.js';

const TOKEN = StrKey.encodeContract(Buffer.alloc(32, 3));
const OPEN: PlacementMarketRead = {
  feeBuffer: 2500n,
  quote: 42n,
  termStart: 100n,
  closingStart: 500n,
  tokenListed: true,
  marketListed: true,
  approved: true,
  ledgerTime: 200n,
};

describe('a LockYield market offered for placement', () => {
  it('shows the fee buffer and the book quote from the read', () => {
    expect(placementMarket(OPEN)).toEqual({
      feeBuffer: '2500',
      quote: '42',
      termStart: '100',
      closingStart: '500',
    });
  });

  it('offers a market at the start of its term and before the closing window', () => {
    expect(placementMarket({ ...OPEN, ledgerTime: 100n })?.quote).toBe('42');
    expect(placementMarket({ ...OPEN, ledgerTime: 499n })?.quote).toBe('42');
  });

  it('withholds a market whose term has not started', () => {
    expect(placementMarket({ ...OPEN, ledgerTime: 99n })).toBeUndefined();
  });

  it('withholds a market whose closing window has started', () => {
    expect(placementMarket({ ...OPEN, ledgerTime: 500n })).toBeUndefined();
  });

  it('withholds a market missing either Adapter whitelist', () => {
    expect(placementMarket({ ...OPEN, tokenListed: false })).toBeUndefined();
    expect(placementMarket({ ...OPEN, marketListed: false })).toBeUndefined();
  });

  it('withholds a market LockYield has not approved', () => {
    expect(placementMarket({ ...OPEN, approved: false })).toBeUndefined();
  });

  it('reads an enabled Adapter listing for that token', () => {
    expect(
      adapterListing({
        token: TOKEN,
        tokenValue: xdr.ScVal.scvBool(true),
        marketValue: listing({ token: TOKEN, enabled: true }),
      }),
    ).toEqual({ tokenListed: true, marketListed: true });
  });

  it('reads the term window as the pair LockYield returns', () => {
    expect(windowPair([100n, 500n])).toEqual({ termStart: 100n, closingStart: 500n });
    expect(windowPair([100n])).toBeUndefined();
  });

  it('rejects a disabled Adapter market listing', () => {
    expect(
      adapterListing({
        token: TOKEN,
        tokenValue: xdr.ScVal.scvBool(true),
        marketValue: listing({ token: TOKEN, enabled: false }),
      }),
    ).toEqual({ tokenListed: true, marketListed: false });
  });
});

function listing(input: { token: string; enabled: boolean }): xdr.ScVal {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('token'),
      val: new Address(input.token).toScVal(),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol('enabled'),
      val: xdr.ScVal.scvBool(input.enabled),
    }),
  ]);
}
