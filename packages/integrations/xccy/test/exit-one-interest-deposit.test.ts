import {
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
  depositTransaction,
  interestDepositRow,
  runExitClick,
  settleTransaction,
  type ExitRecord,
} from '../src/index.js';

const EXIT_TIME = 1_735_689_600n;
const SPEND_SCALAR = new Uint8Array(32).fill(1);
const MARKET = new Uint8Array(32).fill(2);
const TOKEN = new Uint8Array(32).fill(3);
const NETWORK = 'Test SDF Network ; September 2015';
const CHAIN_INDEX_0_ACCOUNT =
  'GCBKVH6EO2DJPG4UUGDYBCVRYVC5KH7ZZKC5JPGGVUTRSGO6GMSVWBZZ';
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

describe('exit one matured Interest Deposit', () => {
  it('shows the credited payout until the private-pool deposit', () => {
    expect(
      interestDepositRow({
        principal: 1000n,
        lockedRateWad: 50_000_000_000_000_000n,
        exitTime: EXIT_TIME,
        creditedPayout: 900n,
      }),
    ).toEqual({
      principal: '1000',
      lockedRate: '0.05',
      exitTime: '1735689600',
      amount: '900',
      creditedPayout: '900',
    });
    expect(
      interestDepositRow({
        principal: 0n,
        lockedRateWad: 50_000_000_000_000_000n,
        exitTime: EXIT_TIME,
        creditedPayout: 0n,
      }).amount,
    ).toBe('0');
  });

  it('settles after the exit time and then deposits that credited payout', async () => {
    const calls: string[] = [];
    let record = openRecord();
    await runExitClick({
      read: () => Promise.resolve([record]),
      ledgerTime: EXIT_TIME,
      settle: () => {
        calls.push('settle');
        record = creditedRecord(900n);
        return Promise.resolve();
      },
      deposit: () => {
        calls.push('deposit');
        record = closedRecord();
        return Promise.resolve();
      },
    });

    expect(calls).toEqual(['settle', 'deposit']);
  });

  it('leaves the exit idle before the exit time', async () => {
    const calls: string[] = [];
    await runExitClick({
      read: () => Promise.resolve([openRecord()]),
      ledgerTime: EXIT_TIME - 1n,
      settle: () => {
        calls.push('settle');
        return Promise.resolve();
      },
      deposit: () => {
        calls.push('deposit');
        return Promise.resolve();
      },
    });

    expect(calls).toEqual([]);
  });

  it('closes a zero payout inside settlement', async () => {
    const calls: string[] = [];
    let record = openRecord();
    await runExitClick({
      read: () => Promise.resolve([record]),
      ledgerTime: EXIT_TIME,
      settle: () => {
        calls.push('settle');
        record = closedRecord();
        return Promise.resolve();
      },
      deposit: () => {
        calls.push('deposit');
        return Promise.resolve();
      },
    });

    expect(calls).toEqual(['settle']);
  });

  it('resumes a failed deposit by depositing the credit without settling again', async () => {
    const calls: string[] = [];
    let failDeposit = true;
    let record = creditedRecord(900n);
    const click = () =>
      runExitClick({
        read: () => Promise.resolve([record]),
        ledgerTime: EXIT_TIME,
        settle: () => {
          calls.push('settle');
          return Promise.resolve();
        },
        deposit: () => {
          calls.push('deposit');
          if (failDeposit) {
            return Promise.reject(new Error('deposit failed'));
          }
          record = closedRecord();
          return Promise.resolve();
        },
      });

    await expect(click()).rejects.toThrow('deposit failed');
    failDeposit = false;
    await click();
    expect(calls).toEqual(['deposit', 'deposit']);
  });

  it('settles through the relay with the Interest Deposit G', async () => {
    const settled = await settleTransaction(settleInput());
    const transaction = transactionFrom(settled.envelope);

    expect(settled.account).toBe(CHAIN_INDEX_0_ACCOUNT);
    expect(transaction.source).toBe(RELAY_ACCOUNT);
    expect(envelopeHasAccount(settled.envelope, WALLET_ACCOUNT)).toBe(false);
    expect(invoked(settled.envelope).functionName.toString()).toBe('settle');
    expect(signatureVerifies(settled.envelope, CHAIN_INDEX_0_ACCOUNT)).toBe(true);
    expect(signatureVerifies(settled.envelope, WALLET_ACCOUNT)).toBe(false);
  });

  it('deposits the credited payout into the private pool and keeps the signature when the root changes', async () => {
    const proof = utf8('exit-proof-not-in-the-signature');
    const mismatched = depositInput(proof, 9, 900n);
    mismatched.publicSignals = publicSignals(1n, 9);
    await expect(depositTransaction(mismatched)).rejects.toThrow(
      'Public deposit is not the credited payout.',
    );

    const deposited = await depositTransaction(depositInput(proof, 9, 900n));
    const rebuilt = await depositTransaction(
      depositInput(utf8('exit-proof-rebuilt-for-a-new-root'), 2, 900n),
    );

    expect(deposited.account).toBe(CHAIN_INDEX_0_ACCOUNT);
    expect(transactionFrom(deposited.envelope).source).toBe(RELAY_ACCOUNT);
    expect(envelopeHasAccount(deposited.envelope, WALLET_ACCOUNT)).toBe(false);
    expect(invoked(deposited.envelope).functionName.toString()).toBe('deposit');
    expect(signatureVerifies(deposited.envelope, CHAIN_INDEX_0_ACCOUNT)).toBe(true);
    expect(authBytes(deposited.envelope).includes(proof)).toBe(false);
    expect(Buffer.from(invoked(deposited.envelope).toXdr()).includes(proof)).toBe(true);
    expect(authBytes(rebuilt.envelope).equals(authBytes(deposited.envelope))).toBe(
      true,
    );
  });
});

