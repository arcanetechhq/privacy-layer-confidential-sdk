import { createInMemoryStateBridge } from '@arcanetech/privacy-sdk-state-memory';
import {
  Address,
  hash,
  Keypair,
  StrKey,
  Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { buildAuthorizationEntryPreimage } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import {
  listInterestDeposits,
  nextInterestDeposit,
  placementTransaction,
  saveInterestDeposit,
  xccyInterestDepositDefinitions,
} from '../src/index.js';

const SPEND_SCALAR = new Uint8Array(32).fill(1);
const MARKET = new Uint8Array(32).fill(2);
const TOKEN = new Uint8Array(32).fill(3);
const CHAIN_INDEX_0_ACCOUNT =
  'GCBKVH6EO2DJPG4UUGDYBCVRYVC5KH7ZZKC5JPGGVUTRSGO6GMSVWBZZ';
const CHAIN_INDEX_1_ACCOUNT =
  'GC7RMCO75ZLU3HEMAELWXDZCJCXVNRCKDK2EPBKRICEG4UOMOZNAVUAU';
const CHAIN_INDEX_2_ACCOUNT =
  'GCXYQDRC4LE3UOERTSL6WXI6X72YYIJEEGGB2TVIRGTL5D4ACNH5QR3H';
const BLEND_CHAIN_INDEX_0_ACCOUNT =
  'GBRS2YFQI36FCWICQNEJPB7D6EJWQL62ME7GHBNSFK2TIQWQPE6A6IUT';

describe('a second xccy Interest Deposit', () => {
  it('uses an xccy G that is not the Blend G for the same spend scalar', async () => {
    const next = await nextInterestDeposit({
      spendScalar: SPEND_SCALAR,
      marketId: MARKET,
      tokenContractId: TOKEN,
      recorded: () => Promise.resolve(false),
    });

    expect(next).toEqual({
      chainIndex: 0,
      account: CHAIN_INDEX_0_ACCOUNT,
    });
    expect(next.account).not.toBe(BLEND_CHAIN_INDEX_0_ACCOUNT);
  });

  it('takes the lowest chain index with no record, including after a finished index', async () => {
    const occupied = new Set([CHAIN_INDEX_0_ACCOUNT, CHAIN_INDEX_1_ACCOUNT]);

    const next = await nextInterestDeposit({
      spendScalar: SPEND_SCALAR,
      marketId: MARKET,
      tokenContractId: TOKEN,
      recorded: (account) => Promise.resolve(occupied.has(account)),
    });

    expect(next).toEqual({
      chainIndex: 2,
      account: CHAIN_INDEX_2_ACCOUNT,
    });
  });

  it('places that Interest Deposit in its own transaction signed only by its G', async () => {
    const first = await placementTransaction(
      placementInput(CHAIN_INDEX_0_ACCOUNT, 0, 1000n, utf8('first-placement-proof')),
    );
    const second = await placementTransaction(
      placementInput(CHAIN_INDEX_1_ACCOUNT, 1, 400n, utf8('second-placement-proof')),
    );
    const { bridge } = createInMemoryStateBridge();
    bridge.init(xccyInterestDepositDefinitions);
    await saveInterestDeposit(bridge, interestDeposit(first, '1000'));
    const recordedFirst = await listInterestDeposits(bridge);
    await saveInterestDeposit(bridge, interestDeposit(second, '400'));

    expect(first.chainIndex).toBe(0);
    expect(first.account).toBe(CHAIN_INDEX_0_ACCOUNT);
    expect(second.chainIndex).toBe(1);
    expect(second.account).toBe(CHAIN_INDEX_1_ACCOUNT);
    expect(second.envelope).not.toBe(first.envelope);
    expect(recordedFirst).toEqual([interestDeposit(first, '1000')]);
    expect(await listInterestDeposits(bridge)).toEqual([
      interestDeposit(first, '1000'),
      interestDeposit(second, '400'),
    ]);
    expect(placedPosition(second.envelope)).toEqual({
      account: CHAIN_INDEX_1_ACCOUNT,
      transferFrom: CHAIN_INDEX_1_ACCOUNT,
    });
    expect(signatureVerifies(first.envelope, CHAIN_INDEX_0_ACCOUNT)).toBe(true);
    expect(signatureVerifies(first.envelope, CHAIN_INDEX_1_ACCOUNT)).toBe(false);
    expect(signatureVerifies(second.envelope, CHAIN_INDEX_1_ACCOUNT)).toBe(true);
    expect(signatureVerifies(second.envelope, CHAIN_INDEX_0_ACCOUNT)).toBe(false);
    expect(envelopeHasAccount(second.envelope, CHAIN_INDEX_0_ACCOUNT)).toBe(false);
    expect(envelopeHasAccount(first.envelope, CHAIN_INDEX_1_ACCOUNT)).toBe(false);
    expect(envelopeHasAccount(first.envelope, WALLET_ACCOUNT)).toBe(false);
    expect(envelopeHasAccount(second.envelope, WALLET_ACCOUNT)).toBe(false);
    expect(envelopeSource(first.envelope)).toBe(RELAY_ACCOUNT);
    expect(envelopeSource(second.envelope)).toBe(RELAY_ACCOUNT);
  });
});

const NETWORK = 'Test SDF Network ; September 2015';
const EXPIRATION_LEDGER = 1000;
const SIGNAL_COUNT = 58;
const STATE_ROOT_INDEX = 44;
const WITHDRAW_ADDRESS_HI_INDEX = 45;
const WITHDRAW_ADDRESS_LO_INDEX = 46;
const PUBLIC_DEPOSIT_INDEX = 55;
const PUBLIC_WITHDRAWAL_INDEX = 56;
const RELAY_ACCOUNT = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 9)).publicKey();
const WALLET_ACCOUNT = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 8)).publicKey();
const ADAPTER = StrKey.encodeContract(Buffer.alloc(32, 4));
const TOKEN_ADDRESS = StrKey.encodeContract(Buffer.from(TOKEN));
const MARKET_ADDRESS = StrKey.encodeContract(Buffer.from(MARKET));
const POOL_ADDRESS = StrKey.encodeContract(Buffer.alloc(32, 5));

