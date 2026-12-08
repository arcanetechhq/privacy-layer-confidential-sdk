import { createHash } from 'node:crypto';
import { Address, xdr } from '@stellar/stellar-sdk';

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

export function signerOf(entryXdr: string): string | undefined {
  const entry = xdr.SorobanAuthorizationEntry.fromXdr(entryXdr, 'base64');
  const address = addressCredentials(entry.credentials);
  return address === undefined
    ? undefined
    : Address.fromScAddress(address.address).toString();
}

export function walletPreimage(entryXdr: string, networkPassphrase: string): string {
  const entry = xdr.SorobanAuthorizationEntry.fromXdr(entryXdr, 'base64');
  const credentials = entry.credentials;
  const address = addressCredentials(credentials);
  if (!address) {
    return entryXdr;
  }
  const fields = {
    networkId: createHash('sha256').update(networkPassphrase).digest(),
    nonce: address.nonce,
    invocation: entry.rootInvocation,
    signatureExpirationLedger: address.signatureExpirationLedger,
  };
  const preimage =
    credentials.type === 'sorobanCredentialsAddress'
      ? xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
          new xdr.HashIdPreimageSorobanAuthorization(fields),
        )
      : xdr.HashIdPreimage.envelopeTypeSorobanAuthorizationWithAddress(
          new xdr.HashIdPreimageSorobanAuthorizationWithAddress({
            ...fields,
            address: address.address,
          }),
        );
  return preimage.toXdr('base64');
}
