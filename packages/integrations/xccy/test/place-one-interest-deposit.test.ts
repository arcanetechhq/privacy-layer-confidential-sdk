import { createInMemoryStateBridge } from '@arcanetech/privacy-sdk-state-memory';
import {
  readRelayTransactSupportedProfile,
  SIX_BY_SIX_BINDING_ZK_NONCE,
} from '@arcanetech/privacy-sdk-stellar/transact';
import {
  Address,
  Keypair,
  scValToNative,
  StrKey,
  Transaction,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import {
  deriveInterestDepositSeed,
  listInterestDeposits,
  openedInterestDeposit,
  placementAccountSetup,
  placementAuthorization,
  placementTransaction,
  saveInterestDeposit,
  xccyInterestDepositDefinitions,
} from '../src/index.js';

const SPEND_SCALAR = new Uint8Array(32).fill(1);
const MARKET = new Uint8Array(32).fill(2);
const TOKEN = new Uint8Array(32).fill(3);
const NETWORK = 'Test SDF Network ; September 2015';
const CHAIN_INDEX_0_ACCOUNT =
  'GCBKVH6EO2DJPG4UUGDYBCVRYVC5KH7ZZKC5JPGGVUTRSGO6GMSVWBZZ';
const SIGNAL_COUNT = 58;
const STATE_ROOT_INDEX = 44;
const WITHDRAW_ADDRESS_HI_INDEX = 45;
const WITHDRAW_ADDRESS_LO_INDEX = 46;
const PUBLIC_DEPOSIT_INDEX = 55;
const PUBLIC_WITHDRAWAL_INDEX = 56;
const PLACED_AMOUNT = 1000n;
const PRICE_FLOOR = 100n;
const PROOF = utf8('placement-proof-not-in-the-signature');
const REBUILT_PROOF = utf8('placement-proof-rebuilt-for-a-new-root');
const CIPHERTEXT = field(8);
const RELAY_ACCOUNT = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 9)).publicKey();
const WALLET_ACCOUNT = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 8)).publicKey();
const ISSUER = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 6)).publicKey();
const ADAPTER = StrKey.encodeContract(Buffer.alloc(32, 4));
const TOKEN_ADDRESS = StrKey.encodeContract(Buffer.from(TOKEN));
const POOL_ADDRESS = StrKey.encodeContract(Buffer.alloc(32, 5));