function interestDeposit(
  record: { chainIndex: number; account: string },
  principal: string,
) {
  return {
    chainIndex: record.chainIndex,
    account: record.account,
    marketId: MARKET_ADDRESS,
    token: TOKEN_ADDRESS,
    principal,
    lockedRate: '0.05',
    exitTime: '1735689600',
  };
}

function placementInput(
  account: string,
  chainIndex: number,
  amount: bigint,
  proof: Buffer,
) {
  return {
    spendScalar: SPEND_SCALAR,
    marketId: MARKET,
    tokenContractId: TOKEN,
    publicSignals: publicSignals(account, amount),
    ciphertext: field(8),
    proof,
    amount,
    sqrtPriceLimit: 100n,
    adapterContractId: ADAPTER,
    token: TOKEN_ADDRESS,
    poolContractId: POOL_ADDRESS,
    relayAccount: RELAY_ACCOUNT,
    networkPassphrase: NETWORK,
    sourceSequence: '42',
    signatureExpirationLedger: EXPIRATION_LEDGER,
    kytExpirationLedger: EXPIRATION_LEDGER,
    kytSignature: Buffer.alloc(64, 7),
    applicationIdHints: ['1', '1', '0', '0'],
    chainIndex,
  };
}

function publicSignals(account: string, amount: bigint): string {
  const body = Buffer.alloc(4 + SIGNAL_COUNT * 32);
  body.writeUInt32BE(SIGNAL_COUNT, 0);
  writeField(body, STATE_ROOT_INDEX, field(9));
  writeField(body, WITHDRAW_ADDRESS_HI_INDEX, addressHalf(account, 0));
  writeField(body, WITHDRAW_ADDRESS_LO_INDEX, addressHalf(account, 16));
  writeField(body, PUBLIC_WITHDRAWAL_INDEX, amountField(amount));
  writeField(body, PUBLIC_DEPOSIT_INDEX, amountField(0n));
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

function addressHalf(account: string, offset: number): Buffer {
  const raw = rawPublicKey(account);
  return Buffer.concat([Buffer.alloc(16), raw.subarray(offset, offset + 16)]);
}

function rawPublicKey(account: string): Buffer {
  return Buffer.from(Keypair.fromPublicKey(account).rawPublicKey());
}

function envelopeHasAccount(envelope: string, account: string): boolean {
  return Buffer.from(envelope, 'base64').includes(rawPublicKey(account));
}

function envelopeSource(envelope: string): string {
  return transactionFrom(envelope).source;
}

function placedPosition(envelope: string): { account: string; transferFrom: string } {
  const transaction = transactionFrom(envelope);
  const operation = transaction.operations.find(
    (item) => item.type === 'invokeHostFunction',
  ) as {
    func: xdr.HostFunction;
    auth: xdr.SorobanAuthorizationEntry[];
  };
  if (operation.func.type !== 'hostFunctionTypeInvokeContract') {
    throw new Error('Placement envelope is not an invoke');
  }
  const args = operation.func.invokeContract.args;
  const transfer = operation.auth[0]?.rootInvocation.subInvocations[0];
  if (
    !transfer ||
    transfer.function.type !== 'sorobanAuthorizedFunctionTypeContractFn'
  ) {
    throw new Error('Placement authorization has no transfer');
  }
  return {
    account: Address.fromScVal(args[0]!).toString(),
    transferFrom: Address.fromScVal(transfer.function.contractFn.args[0]!).toString(),
  };
}

function signatureVerifies(envelope: string, account: string): boolean {
  const transaction = transactionFrom(envelope);
  const operation = transaction.operations.find(
    (item) => item.type === 'invokeHostFunction',
  ) as { auth: xdr.SorobanAuthorizationEntry[] };
  const entry = operation.auth[0];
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
    throw new Error('Placement authorization has no signature');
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
    throw new Error('Placement authorization has no signature');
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
