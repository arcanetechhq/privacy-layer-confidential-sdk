import {
  hash,
  Keypair,
  scValToNative,
  StrKey,
  Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { buildAuthorizationEntryPreimage } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import {
  depositBatchTransaction,
  deriveInterestDepositSeed,
  interestDepositAccount,
  settleBatchTransaction,
} from '../src/index.js';

const SPEND_SCALAR = new Uint8Array(32).fill(1);
const MARKET = new Uint8Array(32).fill(2);
const OTHER_MARKET = new Uint8Array(32).fill(6);
const TOKEN = new Uint8Array(32).fill(3);
const NETWORK = 'Test SDF Network ; September 2015';
const RELAY_ACCOUNT = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 9)).publicKey();
const WALLET_ACCOUNT = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 8)).publicKey();
const ADAPTER = StrKey.encodeContract(Buffer.alloc(32, 4));
const TOKEN_ADDRESS = StrKey.encodeContract(Buffer.from(TOKEN));
const POOL_ADDRESS = StrKey.encodeContract(Buffer.alloc(32, 5));
const EXPIRATION_LEDGER = 1000;
const SIGNAL_COUNT = 58;
const STATE_ROOT_INDEX = 44;
const PUBLIC_DEPOSIT_ASSET_HI_INDEX = 53;
const PUBLIC_DEPOSIT_ASSET_LO_INDEX = 54;
const PUBLIC_DEPOSIT_INDEX = 55;
const PUBLIC_WITHDRAWAL_INDEX = 56;

describe('one private note for a deposit batch', () => {
  it('settles two Markets in one transaction signed by each G', async () => {
    const first = await accountFor(0, MARKET);
    const second = await accountFor(1, OTHER_MARKET);
    const settled = await settleBatchTransaction({
      legs: [leg(0, MARKET), leg(1, OTHER_MARKET)],
      adapterContractId: ADAPTER,
      relayAccount: RELAY_ACCOUNT,
      networkPassphrase: NETWORK,
      sourceSequence: '42',
      signatureExpirationLedger: EXPIRATION_LEDGER,
    });
    const transaction = transactionFrom(settled.envelope);

    expect(settled.accounts).toEqual([first, second]);
    expect(transaction.source).toBe(RELAY_ACCOUNT);
    expect(envelopeHasAccount(settled.envelope, WALLET_ACCOUNT)).toBe(false);
    expect(invoked(settled.envelope).functionName.toString()).toBe('settle_batch');
    expect(scValToNative(firstArgument(invoked(settled.envelope)))).toEqual([
      { market_id: MARKET, position: first },
      { market_id: OTHER_MARKET, position: second },
    ]);
    const [firstAuth, secondAuth] = authEntries(settled.envelope);
    expect(signatureVerifies(firstAuth, first)).toBe(true);
    expect(signatureVerifies(secondAuth, second)).toBe(true);
  });

  it('deposits the sum as one note and each G signs it', async () => {
    const proof = utf8('batch-proof-not-in-either-signature');
    const first = await accountFor(0, MARKET);
    const second = await accountFor(3, MARKET);
    const mismatched = batchDepositInput(proof, 1300n);
    mismatched.amount = 1301n;
    await expect(depositBatchTransaction(mismatched)).rejects.toThrow(
      'Public deposit is not the credited payout.',
    );

    const deposited = await depositBatchTransaction(batchDepositInput(proof, 1300n));
    const roots = authRoots(deposited.envelope);

    expect(deposited.accounts).toEqual([first, second]);
    expect(transactionFrom(deposited.envelope).source).toBe(RELAY_ACCOUNT);
    expect(envelopeHasAccount(deposited.envelope, WALLET_ACCOUNT)).toBe(false);
    expect(invoked(deposited.envelope).functionName.toString()).toBe('deposit_batch');
    const [firstAuth, secondAuth] = authEntries(deposited.envelope);
    expect(signatureVerifies(firstAuth, first)).toBe(true);
    expect(signatureVerifies(secondAuth, second)).toBe(true);
    expect(roots[0]?.includes(proof)).toBe(false);
    expect(roots[1]?.includes(proof)).toBe(false);
    expect(Buffer.from(invoked(deposited.envelope).toXdr()).includes(proof)).toBe(true);
    expect(scValToNative(firstArgument(invoked(deposited.envelope)))).toEqual([
      { market_id: MARKET, position: first },
      { market_id: MARKET, position: second },
    ]);
  });
});

function leg(chainIndex: number, marketId: Uint8Array) {
  return {
    spendScalar: SPEND_SCALAR,
    marketId,
    tokenContractId: TOKEN,
    chainIndex,
  };
}

function batchDepositInput(proof: Buffer, amount: bigint) {
  return {
    legs: [leg(0, MARKET), leg(3, MARKET)],
    adapterContractId: ADAPTER,
    relayAccount: RELAY_ACCOUNT,
    networkPassphrase: NETWORK,
    sourceSequence: '42',
    signatureExpirationLedger: EXPIRATION_LEDGER,
    amount,
    publicSignals: publicSignals(amount),
    ciphertext: field(8),
    proof,
    token: TOKEN_ADDRESS,
    poolContractId: POOL_ADDRESS,
    kytExpirationLedger: EXPIRATION_LEDGER,
    kytSignature: Buffer.alloc(64, 7),
    applicationIdHints: ['1', '1', '0', '0'],
  };
}

