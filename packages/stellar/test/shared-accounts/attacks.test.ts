import { Keypair } from '@stellar/stellar-sdk';
import { sharedAccount as core } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createRuntime,
  type Book,
  type Runtime,
} from '../../src/shared-accounts/book.js';
import { post } from '../../src/shared-accounts/channels.js';
import { requestId, type PaymentMessage } from '../../src/shared-accounts/messages.js';
import { buildPayment, newDeadline } from '../../src/shared-accounts/requests.js';
import {
  channelSeed,
  openChannel,
  sealFor,
} from '../../src/shared-accounts/secrets.js';
import type { SharedAccountsService } from '../../src/shared-accounts/service.js';
import { openStoreFile } from '../../src/shared-accounts/store.js';
import { halves, Network, USDC } from './network.js';
import { Person, soon } from './person.js';

const PATIENCE = 180_000;

let network: Network;
let ann: Person;
let bob: Person;
let shop: Person;
let good: SharedAccountsService;
let id: string;
let address: string;
/** What a member with a changed application has in hand. */
let evil: { runtime: Runtime; book: Book };

const look = async () => {
  const views = await good.sync();
  return views.find((account) => account.id === id)!;
};
const payment = (over = {}) =>
  buildPayment(evil.runtime, {
    kind: 'payment',
    recipient: shop.address,
    asset: USDC,
    amount: 10n,
    expiresAt: soon(),
    ...over,
  });
const say = (message: Parameters<typeof post>[2]) =>
  post(evil.runtime, evil.book.teams[0]!, message);
const idOf = (message: PaymentMessage) =>
  message.request.id.toString(16).padStart(64, '0');

beforeEach(async () => {
  network = new Network();
  ann = new Person(network, 'ann').register();
  bob = new Person(network, 'bob').register();
  shop = new Person(network, 'shop').register();
  const app = await ann.start();
  const account = await app.create({
    name: 'Board',
    members: [ann.address, bob.address],
    threshold: 2,
  });
  ({ id, address } = account);
  network.pay(address, 100n);
  const runtime = await createRuntime(ann.config());
  const file = await openStoreFile(runtime);
  const store = await file.load();
  evil = { runtime, book: store.books[0]! };
  good = await bob.start();
  await good.sync();
}, PATIENCE);

