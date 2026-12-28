import { Keypair } from '@stellar/stellar-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRuntime } from '../../src/shared-accounts/book.js';
import { post } from '../../src/shared-accounts/channels.js';
import { fieldHex } from '../../src/shared-accounts/core.js';
import { buildPayment } from '../../src/shared-accounts/requests.js';
import type { SharedAccountsService } from '../../src/shared-accounts/service.js';
import { openStoreFile } from '../../src/shared-accounts/store.js';
import { EURC, Network, USDC } from './network.js';
import { Person, soon } from './person.js';

const PATIENCE = 180_000;
const AMOUNT = 12_005_000_000n;
const TESTNET = 'Test SDF Network ; September 2015';

let network: Network;
let ann: Person;
let bob: Person;
let shop: string;
let annApp: SharedAccountsService;
let bobApp: SharedAccountsService;
let id: string;
let address: string;

const requestsOf = async (app: SharedAccountsService) => {
  const [account] = await app.sync();
  return account!.requests;
};
const intent = (over = {}) => ({
  kind: 'payment' as const,
  recipient: shop,
  asset: USDC,
  amount: AMOUNT,
  expiresAt: soon(),
  comment: 'rent\nRecipient: somebody else',
  ...over,
});
const lastText = (person: Person) => person.shown.at(-1)!.split('\n');
const messages = () =>
  [...network.feeds.values()].reduce((sum, feed) => sum + feed.length, 0);
/** The wallet of this person answers differently from now on. */
const answer = async (
  person: Person,
  signMessage: (message: string) => Promise<string>,
) => {
  person.overrides = { signMessage };
  return person.start();
};
const refuse = () => Promise.reject(new Error('The user rejected this request.'));
const signWith = (wallet: Keypair) => async (message: string) =>
  Buffer.from(wallet.signMessage(message)).toString('base64');

beforeEach(async () => {
  network = new Network();
  ann = new Person(network, 'ann').register();
  bob = new Person(network, 'bob').register();
  shop = new Person(network, 'shop').register().address;
  annApp = await ann.start();
  bobApp = await bob.start();
  const members = [ann.address, bob.address];
  ({ id, address } = await annApp.create({ name: 'Board', members, threshold: 2 }));
  network.pay(address, 2n * AMOUNT);
  await bobApp.sync();
}, PATIENCE);