describe('one xccy Interest Deposit placement', () => {
  it('derives the chain address from the spend scalar, market, token, and index', async () => {
    const seed = await deriveInterestDepositSeed({
      spendScalar: SPEND_SCALAR,
      marketId: MARKET,
      tokenContractId: TOKEN,
      chainIndex: 4,
    });

    expect(Buffer.from(seed).toString('hex')).toBe(
      '2daafb712bcdb7026ee0a18968356d578da903c9a3b28a3868f65329546f4850',
    );
  });

  it('keeps the G signature when only stateRoot changes', async () => {
    const older = await placementAuthorization({
      publicSignals: [field(1), field(9), field(4)],
      stateRootIndex: 1,
      ciphertext: field(8),
    });
    const newer = await placementAuthorization({
      publicSignals: [field(1), field(2), field(4)],
      stateRootIndex: 1,
      ciphertext: field(8),
    });

    expect(older.zkConfigNonce).toBe(SIX_BY_SIX_BINDING_ZK_NONCE);
    expect(newer).toEqual(older);
    expect(Buffer.from(older.kytSignalHash).toString('hex')).toBe(
      'b8f667fb68087479dd70fbb5757bad68ea9ca5d3e227404736b35110e0d1edd5',
    );
    expect('proof' in older).toBe(false);
  });

  it('shows the filled rate and the recorded exit time', () => {
    expect(
      openedInterestDeposit({
        principal: PLACED_AMOUNT,
        locked_rate: 50_000_000_000_000_000n,
        exit_time: 1_735_689_600n,
      }),
    ).toEqual({
      principal: '1000',
      lockedRate: '0.05',
      exitTime: '1735689600',
      amount: '1000',
    });
  });

  it('keeps two Markets of one token as separate Interest Deposits', async () => {
    const { bridge } = createInMemoryStateBridge();
    bridge.init(xccyInterestDepositDefinitions);
    const first = record('market-seven', '0.05', '1735689600');
    const second = record('market-thirty', '0.07', '1738281600');
    await saveInterestDeposit(bridge, first);
    await saveInterestDeposit(bridge, second);

    expect(await listInterestDeposits(bridge)).toEqual([first, second]);
  });

  it('places chain index 0 through the relay with the quote as the price floor', async () => {
    const placed = await placementTransaction(placementInput(PROOF, 9));
    const rebuilt = await placementTransaction(placementInput(REBUILT_PROOF, 2));

    expect(placed.chainIndex).toBe(0);
    expect(placed.account).toBe(CHAIN_INDEX_0_ACCOUNT);
    expect(envelopeSource(placed.envelope)).toBe(RELAY_ACCOUNT);
    expect(envelopeBytes(placed.envelope).includes(rawPublicKey(WALLET_ACCOUNT))).toBe(
      false,
    );

    const call = openCall(placed.envelope);
    expect(call.contract).toBe(ADAPTER);
    expect(call.functionName).toBe('open');
    expect(call.floor).toBe(PRICE_FLOOR);
    expect(call.amount).toBe(PLACED_AMOUNT);
    expect(Buffer.from(call.marketId)).toEqual(Buffer.from(MARKET));
    expect(call.hostFunction.includes(PROOF)).toBe(true);
    expect(call.authorization.includes(PROOF)).toBe(false);
    expect(call.authorization.includes(REBUILT_PROOF)).toBe(false);
    expect(openCall(rebuilt.envelope).authorization.equals(call.authorization)).toBe(
      true,
    );
    expect(transferCall(placed.envelope)).toEqual({
      contract: TOKEN_ADDRESS,
      functionName: 'transfer',
      from: CHAIN_INDEX_0_ACCOUNT,
      to: ADAPTER,
      amount: '1000',
    });

    const profile = readRelayTransactSupportedProfile(placed.relay);
    expect(profile.publicLegContext.publicDepositAmount).toBe('0');
    expect(profile.publicLegContext.publicWithdrawalAmount).toBe(
      PLACED_AMOUNT.toString(),
    );
    expect(placed.relay.proofBytes).toBe(PROOF.toString('hex'));
  });

  it('keeps the trustline inside the one placement transaction the relay pays', async () => {
    const placed = await placementTransaction({
      ...placementInput(PROOF, 9),
      trustline: { assetCode: 'USDC', issuer: ISSUER },
    });
    const transaction = transactionFrom(placed.envelope);

    expect(transaction.source).toBe(RELAY_ACCOUNT);
    expect(transaction.operations.map((operation) => operation.type)).toEqual([
      'createAccount',
      'changeTrust',
      'invokeHostFunction',
    ]);
    expect(trustlineOperation(transaction)).toEqual({
      source: CHAIN_INDEX_0_ACCOUNT,
      code: 'USDC',
      issuer: ISSUER,
    });
    expect('trustlineEnvelope' in placed).toBe(false);

    const setup = transactionFrom(
      placementAccountSetup({
        relayAccount: RELAY_ACCOUNT,
        sourceSequence: '42',
        account: CHAIN_INDEX_0_ACCOUNT,
        assetCode: 'USDC',
        issuer: ISSUER,
        networkPassphrase: NETWORK,
      }),
    );
    expect(setup.source).toBe(RELAY_ACCOUNT);
    expect(setup.fee).toBe('200');
    expect(setup.operations.map((operation) => operation.type)).toEqual([
      'createAccount',
      'changeTrust',
    ]);
    expect(setupOperation(setup, 'createAccount')).toMatchObject({
      destination: CHAIN_INDEX_0_ACCOUNT,
      startingBalance: '2.0000000',
    });
    expect(trustlineOperation(setup)).toEqual({
      source: CHAIN_INDEX_0_ACCOUNT,
      code: 'USDC',
      issuer: ISSUER,
    });
    expect(gSignatureCovers(transaction, setup.hash())).toBe(true);
    const submitted = TransactionBuilder.fromXdr(placed.setup, NETWORK);
    expect(submitted.operations.map((operation) => operation.type)).toEqual([
      'createAccount',
      'changeTrust',
    ]);
    expect(submitted.signatures).toHaveLength(1);
  });
});

function record(marketId: string, lockedRate: string, exitTime: string) {
  return {
    chainIndex: 0,
    account: CHAIN_INDEX_0_ACCOUNT,
    marketId,
    token: TOKEN_ADDRESS,
    principal: '1000',
    lockedRate,
    exitTime,
  };
}

function field(value: number): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes[31] = value;
  return bytes;
}

function utf8(value: string): Buffer {
  return Buffer.from(value, 'utf8');
}

function placementInput(proof: Buffer, stateRoot: number) {
  return {
    spendScalar: SPEND_SCALAR,
    marketId: MARKET,
    tokenContractId: TOKEN,
    publicSignals: publicSignals({ stateRoot, amount: PLACED_AMOUNT }),
    ciphertext: CIPHERTEXT,
    proof,
    amount: PLACED_AMOUNT,
    sqrtPriceLimit: PRICE_FLOOR,
    adapterContractId: ADAPTER,
    token: TOKEN_ADDRESS,
    poolContractId: POOL_ADDRESS,
    relayAccount: RELAY_ACCOUNT,
    networkPassphrase: NETWORK,
    sourceSequence: '42',
    signatureExpirationLedger: 1000,
    kytExpirationLedger: 1000,
    kytSignature: Buffer.alloc(64, 7),
    applicationIdHints: ['1', '1', '0', '0'],
    chainIndex: 0,
  };
}