describe('a member with a changed application', { timeout: PATIENCE }, () => {
  it('cannot show one payee and pay another', async () => {
    const message = await payment({ recipient: ann.address });
    await say({ ...message, recipient: shop.address });
    await expect(good.approve(id, idOf(message))).rejects.toMatchObject({
      code: 'payee_changed',
    });
  });

  it('cannot hide a payee of a withdrawal or of an escrow payment', async () => {
    const stranger = Keypair.random().publicKey();
    for (const kind of ['withdrawal', 'payment']) {
      const message = await payment({ kind, recipient: stranger });
      await say({ ...message, recipient: Keypair.random().publicKey() });
      await expect(good.approve(id, idOf(message))).rejects.toMatchObject({
        code: 'payee_changed',
      });
    }
  });

  it('cannot send money of a registered payee to escrow', async () => {
    const message = await payment();
    const escrow = { nonce: 5n, to: halves(shop.address) };
    const [payout, fee] = message.request.payouts;
    const request = {
      ...message.request,
      payouts: [{ ...payout, to: core.escrowOwner(escrow), escrow }, fee] as const,
    };
    await say({ ...message, request });
    await expect(good.approve(id, idOf(message))).rejects.toMatchObject({
      code: 'payee_changed',
    });
  });

  it('cannot add a second payee in the place of the fee', async () => {
    const message = await payment();
    const [payout] = message.request.payouts;
    const second = { ...payout, to: core.ownerOf(ann.secret), value: 90n };
    await say({
      ...message,
      request: { ...message.request, payouts: [payout, second] },
    });
    await expect(good.approve(id, idOf(message))).rejects.toMatchObject({
      code: 'fee_changed',
    });
  });

  it('cannot call a payment a merge', async () => {
    const message = await payment({ recipient: ann.address });
    const { kind, request, nonce, expiresAt } = message;
    await say({ kind, request, nonce, expiresAt, purpose: 'merge', asset: USDC });
    await expect(good.approve(id, idOf(message))).rejects.toMatchObject({
      code: 'payee_changed',
    });
  });

  it('cannot move the deadline or use an old request', async () => {
    const late = await payment({ expiresAt: Date.now() - 1 });
    await say(late);
    const moved = await payment();
    await say({ ...moved, expiresAt: moved.expiresAt + 1000n });
    const { requests } = await look();
    expect(requests.map(({ status }) => status)).toEqual(['expired', 'invalid']);
    for (const message of [late, moved]) {
      await expect(good.approve(id, idOf(message))).rejects.toMatchObject({
        code: 'request_not_open',
      });
    }
  });

  it('cannot cancel the request of somebody else', async () => {
    const requestKey = await good.pay(id, {
      kind: 'payment',
      recipient: shop.address,
      asset: USDC,
      amount: 1n,
      expiresAt: soon(),
    });
    await say({ kind: 'cancel', request: BigInt(`0x${requestKey}`) });
    const before = await look();
    expect(before.requests[0]).toMatchObject({ status: 'open' });
    await good.cancel(id, requestKey);
    const after = await look();
    expect(after.requests[0]).toMatchObject({ status: 'cancelled' });
  });

  it('cannot count twice or approve for somebody else', async () => {
    const message = await payment();
    const { account } = evil.book;
    const own = core.approvePayment(account, message.request, ann.secret);
    const stranger = core.approvePayment(account, message.request, shop.secret);
    await say(message);
    for (const signature of [
      own,
      own,
      stranger,
      { ...own, pub: core.publicKey(bob.secret) },
    ]) {
      await say({ kind: 'approval', request: message.request.id, signature });
    }
    const {
      requests: [request],
    } = await look();
    expect(request).toMatchObject({ approvedBy: [ann.address], canSend: false });
  });

  it('cannot invent money, operations or notes', async () => {
    const before = await look();
    const signals = Array.from({ length: 44 }, (_, place) => BigInt(place + 1));
    await say({ kind: 'operation', operation: { signals, at: 0 } });
    await say({
      kind: 'incoming',
      note: {
        leaf: 9n,
        index: 0,
        ephemeralKey: core.publicKey(3n),
        ciphertext: [1n],
        tag: 2n,
      },
    });
    expect(await look()).toMatchObject({ balances: before.balances, isUpToDate: true });
  });

  it('cannot stop the others with broken messages', async () => {
    const broken = [
      { kind: 'request' },
      { kind: 'approval', request: 1n, signature: { S: 1n } },
      { kind: 'change', request: { payouts: [] } },
      { kind: 'operation', operation: { signals: [1n], at: -1 } },
      { kind: 'surprise' },
    ];
    for (const message of broken) {
      await say(message as never);
    }
    const channel = await openChannel(
      await channelSeed(evil.book.teams[0]!.team.epochSecret),
    );
    await network.exchange().append(channel, Uint8Array.from([1, 2, 3]));
    expect(await look()).toMatchObject({ isUpToDate: true, requests: [] });
  });

  it('cannot invite to a changed account', async () => {
    const { runtime, book } = evil;
    const members = [ann.address, shop.address];
    const pubs = [ann, shop].map((person) => core.publicKey(person.secret));
    const team = core.openTeam(pubs, 2);
    const { account } = book;
    const invitation = {
      nk: account.nk,
      pool: runtime.pool,
      pubs,
      threshold: 2n,
      epochSecret: team.epochSecret,
      viewSk: team.viewSk,
    };
    await post(
      runtime,
      { team, members, after: 0 },
      { kind: 'welcome', address, invitation, members, name: 'Board' },
    );
    const { invite } = await import('../../src/shared-accounts/members.js');
    await invite(runtime, team, [network.registry.get(shop.address)!]);
    const app = await shop.start();
    expect(await app.sync()).toEqual([]);
  });
});

describe('other people', { timeout: PATIENCE }, () => {
  it('cannot stop anybody with false invitations', async () => {
    const { sharedKey } = bob.config().prover;
    const exchange = network.exchange();
    await exchange.invite(Uint8Array.from([1, 2, 3]));
    await exchange.invite(new Uint8Array(400).fill(7));
    await exchange.invite(await sealFor(sharedKey, core.publicKey(bob.secret), 'no'));
    expect(await look()).toMatchObject({ isUpToDate: true });
  });

  it('are shown when they made a payment nobody can spend', async () => {
    network.pay(address, 5n, { damaged: true });
    expect(await look()).toMatchObject({
      unreadablePayments: 1,
      balances: [{ asset: USDC, amount: 100n, parts: 1 }],
    });
  });

  it('cannot read the stored accounts', async () => {
    const [text] = bob.stored.values();
    expect(text).not.toContain('Board');
    shop.stored = bob.stored;
    const app = await shop.start();
    expect(await app.list()).toEqual([]);
  });
});

describe('a fee', { timeout: PATIENCE }, () => {
  it('is paid with the request and refused when it is another one', async () => {
    const collector = shop.address;
    const quoteFee = () => Promise.resolve({ amount: 2n, collector });
    ann.overrides = { quoteFee };
    bob.overrides = { quoteFee };
    const first = await ann.start();
    good = await bob.start();
    const requestKey = await first.pay(id, {
      kind: 'withdrawal',
      recipient: Keypair.random().publicKey(),
      asset: USDC,
      amount: 10n,
      expiresAt: soon(),
    });
    await good.approve(id, requestKey);
    await good.send(id, requestKey);
    const { balances } = await look();
    expect(balances).toEqual([{ asset: USDC, amount: 88n, parts: 1 }]);
    const greedy = await payment();
    await say(greedy);
    await expect(good.approve(id, idOf(greedy))).rejects.toMatchObject({
      code: 'fee_changed',
    });
  });

  it('keeps the number of a request bound to its deadline', () => {
    const deadline = newDeadline(1000);
    expect(requestId(deadline)).not.toBe(requestId({ ...deadline, expiresAt: 1001n }));
  });
});
