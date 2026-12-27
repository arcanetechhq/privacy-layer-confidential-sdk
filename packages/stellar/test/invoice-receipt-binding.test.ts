import { describe, expect, it } from 'vitest';
import {
  decodePrivateAddressMessageSignature,
  encodePrivateAddressMessageSignature,
  invoicePaymentBindingMessage,
} from '../src/transact/index.js';

describe('invoice receipt binding helpers', () => {
  it('builds the domain-separated invoice payment message', () => {
    expect(
      invoicePaymentBindingMessage({
        invoiceId: 'inv-1',
        passageId: '0xABC',
        privateAddress: 'stpl1abc',
      }),
    ).toBe('invoice-payment\ninv-1\nabc\nstpl1abc');
  });

  it('round-trips a packed EdDSA signature', () => {
    const packed = encodePrivateAddressMessageSignature({
      r8X: '11'.repeat(32),
      r8Y: '22'.repeat(32),
      s: '33'.repeat(32),
    });
    expect(decodePrivateAddressMessageSignature(packed)).toEqual({
      r8X: '11'.repeat(32),
      r8Y: '22'.repeat(32),
      s: '33'.repeat(32),
    });
  });
});