function publicSignals(input: { stateRoot: number; amount: bigint }): string {
  const body = Buffer.alloc(4 + SIGNAL_COUNT * 32);
  body.writeUInt32BE(SIGNAL_COUNT, 0);
  writeField(body, STATE_ROOT_INDEX, field(input.stateRoot));
  writeField(
    body,
    WITHDRAW_ADDRESS_HI_INDEX,
    Buffer.from(addressField(CHAIN_INDEX_0_ACCOUNT, 0), 'hex'),
  );
  writeField(
    body,
    WITHDRAW_ADDRESS_LO_INDEX,
    Buffer.from(addressField(CHAIN_INDEX_0_ACCOUNT, 16), 'hex'),
  );
  writeField(body, PUBLIC_WITHDRAWAL_INDEX, amountField(input.amount));
  writeField(body, PUBLIC_DEPOSIT_INDEX, amountField(0n));
  return body.toString('hex');
}

function writeField(body: Buffer, index: number, value: Uint8Array): void {
  body.set(value, 4 + index * 32);
}

function amountField(amount: bigint): Buffer {
  const fieldBytes = Buffer.alloc(32);
  fieldBytes.writeBigUInt64BE(amount, 24);
  return fieldBytes;
}

function addressField(account: string, offset: number): string {
  const raw = rawPublicKey(account);
  return `${'00'.repeat(16)}${raw.subarray(offset, offset + 16).toString('hex')}`;
}

function rawPublicKey(account: string): Buffer {
  return Buffer.from(Keypair.fromPublicKey(account).rawPublicKey());
}

function envelopeBytes(envelope: string): Buffer {
  return Buffer.from(envelope, 'base64');
}

function envelopeSource(envelope: string): string {
  return transactionFrom(envelope).source;
}

function trustlineOperation(transaction: Transaction): {
  source: string | undefined;
  code: string;
  issuer: string;
} {
  const operation = transaction.operations.find((item) => item.type === 'changeTrust');
  if (
    !operation ||
    operation.type !== 'changeTrust' ||
    !('isNative' in operation.line) ||
    operation.line.isNative()
  ) {
    throw new Error('Placement transaction has no trustline');
  }
  const issuer = operation.line.getIssuer();
  if (!issuer) {
    throw new Error('Placement transaction has no trustline');
  }
  return {
    source: operation.source,
    code: operation.line.getCode(),
    issuer,
  };
}

function setupOperation(
  transaction: Transaction,
  type: string,
): { destination?: string; startingBalance?: string } {
  const operation = transaction.operations.find((item) => item.type === type);
  if (!operation || operation.type !== 'createAccount') {
    throw new Error('Placement account setup is missing');
  }
  return {
    destination: operation.destination,
    startingBalance: operation.startingBalance,
  };
}

function gSignatureCovers(
  transaction: Transaction,
  hash: Buffer | Uint8Array,
): boolean {
  const signer = Keypair.fromPublicKey(CHAIN_INDEX_0_ACCOUNT);
  return transaction.signatures.some((signature) =>
    signer.verify(hash, signature.signature),
  );
}

function openCall(envelope: string): {
  contract: string;
  functionName: string;
  marketId: Uint8Array;
  amount: bigint;
  floor: bigint;
  hostFunction: Buffer;
  authorization: Buffer;
} {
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
  const invoked = operation.func.invokeContract;
  const args = invoked.args;
  const marketId = args[2];
  const authorization = operation.auth[0]?.rootInvocation.toXdr();
  if (!authorization || !marketId || marketId.type !== 'scvBytes') {
    throw new Error('Placement envelope has no authorization');
  }
  return {
    contract: Address.fromScAddress(invoked.contractAddress).toString(),
    functionName: invoked.functionName.toString(),
    marketId: Uint8Array.from(marketId.bytes.toBytes()),
    amount: BigInt(scValToNative(args[3]!) as string | number | bigint),
    floor: BigInt(scValToNative(args[4]!) as string | number | bigint),
    hostFunction: Buffer.from(operation.func.toXdr()),
    authorization: Buffer.from(authorization),
  };
}

function transferCall(envelope: string): {
  contract: string;
  functionName: string;
  from: string;
  to: string;
  amount: string;
} {
  const transaction = transactionFrom(envelope);
  const operation = transaction.operations.find(
    (item) => item.type === 'invokeHostFunction',
  ) as { auth: xdr.SorobanAuthorizationEntry[] };
  const invocation = operation.auth[0]?.rootInvocation.subInvocations[0];
  if (
    !invocation ||
    invocation.function.type !== 'sorobanAuthorizedFunctionTypeContractFn'
  ) {
    throw new Error('Placement authorization has no transfer');
  }
  const invoked = invocation.function.contractFn;
  const args = invoked.args;
  const amount = args[2];
  if (!amount || amount.type !== 'scvI128') {
    throw new Error('Placement authorization has no transfer');
  }
  return {
    contract: Address.fromScAddress(invoked.contractAddress).toString(),
    functionName: invoked.functionName.toString(),
    from: Address.fromScVal(args[0]!).toString(),
    to: Address.fromScVal(args[1]!).toString(),
    amount: amount.i128.lo.toString(),
  };
}

function transactionFrom(envelope: string): Transaction {
  const transaction = TransactionBuilder.fromXdr(envelope, NETWORK);
  if (!(transaction instanceof Transaction)) {
    throw new TypeError('Expected a classic transaction.');
  }
  return transaction;
}
