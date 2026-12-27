const COORDINATE_HEX_LENGTH = 64;
const SIGNATURE_HEX_LENGTH = COORDINATE_HEX_LENGTH * 3;
const HEX_PATTERN = /^[0-9a-f]+$/u;

export type PrivateAddressMessageSignature = {
  r8X: string;
  r8Y: string;
  s: string;
};

function paddedHex(value: string): string {
  return value.replace(/^0x/iu, '').toLowerCase().padStart(COORDINATE_HEX_LENGTH, '0');
}

export function encodePrivateAddressMessageSignature(
  signature: PrivateAddressMessageSignature,
): string {
  return `${paddedHex(signature.r8X)}${paddedHex(signature.r8Y)}${paddedHex(signature.s)}`;
}

export function decodePrivateAddressMessageSignature(
  signature: string,
): PrivateAddressMessageSignature {
  const hex = signature.trim().replace(/^0x/iu, '').toLowerCase();
  if (hex.length !== SIGNATURE_HEX_LENGTH || !HEX_PATTERN.test(hex)) {
    throw new Error('Private address message signature is invalid.');
  }
  return {
    r8X: hex.slice(0, COORDINATE_HEX_LENGTH),
    r8Y: hex.slice(COORDINATE_HEX_LENGTH, COORDINATE_HEX_LENGTH * 2),
    s: hex.slice(COORDINATE_HEX_LENGTH * 2),
  };
}
