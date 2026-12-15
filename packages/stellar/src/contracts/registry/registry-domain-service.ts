import { Buffer } from 'buffer';
import { StrKey } from '@stellar/stellar-sdk';
import { scalarHexToFrDecimal } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { StellarAddress, StellarRegistryLookup } from '../../types.js';
import { getPrivacyPoolService } from '../../transact/pool/singleton.js';
import {
  decodePrivateAddress,
  encodePrivateAddressFromHexCoordinates,
} from '../../transact/private-address/codec.js';
import { runTtlPreflight } from '../../transact/submit/ttl-preflight.js';
import type { StellarContractContext } from '../contract-context.js';
import type { PrivateAddressRecord } from './create-registry-client.js';

const COORDINATE_HEX_LENGTH = 64;

function readCoordinateBytes(value: unknown): Buffer | undefined {
  if (value instanceof Buffer) {
    return value;
  }
  if (value instanceof Uint8Array) {
    return Buffer.from(value);
  }
  return undefined;
}

function normalizePrivateAddressRecord(
  value: unknown,
): PrivateAddressRecord | undefined {
  if (!value || typeof value !== 'object') {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const publicKeyX = readCoordinateBytes(record.public_key_x);
  const publicKeyY = readCoordinateBytes(record.public_key_y);
  const nkCommit = readCoordinateBytes(record.nk_commit);
  if (typeof record.owner !== 'string' || !publicKeyX || !publicKeyY || !nkCommit) {
    return undefined;
  }
  return {
    owner: record.owner,
    public_key_x: publicKeyX,
    public_key_y: publicKeyY,
    nk_commit: nkCommit,
    updated_at_ledger: Number(record.updated_at_ledger ?? 0),
  };
}

function parseOptionSomeRecord(result: unknown): PrivateAddressRecord | undefined {
  if (!result || typeof result !== 'object' || !('tag' in result)) {
    return undefined;
  }
  const option = result as { tag?: unknown; values?: unknown };
  if (option.tag !== 'Some' || !Array.isArray(option.values)) {
    return undefined;
  }
  return normalizePrivateAddressRecord(option.values[0]);
}

function parseRegistryLookupRecord(result: unknown): PrivateAddressRecord | undefined {
  const directRecord = normalizePrivateAddressRecord(result);
  if (directRecord) {
    return directRecord;
  }
  return parseOptionSomeRecord(result);
}

function recordToLookupResult(record: PrivateAddressRecord): StellarRegistryLookup {
  const publicKeyXHex = Buffer.from(record.public_key_x).toString('hex');
  const publicKeyYHex = Buffer.from(record.public_key_y).toString('hex');
  return {
    owner: record.owner,
    status: 'registered',
    privateAddressStpl1: encodePrivateAddressFromHexCoordinates(
      publicKeyXHex,
      publicKeyYHex,
    ),
    publicKeyXHex,
    publicKeyYHex,
    updatedAtLedger: record.updated_at_ledger,
    ...nkCommitLookupField(record),
    cachedAt: new Date().toISOString(),
  };
}

function nkCommitLookupField(
  record: PrivateAddressRecord,
): { nkCommitHex: string } | Record<string, never> {
  if (record.nk_commit.length === 0) {
    return {};
  }
  return { nkCommitHex: Buffer.from(record.nk_commit).toString('hex') };
}

export async function readRegistryLookupFromChain(input: {
  contractContext: StellarContractContext;
  owner: StellarAddress;
  walletPublicKey: string;
}): Promise<StellarRegistryLookup> {
  const owner = input.owner.trim();
  const client = input.contractContext.createRegistryClient({
    contractId: input.contractContext.network.registryContract,
    walletPublicKey: input.walletPublicKey,
    networkPassphrase: input.contractContext.network.networkPassphrase,
    sorobanRpcUrl: input.contractContext.network.rpcUrl,
  });
  const read = await client.get_private_address({ owner });
  const record = parseRegistryLookupRecord(read.result);
  if (!record) {
    return {
      owner,
      status: 'unregistered',
      cachedAt: new Date().toISOString(),
    };
  }
  return recordToLookupResult(record);
}

export async function registerPrivateAddressOnChain(input: {
  contractContext: StellarContractContext;
  owner: StellarAddress;
  walletPublicKey: string;
  privateAddressStpl1: string;
  spendScalarHex: string;
}): Promise<string> {
  const decoded = decodePrivateAddress(input.privateAddressStpl1.trim());
  const registration = await registrationWitness(input);
  const client = input.contractContext.createRegistryClient({
    contractId: input.contractContext.network.registryContract,
    walletPublicKey: input.walletPublicKey,
    networkPassphrase: input.contractContext.network.networkPassphrase,
    sorobanRpcUrl: input.contractContext.network.rpcUrl,
  });
  const register = client.register_private_address as (args: {
    owner: string;
    public_key_x: Buffer;
    public_key_y: Buffer;
    nk_commit: Buffer;
    signature: { r8_x: Buffer; r8_y: Buffer; s: Buffer };
  }) => ReturnType<typeof client.register_private_address>;
  const assembled = await register({
    owner: input.owner.trim(),
    public_key_x: Buffer.from(decoded.x.padStart(COORDINATE_HEX_LENGTH, '0'), 'hex'),
    public_key_y: Buffer.from(decoded.y.padStart(COORDINATE_HEX_LENGTH, '0'), 'hex'),
    nk_commit: registration.nkCommit,
    signature: registration.signature,
  });
  await runTtlPreflight(assembled);
  const sent = await assembled.signAndSend();
  const transactionHash = sent.sendTransactionResponse?.hash ?? '';
  if (!transactionHash) {
    throw new Error('Registry registration transaction failed');
  }
  return transactionHash;
}

async function registrationWitness(input: {
  contractContext: StellarContractContext;
  owner: StellarAddress;
  spendScalarHex: string;
}): Promise<{
  nkCommit: Buffer;
  signature: { r8_x: Buffer; r8_y: Buffer; s: Buffer };
}> {
  const sdk = await getPrivacyPoolService().getInitializedSdk();
  const nkCommitHex = BigInt(
    sdk.nullifierKeyCommitmentFromSpendScalarDecimal(
      scalarHexToFrDecimal(input.spendScalarHex),
    ),
  )
    .toString(16)
    .padStart(COORDINATE_HEX_LENGTH, '0');
  const signed = sdk.signPrivateAddressRegistration({
    spendScalarHex: input.spendScalarHex,
    nonceHex: registrationNonceHex(),
    ownerPayloadHex: registrationPayloadHex(input.owner),
    registryPayloadHex: registrationPayloadHex(
      input.contractContext.network.registryContract,
    ),
  });
  return {
    nkCommit: Buffer.from(nkCommitHex, 'hex'),
    signature: {
      r8_x: Buffer.from(signed.r8X, 'hex'),
      r8_y: Buffer.from(signed.r8Y, 'hex'),
      s: Buffer.from(signed.s, 'hex'),
    },
  };
}

function registrationPayloadHex(address: string): string {
  const trimmed = address.trim();
  if (StrKey.isValidEd25519PublicKey(trimmed)) {
    return Buffer.from(StrKey.decodeEd25519PublicKey(trimmed)).toString('hex');
  }
  if (StrKey.isValidContract(trimmed)) {
    return Buffer.from(StrKey.decodeContract(trimmed)).toString('hex');
  }
  throw new Error('Registration address is not a Stellar account or contract.');
}

function registrationNonceHex(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  bytes[0] = 0;
  if (bytes.every((byte) => byte === 0)) {
    bytes[31] = 1;
  }
  return Buffer.from(bytes).toString('hex');
}
