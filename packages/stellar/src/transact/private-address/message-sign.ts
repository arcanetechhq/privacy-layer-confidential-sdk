import { Buffer } from 'buffer';
import type { PrivacyPoolSDK } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { decodePrivateAddress } from './codec.js';
import {
  decodePrivateAddressMessageSignature,
  encodePrivateAddressMessageSignature,
} from './message-signature.js';

const NONCE_BYTES = 32;

type SignMessage = (input: {
  spendScalarHex: string;
  nonceHex: string;
  message: string;
}) => { r8X: string; r8Y: string; s: string };

type VerifyMessage = (input: {
  publicKeyXHex: string;
  publicKeyYHex: string;
  message: string;
  r8X: string;
  r8Y: string;
  s: string;
}) => boolean;

function requireSignMessage(sdk: PrivacyPoolSDK): SignMessage {
  const sign = sdk.signPrivateAddressMessage;
  if (typeof sign !== 'function') {
    throw new TypeError('Missing privacy pool SDK method: signPrivateAddressMessage');
  }
  return (input) => sign.call(sdk, input);
}

function requireVerifyMessage(sdk: PrivacyPoolSDK): VerifyMessage {
  const verify = sdk.verifyPrivateAddressMessage;
  if (typeof verify !== 'function') {
    throw new TypeError('Missing privacy pool SDK method: verifyPrivateAddressMessage');
  }
  return (input) => verify.call(sdk, input);
}

function messageSignNonceHex(): string {
  const bytes = new Uint8Array(NONCE_BYTES);
  globalThis.crypto.getRandomValues(bytes);
  bytes[0] = 0;
  if (bytes.every((value) => value === 0)) {
    bytes[NONCE_BYTES - 1] = 1;
  }
  return Buffer.from(bytes).toString('hex');
}

export function signPrivateAddressMessageWithSdk(input: {
  sdk: PrivacyPoolSDK;
  spendScalarHex: string;
  message: string;
}): string {
  const signed = requireSignMessage(input.sdk)({
    spendScalarHex: input.spendScalarHex,
    nonceHex: messageSignNonceHex(),
    message: input.message,
  });
  return encodePrivateAddressMessageSignature(signed);
}

export function verifyPrivateAddressMessageWithSdk(input: {
  sdk: PrivacyPoolSDK;
  privateAddress: string;
  message: string;
  signature: string;
}): boolean {
  const decoded = decodePrivateAddress(input.privateAddress.trim());
  const signature = decodePrivateAddressMessageSignature(input.signature);
  return requireVerifyMessage(input.sdk)({
    publicKeyXHex: decoded.x,
    publicKeyYHex: decoded.y,
    message: input.message,
    r8X: signature.r8X,
    r8Y: signature.r8Y,
    s: signature.s,
  });
}
