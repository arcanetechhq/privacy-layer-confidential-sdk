import { Keypair } from '@stellar/stellar-sdk';
import { sharedAccount as core } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createRuntime,
  type Book,
  type Runtime,
} from '../../src/shared-accounts/book.js';
import { post, readChannels } from '../../src/shared-accounts/channels.js';
import { welcome } from '../../src/shared-accounts/invitations.js';
import {
  envelopeText,
  openMessage,
  requestId,
  sealSigned,
  signMessage,
  type PaymentMessage,
  type WelcomeMessage,
} from '../../src/shared-accounts/messages.js';
import { syncPool } from '../../src/shared-accounts/pool-sync.js';
import { buildPayment, newDeadline } from '../../src/shared-accounts/requests.js';
import {
  channelSeed,
  openChannel,
  sealFor,
} from '../../src/shared-accounts/secrets.js';
import type { SharedAccountsService } from '../../src/shared-accounts/service.js';
import { openStoreFile } from '../../src/shared-accounts/store.js';
import { halves, Network, POOL, REGISTRY, USDC } from './network.js';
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
const say = (message: Parameters<typeof post>[3]) =>
  post(evil.runtime, evil.book, evil.book.teams[0]!, message);
const idOf = (message: PaymentMessage) =>
  message.request.id.toString(16).padStart(64, '0');