function openRecord(): ExitRecord {
  return { chainIndex: 0, exitTime: EXIT_TIME };
}

function creditedRecord(amount: bigint): ExitRecord {
  return { chainIndex: 0, exitTime: EXIT_TIME, creditedPayout: amount };
}

function closedRecord(): ExitRecord {
  return { chainIndex: 0, exitTime: EXIT_TIME, creditedPayout: 0n };
}

function settleInput() {
  return {
    spendScalar: SPEND_SCALAR,
    marketId: MARKET,
    tokenContractId: TOKEN,
    chainIndex: 0,
    adapterContractId: ADAPTER,
    relayAccount: RELAY_ACCOUNT,
    networkPassphrase: NETWORK,
    sourceSequence: '42',
    signatureExpirationLedger: EXPIRATION_LEDGER,
  };
}

function depositInput(proof: Buffer, stateRoot: number, amount: bigint) {
  return {
    ...settleInput(),
    amount,
    publicSignals: publicSignals(amount, stateRoot),
    ciphertext: field(8),
    proof,
    token: TOKEN_ADDRESS,
    poolContractId: POOL_ADDRESS,
    kytExpirationLedger: EXPIRATION_LEDGER,
    kytSignature: Buffer.alloc(64, 7),
    applicationIdHints: ['1', '1', '0', '0'],
  };
}

function publicSignals(amount: bigint, stateRoot: number): string {
  const body = Buffer.alloc(4 + SIGNAL_COUNT * 32);
  body.writeUInt32BE(SIGNAL_COUNT, 0);
  writeField(body, STATE_ROOT_INDEX, field(stateRoot));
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

function authBytes(envelope: string): Buffer {
  const entry = authEntry(envelope);
  const root = entry?.rootInvocation.toXdr();
  if (!root) {
    throw new Error('Exit authorization is missing');
  }
  return Buffer.from(root);
}

function authEntry(envelope: string): xdr.SorobanAuthorizationEntry | undefined {
  const transaction = transactionFrom(envelope);
  const operation = transaction.operations.find(
    (item) => item.type === 'invokeHostFunction',
  ) as { auth: xdr.SorobanAuthorizationEntry[] };
  return operation.auth[0];
}

function envelopeHasAccount(envelope: string, account: string): boolean {
  return Buffer.from(envelope, 'base64').includes(
    Buffer.from(Keypair.fromPublicKey(account).rawPublicKey()),
  );
}

function signatureVerifies(envelope: string, account: string): boolean {
  const entry = authEntry(envelope);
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