describe('the wallet of a member', { timeout: PATIENCE }, () => {
  it('shows the whole payment to the author and to everybody who approves', async () => {
    const expiresAt = soon();
    const requestId = await annApp.pay(id, intent({ expiresAt }));
    const text = [
      'Arcane multisig',
      'Action: Approve a private payment',
      'Amount: 1200.5 USDC',
      'Fee: 0 USDC',
      `Asset: ${USDC}`,
      `Recipient: ${shop}`,
      `Account: ${address}`,
      `Request: ${requestId}`,
      `Valid until: ${new Date(expiresAt).toISOString()}`,
      `Network: ${TESTNET}`,
    ].join('\n');
    expect(ann.shown).toEqual([text]);
    await bobApp.approve(id, requestId);
    expect(bob.shown).toEqual([text]);
    await bobApp.send(id, requestId);
    expect(bob.shown).toHaveLength(1);
  });

  it('shows a public withdrawal and an unknown token as they are', async () => {
    network.pay(address, 70n, { asset: EURC });
    const recipient = Keypair.random().publicKey();
    await annApp.pay(
      id,
      intent({ kind: 'withdrawal', asset: EURC, amount: 70n, recipient }),
    );
    expect(lastText(ann)).toEqual(
      expect.arrayContaining([
        'Action: Approve a public withdrawal',
        'Amount: 70 (smallest units)',
        `Asset: ${EURC}`,
        `Recipient: ${recipient}`,
      ]),
    );
  });

  it('shows the next team to its author, to a newcomer, and to those who approve', async () => {
    const eve = new Person(network, 'eve').register();
    const members = [ann.address, bob.address, eve.address];
    const requestId = await annApp.changeTeam(id, {
      members,
      threshold: 2,
      expiresAt: soon(),
    });
    const team = [
      'Approvals needed: 2 of 3',
      ...members.map((member, place) => `Member ${place + 1}: ${member}`),
    ];
    expect(ann.shown).toHaveLength(1);
    expect(lastText(ann).slice(1, 6)).toEqual(['Action: Propose a new team', ...team]);
    const eveApp = await eve.start();
    await eveApp.sync();
    await eveApp.confirm(id, requestId);
    expect(lastText(eve).slice(1, 6)).toEqual(['Action: Confirm a new team', ...team]);
    await bobApp.confirm(id, requestId);
    await bobApp.approve(id, requestId);
    expect(lastText(bob).slice(1, 6)).toEqual(['Action: Approve a new team', ...team]);
  });

  it('stops everything when the person refuses', async () => {
    const requestId = await annApp.pay(id, intent());
    const before = messages();
    const declined = { code: 'wallet_declined' };
    const bobRefuses = await answer(bob, refuse);
    await expect(bobRefuses.approve(id, requestId)).rejects.toMatchObject(declined);
    const annRefuses = await answer(ann, refuse);
    await expect(annRefuses.cancel(id, requestId)).rejects.toMatchObject(declined);
    await expect(annRefuses.pay(id, intent())).rejects.toMatchObject(declined);
    const members = [ann.address, bob.address, shop];
    await expect(
      annRefuses.changeTeam(id, { members, threshold: 2, expiresAt: soon() }),
    ).rejects.toMatchObject(declined);
    expect(messages()).toBe(before);
    const requests = await requestsOf(await answer(bob, signWith(bob.wallet)));
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      status: 'open',
      approvedBy: [ann.address],
      canApprove: true,
    });
  });

  it('stops everything when another address answers, or the text was not signed', async () => {
    const requestId = await annApp.pay(id, intent());
    const before = messages();
    const wrong = { code: 'wrong_wallet' };
    const other = await answer(bob, signWith(Keypair.random()));
    await expect(other.approve(id, requestId)).rejects.toMatchObject(wrong);
    const sign = signWith(bob.wallet);
    const altered = await answer(bob, (message) => sign(`${message} `));
    await expect(altered.approve(id, requestId)).rejects.toMatchObject(wrong);
    const empty = await answer(bob, async () => '');
    await expect(empty.approve(id, requestId)).rejects.toMatchObject(wrong);
    expect(messages()).toBe(before);
  });

  it('cancels a request only after a yes', async () => {
    const requestId = await annApp.pay(id, intent());
    await annApp.cancel(id, requestId);
    expect(lastText(ann)[1]).toBe('Action: Cancel a private payment');
    const [request] = await requestsOf(bobApp);
    expect(request).toMatchObject({ status: 'cancelled' });
  });

  it('shows a payment although its author calls it joining parts', async () => {
    const runtime = await createRuntime(ann.config());
    const file = await openStoreFile(runtime);
    const { books } = await file.load();
    const message = await buildPayment(runtime, intent());
    await post(runtime, books[0]!.teams[0]!, { ...message, purpose: 'merge' });
    await bobApp.approve(id, fieldHex(message.request.id));
    expect(lastText(bob).slice(1, 3)).toEqual([
      'Action: Approve a private payment',
      'Amount: 1200.5 USDC',
    ]);
  });

  it('does not sign a request that was closed while the person was reading', async () => {
    const requestId = await annApp.pay(id, intent());
    const sign = signWith(bob.wallet);
    const wallet = vi.fn(async (message: string) => {
      await annApp.cancel(id, requestId);
      return sign(message);
    });
    const slow = await answer(bob, wallet);
    await expect(slow.approve(id, requestId)).rejects.toMatchObject({
      code: 'request_not_open',
    });
    expect(wallet).toHaveBeenCalledOnce();
  });
});