async function accountFor(chainIndex: number, marketId: Uint8Array): Promise<string> {
  const seed = await deriveInterestDepositSeed({
    spendScalar: SPEND_SCALAR,
    marketId,
    tokenContractId: TOKEN,
    chainIndex,
  });
  return interestDepositAccount(seed);
}

function publicSignals(amount: bigint): string {
  const body = Buffer.alloc(4 + SIGNAL_COUNT * 32);
  body.writeUInt32BE(SIGNAL_COUNT, 0);
  writeField(body, STATE_ROOT_INDEX, field(9));
  writeField(body, PUBLIC_DEPOSIT_ASSET_HI_INDEX, addressHalf(TOKEN_ADDRESS, 0));
  writeField(body, PUBLIC_DEPOSIT_ASSET_LO_INDEX, addressHalf(TOKEN_ADDRESS, 16));
  writeField(body, PUBLIC_DEPOSIT_INDEX, amountField(amount));
  writeField(body, PUBLIC_WITHDRAWAL_INDEX, amountField(0n));
  return body.toString('hex');
}

function writeField(body: Buffer, index: number, value: Uint8Array): void {
  body.set(value, 4 + index * 32);
}

function field(value: number): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes[31] = value;
  return bytes;
}

function utf8(value: string): Buffer {
  return Buffer.from(value, 'utf8');
}

function amountField(amount: bigint): Buffer {
  const fieldBytes = Buffer.alloc(32);
  fieldBytes.writeBigUInt64BE(amount, 24);
  return fieldBytes;
}

function addressHalf(contractId: string, offset: number): Buffer {
  const raw = Buffer.from(StrKey.decodeContract(contractId));
  return Buffer.concat([Buffer.alloc(16), raw.subarray(offset, offset + 16)]);
}

function firstArgument(invocation: xdr.InvokeContractArgs): xdr.ScVal {
  const argument = invocation.args[0];
  if (!argument) {
    throw new Error('Invocation has no argument');
  }
  return argument;
}

function invoked(envelope: string): xdr.InvokeContractArgs {
  const transaction = transactionFrom(envelope);
  const operation = transaction.operations.find(
    (item) => item.type === 'invokeHostFunction',
  ) as { func: xdr.HostFunction };
  if (operation.func.type !== 'hostFunctionTypeInvokeContract') {
    throw new Error('Expected invoke contract');
  }
  return operation.func.invokeContract;
}

function authEntries(envelope: string): xdr.SorobanAuthorizationEntry[] {
  const transaction = transactionFrom(envelope);
  const operation = transaction.operations.find(
    (item) => item.type === 'invokeHostFunction',
  ) as { auth: xdr.SorobanAuthorizationEntry[] };
  return operation.auth;
}

function authRoots(envelope: string): Buffer[] {
  return authEntries(envelope).map((entry) =>
    Buffer.from(entry.rootInvocation.toXdr()),
  );
}

function envelopeHasAccount(envelope: string, account: string): boolean {
  return Buffer.from(envelope, 'base64').includes(
    Buffer.from(Keypair.fromPublicKey(account).rawPublicKey()),
  );
}

function signatureVerifies(
  entry: xdr.SorobanAuthorizationEntry | undefined,
  account: string,
): boolean {
  if (!entry) {
    return false;
  }
  const preimage = buildAuthorizationEntryPreimage(entry, EXPIRATION_LEDGER, NETWORK);
  return Keypair.fromPublicKey(account).verify(
    Buffer.from(hash(preimage.toXdr())),
    signatureOf(entry),
  );
}

function signatureOf(entry: xdr.SorobanAuthorizationEntry): Buffer {
  const credentials = entry.credentials;
  let address;
  if (credentials.type === 'sorobanCredentialsAddress') {
    address = credentials.address;
  } else if (credentials.type === 'sorobanCredentialsAddressV2') {
    address = credentials.addressV2;
  }
  if (!address) {
    throw new Error('Exit authorization has no signature');
  }
  const first =
    address.signature.type === 'scvVec' ? address.signature.vec?.[0] : undefined;
  const signed = first?.type === 'scvMap' ? first.map : undefined;
  const signature = signed?.find(
    (item) => item.key.type === 'scvSymbol' && item.key.sym.toString() === 'signature',
  );
  const bytes =
    signature?.val.type === 'scvBytes' ? signature.val.bytes.toBytes() : undefined;
  if (!bytes) {
    throw new Error('Exit authorization has no signature');
  }
  return Buffer.from(bytes);
}

function transactionFrom(envelope: string): Transaction {
  const transaction = TransactionBuilder.fromXdr(envelope, NETWORK);
  if (!(transaction instanceof Transaction)) {
    throw new TypeError('Expected a classic transaction.');
  }
  return transaction;
}
