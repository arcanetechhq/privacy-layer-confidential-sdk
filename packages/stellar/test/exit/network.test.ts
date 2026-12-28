import { Buffer } from 'buffer';
import {
  Account,
  hash,
  Keypair,
  Networks,
  rpc,
  SorobanDataBuilder,
  StrKey,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ExitNetwork,
  prepareExit,
  signExit,
  type ExitCopy,
  type ExitRequest,
} from '../../src/exit/index.js';

const bytes = (byte: number) => byte.toString(16).padStart(2, '0').repeat(32);
const pair = { x: bytes(1), y: bytes(2) };
const contract = (byte: number) => StrKey.encodeContract(Buffer.alloc(32, byte));
const members = [Keypair.random(), Keypair.random()];
const payerKey = Keypair.random();
const LEDGER = 5000;

const part = (byte: number) => ({
  asset: contract(8),
  amount: '5',
  nullifier: bytes(byte),
  opening: {
    note: { value: bytes(0), asset_hi: bytes(0), asset_lo: bytes(0) },
    leafIndex: byte,
    account: {
      nullifier_key: bytes(3),
      genesis_policy: bytes(4),
      genesis_view: pair,
      members: [pair],
      threshold: 2,
      epoch_commit: bytes(5),
      view: pair,
      state_blind: bytes(6),
    },
  },
});
const copy: ExitCopy = {
  version: 1,
  networkPassphrase: Networks.TESTNET,
  poolContract: contract(7),
  registryContract: contract(6),
  address: Keypair.random().publicKey(),
  members: members.map((member) => member.publicKey()),
  threshold: 2,
  recordNullifier: bytes(9),
  parts: [part(1), part(2)],
  secrets: '',
};

const payer = {
  address: payerKey.publicKey(),
  signTransaction: vi.fn(async (text: string) => {
    const transaction = TransactionBuilder.fromXdr(text, Networks.TESTNET);
    transaction.sign(payerKey);
    return transaction.toXdr();
  }),
};
const refused = (error: string) =>
  ({ error, id: '1', latestLedger: LEDGER, events: [], _parsed: true }) as never;
const accepted = {
  id: '1',
  latestLedger: LEDGER,
  events: [],
  _parsed: true,
  minResourceFee: '100',
  transactionData: new SorobanDataBuilder(),
  result: { auth: [], retval: xdr.ScVal.scvVoid() },
} as never;
const node = rpc.Server.prototype;
const simulateWith = () =>
  vi.spyOn(node, 'simulateTransaction').mockResolvedValue(accepted);

let network: ExitNetwork;
let request: ExitRequest;
let simulate: ReturnType<typeof simulateWith>;

beforeEach(async () => {
  payer.signTransaction.mockClear();
  vi.spyOn(node, 'getLatestLedger').mockResolvedValue({ sequence: LEDGER } as never);
  vi.spyOn(node, 'getAccount').mockImplementation(
    async (address) => new Account(address, '1'),
  );
  vi.spyOn(node, 'sendTransaction').mockImplementation(
    async (transaction) =>
      ({
        status: 'PENDING',
        hash: Buffer.from(transaction.hash()).toString('hex'),
      }) as never,
  );
  vi.spyOn(node, 'getTransaction').mockResolvedValue({ status: 'SUCCESS' } as never);
  simulate = simulateWith();
  network = new ExitNetwork('http://localhost', Networks.TESTNET);
  request = prepareExit({
    copy,
    parts: copy.parts,
    to: Keypair.random().publicKey(),
    signers: copy.members,
    validUntilLedger: await network.ledgerIn(1),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

const signedBy = async (signers: Keypair[]) => {
  let signed = request;
  for (const signer of signers) {
    signed = await signExit(signed, {
      address: signer.publicKey(),
      signAuthEntry: async (preimage) =>
        Buffer.from(signer.sign(hash(Buffer.from(preimage, 'base64')))).toString(
          'base64',
        ),
    });
  }
  return signed;
};

/** The pool knows these nullifiers and is asked about one at a time. */
const usedUp = (...used: number[]) => {
  simulate.mockImplementation(async (question) => {
    const text = Buffer.from(question.toXdr(), 'base64').toString('hex');
    const isUsed = used.some((byte) => text.includes(bytes(byte)));
    const result = { auth: [], retval: xdr.ScVal.scvBool(isUsed) };
    return { ...(accepted as object), result } as never;
  });
};

describe('check of a copy', () => {
  it('tells a closed account from an outdated copy', async () => {
    usedUp();
    expect(await network.checkCopy(copy)).toEqual({
      parts: copy.parts,
      isOutdated: false,
      isClosed: false,
    });
    usedUp(1);
    expect(await network.checkCopy(copy)).toEqual({
      parts: [copy.parts[1]],
      isOutdated: false,
      isClosed: true,
    });
    usedUp(1, 9);
    expect(await network.checkCopy(copy)).toMatchObject({
      isOutdated: true,
      isClosed: false,
    });
  });

  it('believes a copy that was made after the account was closed', async () => {
    usedUp();
    expect(await network.checkCopy({ ...copy, isClosed: true })).toMatchObject({
      parts: copy.parts,
      isClosed: true,
    });
  });
});

describe('sending of an exit', () => {
  it('sends one transaction for each part', async () => {
    const seen: string[] = [];
    const sent = await network.submit(await signedBy(members), payer, (txHash) =>
      seen.push(txHash),
    );
    expect(sent).toHaveLength(2);
    expect(seen).toEqual(sent);
  });

  it('shows nothing to the network until everybody has signed', async () => {
    const signed = await signedBy(members.slice(1));
    await expect(network.submit(signed, payer)).rejects.toMatchObject({
      code: 'signatures_missing',
    });
    expect(simulate).not.toHaveBeenCalled();
  });

  it('does not send expired signatures', async () => {
    const signed = await signedBy(members);
    vi.spyOn(node, 'getLatestLedger').mockResolvedValue({
      sequence: signed.validUntilLedger,
    } as never);
    await expect(network.submit(signed, payer)).rejects.toMatchObject({
      code: 'expired',
    });
    expect(simulate).not.toHaveBeenCalled();
  });

  it('explains a refusal and sends nothing', async () => {
    simulate.mockResolvedValue(refused('HostError: Error(Contract, #10026)\nlog'));
    await expect(network.submit(await signedBy(members), payer)).rejects.toMatchObject({
      code: 'refused',
      message: expect.stringContaining('blocked'),
    });
    expect(payer.signTransaction).not.toHaveBeenCalled();
  });

  it('waits for a busy node and sends each part once', async () => {
    const send = vi.spyOn(node, 'sendTransaction');
    simulate.mockRejectedValueOnce({ code: -32_004, message: 'preflight queue full' });
    expect(await network.submit(await signedBy(members), payer)).toHaveLength(2);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('continues after a part that has left before', async () => {
    const signed = await signedBy(members);
    for (const error of ['Error(Auth, ExistingValue)', 'Error(Contract, #10001)']) {
      simulate.mockResolvedValueOnce(refused(error));
      expect(await network.submit(signed, payer)).toHaveLength(1);
    }
    simulate.mockResolvedValue(refused('Error(Contract, #10001)'));
    await expect(network.submit(signed, payer)).rejects.toMatchObject({
      code: 'nothing_to_withdraw',
    });
  });
});