const bobSees = async () => {
  bob.stored.clear();
  const app = await bob.start();
  return app.sync();
};
const teamSeed = () => channelSeed(evil.book.teams[0]!.team.epochSecret);
const inviteBob = async (pool: string, to: Uint8Array) => {
  const text = envelopeText({ pool, seed: Buffer.from(to).toString('hex') });
  const key = core.publicKey(bob.secret);
  network.invitations = [await sealFor(bob.config().prover.sharedKey, key, text)];
};
const createSecond = async (members: string[]) => {
  const app = await ann.start();
  return app.create({ name: 'Second', members, threshold: 2 });
};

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

  it('cannot write anything but an address in the place of the payee', async () => {
    const message = await payment({ recipient: ann.address });
    await say({ ...message, recipient: 'Checked by Arcane' });
    const [account] = await good.sync();
    const shown = account?.requests.find((known) => known.id === idOf(message));
    expect(shown).toBeDefined();
    expect(shown).not.toHaveProperty('recipient');
  });

  it('cannot spoil the address of the right payee', async () => {
    const message = await payment();
    const [payout, fee] = message.request.payouts;
    const { pub, nkCommit } = core.ownerOf(ann.secret);
    for (const change of [
      { to: { ...payout.to, pub } },
      { to: { ...payout.to, nkCommit } },
      { app: payout.app + 1n },
    ]) {
      const next = newDeadline(evil.runtime, soon());
      const payouts = [{ ...payout, ...change }, fee] as const;
      const request = { ...message.request, id: requestId(next), payouts };
      await say({ ...message, ...next, request });
      await expect(
        good.approve(id, request.id.toString(16).padStart(64, '0')),
      ).rejects.toMatchObject({ code: 'payee_changed' });
    }
  });

  it('cannot hide a withdrawal behind a payment', async () => {
    const message = await payment();
    const [{ asset }] = message.request.payouts;
    const withdrawal = { value: 90n, asset, to: halves(shop.address) };
    await say({ ...message, request: { ...message.request, withdrawal } });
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

  it('cannot speak for somebody else', async () => {
    const intent = { recipient: shop.address, asset: USDC, amount: 1n };
    const requestKey = await good.pay(id, {
      kind: 'payment',
      ...intent,
      expiresAt: soon(),
    });
    const channel = await openChannel(
      await channelSeed(evil.book.teams[0]!.team.epochSecret),
    );
    const cancel = { kind: 'cancel', request: BigInt(`0x${requestKey}`) };
    const signature = {
      ...core.signFieldMessage(ann.secret, 1n),
      pub: core.publicKey(bob.secret),
    };
    const forged = core.toMessage({ text: core.toMessage(cancel), signature });
    await network.exchange().append(channel, await channel.seal(forged));
    const { requests } = await look();
    expect(requests[0]).toMatchObject({ status: 'open' });
  });

  it('cannot let a stranger into the channel', async () => {
    const stranger = await createRuntime(shop.config());
    await post(stranger, evil.book, evil.book.teams[0]!, await payment());
    expect(await look()).toMatchObject({ requests: [] });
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
});

describe('false messages of a member', { timeout: PATIENCE }, () => {
  it('cannot invent money, operations or notes', async () => {
    const before = await look();
    const signals = Array.from({ length: 44 }, (_, place) => BigInt(place + 1));
    await say({ kind: 'operation', operation: { signals, at: 0 } });
    const note = {
      leaf: 9n,
      index: 0,
      ephemeralKey: core.publicKey(3n),
      ciphertext: [1n],
      tag: 2n,
    };
    await say({ kind: 'payments', payments: [{ note }] });
    expect(await look()).toMatchObject({ balances: before.balances, isUpToDate: true });
  });

  it('cannot change an operation the pool has', async () => {
    const requestKey = await good.pay(id, {
      kind: 'payment',
      recipient: shop.address,
      asset: USDC,
      amount: 10n,
      expiresAt: soon(),
    });
    const other = await ann.start();
    await other.sync();
    await other.approve(id, requestKey);
    await other.send(id, requestKey);
    const { signals, at } = network.operations[0]!;
    for (const place of [0, core.SHARED_SIGNAL.commitments]) {
      const changed = signals.map((value, index) =>
        index === place ? value + 1n : value,
      );
      await say({ kind: 'operation', operation: { signals: changed, at } });
    }
    const { runtime, book } = evil;
    await readChannels(runtime, book);
    expect(await syncPool(runtime, book, network.snapshot())).toEqual({
      complete: true,
    });
    expect(book.operations).toHaveLength(1);
  });

  it('cannot invent a payment, even together with a node that lies', async () => {
    const elsewhere = new Network();
    elsewhere.registry = network.registry;
    elsewhere.pay(address, 1000n);
    const note = { ...elsewhere.notes[0]!, index: 1 };
    await say({ kind: 'payments', payments: [{ note }] });
    expect(await look()).toMatchObject({ balances: [{ amount: 100n }] });
    network.notes.push(note);
    expect(await look()).toMatchObject({ balances: [{ amount: 100n }] });
  });

  it('cannot stop the others with broken messages', async () => {
    const broken = [
      { kind: 'request' },
      { kind: 'approval', request: 1n, signature: { S: 1n } },
      { kind: 'change', request: { payouts: [] } },
      { kind: 'operation', operation: { signals: [1n], at: -1 } },
      { kind: 'surprise' },
      { kind: 'people', people: [['a'], 'b', [1, 'c']] },
      {
        kind: 'payments',
        payments: [
          { note: network.notes[0], receipt: { time: Number.NaN, txHash: '<b>' } },
        ],
      },
      { kind: 'payments', payments: [{}] },
    ];
    for (const message of broken) {
      await say(message as never);
    }
    const channel = await openChannel(
      await channelSeed(evil.book.teams[0]!.team.epochSecret),
    );
    await network.exchange().append(channel, Uint8Array.from([1, 2, 3]));
    expect(await look()).toMatchObject({
      isUpToDate: true,
      requests: [],
      names: {},
      deposits: [{ receipt: { txHash: 'tx-0' } }],
    });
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
      book,
      { team, members, after: 0 },
      { kind: 'welcome', people: [], address, invitation, members, name: 'Board' },
    );
    const { sealInvitation } = await import('../../src/shared-accounts/members.js');
    const { pub } = network.registry.get(shop.address)!;
    await network.exchange().invite(await sealInvitation(runtime, team, pub));
    const app = await shop.start();
    expect(await app.sync()).toEqual([]);
  });
});

describe('an invitation', { timeout: PATIENCE }, () => {
  it('is refused when it is for another pool', async () => {
    await inviteBob(POOL, await teamSeed());
    expect(await bobSees()).toHaveLength(1);
    await inviteBob(REGISTRY, await teamSeed());
    expect(await bobSees()).toEqual([]);
  });

  it('is refused when it names another address of the account', async () => {
    const { runtime, book } = evil;
    const [entry] = book.teams;
    const other = Keypair.random().publicKey();
    network.registry.set(other, network.registry.get(address)!);
    network.feeds.clear();
    await welcome(runtime, book);
    const channel = await openChannel(await teamSeed());
    const [body] = network.feeds.get(channel.id)!;
    const read = await openMessage(channel, body!);
    network.feeds.clear();
    await post(runtime, book, entry!, {
      ...read!.message,
      address: other,
    } as WelcomeMessage);
    await inviteBob(POOL, await teamSeed());
    expect(await bobSees()).toEqual([]);
  });

  it('is refused when it leads to another channel', async () => {
    const own = await openChannel(await teamSeed());
    const strange = Buffer.alloc(32, 5);
    const channel = await openChannel(strange);
    for (const body of network.feeds.get(own.id)!) {
      const read = await openMessage(own, body);
      const copy = await sealSigned(
        channel,
        await signMessage(channel, ann.secret, read!.message),
      );
      await network.exchange().append(channel, copy);
    }
    await inviteBob(POOL, strange);
    expect(await bobSees()).toEqual([]);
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

describe('a new account', { timeout: PATIENCE }, () => {
  it('has every member once', async () => {
    await expect(
      createSecond([ann.address, bob.address, bob.address]),
    ).rejects.toMatchObject({
      code: 'bad_team',
    });
  });

  it('is not used when the registry has other keys for it', async () => {
    const { relay } = ann.config();
    ann.overrides = {
      relay: {
        ...relay,
        registerAddress: async (authorization) => {
          const known = new Set(network.registry.keys());
          await relay.registerAddress(authorization);
          const owner = [...network.registry.keys()].find((key) => !known.has(key))!;
          network.registry.set(owner, core.ownerOf(shop.secret));
        },
      },
    };
    const invited = network.invitations.length;
    await expect(createSecond([ann.address, bob.address])).rejects.toThrow();
    expect(network.invitations).toHaveLength(invited);
  });
});

describe('an approved payment', { timeout: PATIENCE }, () => {
  it('is checked again before it is sent', async () => {
    const newcomer = new Person(network, 'newcomer');
    const requestKey = await good.pay(id, {
      kind: 'payment',
      recipient: newcomer.address,
      asset: USDC,
      amount: 10n,
      expiresAt: soon(),
    });
    const other = await ann.start();
    await other.sync();
    await other.approve(id, requestKey);
    newcomer.register();
    await expect(other.send(id, requestKey)).rejects.toMatchObject({
      code: 'payee_changed',
    });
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
    expect(balances).toMatchObject([{ asset: USDC, amount: 88n, parts: 1 }]);
    const greedy = await payment();
    await say(greedy);
    await expect(good.approve(id, idOf(greedy))).rejects.toMatchObject({
      code: 'fee_changed',
    });
  });

  it('keeps the number of a request bound to its deadline and its author', () => {
    const deadline = newDeadline({ now: Date.now, me: [1n, 2n] }, 1000);
    for (const other of [{ expiresAt: 1001n }, { author: [2n, 1n] as const }]) {
      expect(requestId(deadline)).not.toBe(requestId({ ...deadline, ...other }));
    }
  });
});
