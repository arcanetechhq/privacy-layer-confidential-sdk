import { Buffer } from 'buffer';
import { Address, StrKey, nativeToScVal, xdr } from '@stellar/stellar-sdk';

function addressCredentials(
  credentials: xdr.SorobanCredentials,
): xdr.SorobanAddressCredentials | undefined {
  if (credentials.type === 'sorobanCredentialsAddress') {
    return credentials.address;
  }
  if (credentials.type === 'sorobanCredentialsAddressV2') {
    return credentials.addressV2;
  }
  return undefined;
}

function signedCredentials(
  credentials: xdr.SorobanCredentials,
  address: xdr.SorobanAddressCredentials,
  signature: xdr.ScVal,
): xdr.SorobanCredentials {
  const signed = new xdr.SorobanAddressCredentials({
    address: address.address,
    nonce: address.nonce,
    signatureExpirationLedger: address.signatureExpirationLedger,
    signature,
  });
  if (credentials.type === 'sorobanCredentialsAddressV2') {
    return xdr.SorobanCredentials.sorobanCredentialsAddressV2(signed);
  }
  return xdr.SorobanCredentials.sorobanCredentialsAddress(signed);
}

export function withWalletSignature(entryXdr: string, signed: string): string {
  const bytes = Buffer.from(signed, 'base64');
  if (bytes.length !== 64) {
    return signed;
  }
  const entry = xdr.SorobanAuthorizationEntry.fromXdr(entryXdr, 'base64');
  const address = addressCredentials(entry.credentials);
  if (!address) {
    return signed;
  }
  const publicKey = Address.fromScAddress(address.address).toString();
  const signature = xdr.ScVal.scvVec([
    nativeToScVal(
      { public_key: StrKey.decodeEd25519PublicKey(publicKey), signature: bytes },
      { type: { public_key: ['symbol', 'bytes'], signature: ['symbol', 'bytes'] } },
    ),
  ]);
  return new xdr.SorobanAuthorizationEntry({
    credentials: signedCredentials(entry.credentials, address, signature),
    rootInvocation: entry.rootInvocation,
  }).toXdr('base64');
}
