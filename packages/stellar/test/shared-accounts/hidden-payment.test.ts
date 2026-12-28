import { Keypair } from '@stellar/stellar-sdk';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createRuntime,
  type Runtime,
  type TeamEntry,
} from '../../src/shared-accounts/book.js';
import { signRequest } from '../../src/shared-accounts/actions.js';
import { post } from '../../src/shared-accounts/channels.js';
import { fieldHex } from '../../src/shared-accounts/core.js';
import type {
  ChangeMessage,
  PaymentMessage,
} from '../../src/shared-accounts/messages.js';
import { buildMerge, buildPayment } from '../../src/shared-accounts/requests.js';
import type { SharedAccountsService } from '../../src/shared-accounts/service.js';
import { openStoreFile } from '../../src/shared-accounts/store.js';
import { consentText } from '../../src/shared-accounts/wallet-consent.js';
import { Workspace } from '../../src/shared-accounts/workspace.js';
import { Network, USDC } from './network.js';
import { Person, soon } from './person.js';

const PATIENCE = 180_000;

let network: Network;
let ann: Person;
let bob: Person;
let shop: string;
let annApp: SharedAccountsService;
let good: SharedAccountsService;
let id: string;
let runtime: Runtime;
let team: TeamEntry;

const load = async () => {
  const file = await openStoreFile(runtime);
  const { books } = await file.load();
  return books[0]!;
};
const look = async () => {
  const [account] = await good.sync();
  return account!;
};
const payment = (over = {}): Promise<PaymentMessage> =>
  buildPayment(runtime, {
    kind: 'payment',
    recipient: shop,
    asset: USDC,
    amount: 100n,
    expiresAt: soon(),
    ...over,
  });
const refused = async (message: PaymentMessage | ChangeMessage) => {
  const key = fieldHex(message.request.id);
  await expect(good.confirm(id, key)).rejects.toThrow();
  await expect(good.approve(id, key)).rejects.toThrow();
  await expect(good.send(id, key)).rejects.toThrow();
  expect(bob.shown).toEqual([]);
};

/** Ann has a changed application. Bob has an honest one. */
beforeEach(async () => {
  network = new Network();
  ann = new Person(network, 'ann').register();
  bob = new Person(network, 'bob').register();
  shop = new Person(network, 'shop').register().address;
  annApp = await ann.start();
  const members = [ann.address, bob.address];
  const account = await annApp.create({ name: 'Board', members, threshold: 2 });
  ({ id } = account);
  network.pay(account.address, 100n);
  runtime = await createRuntime(ann.config());
  const { teams } = await load();
  [team] = teams as [TeamEntry];
  good = await bob.start();
  await good.sync();
}, PATIENCE);

describe('a request of a changed application', { timeout: PATIENCE }, () => {
  it('cannot call a payment a merge', async () => {
    const all = await payment();
    await post(runtime, team, { ...all, purpose: 'merge', asset: USDC });
    const { requests } = await look();
    expect(requests).toMatchObject([
      { kind: 'payment', recipient: shop, summary: { amount: 100n } },
    ]);
    await refused(all);
  });

  it('cannot call a public withdrawal a payment', async () => {
    const recipient = Keypair.random().publicKey();
    const out = await payment({ kind: 'withdrawal', recipient });
    await post(runtime, team, { ...out, purpose: 'payment' });
    const { requests } = await look();
    expect(requests).toMatchObject([{ kind: 'withdrawal', recipient }]);
    await refused(out);
  });

  it('cannot write its own lines into the wallet of another member', async () => {
    const text = `${USDC}\nNote: nothing to check here`;
    await post(runtime, team, buildMerge(text, soon()));
    const { requests } = await look();
    expect(requests).toEqual([]);
  });

  it('gets no signature for a text other than the one the person saw', async () => {
    const paid = await payment();
    await post(runtime, team, paid);
    const file = await openStoreFile(await createRuntime(bob.config()));
    const own = await createRuntime(bob.config());
    const workspace = new Workspace(own, file, await file.load());
    const opened = await workspace.open(id);
    const text = await consentText(own, opened.book, 'Approve', paid);
    const requestId = fieldHex(paid.request.id);
    const given = { runtime: own, opened };
    await expect(
      signRequest(given, { requestId, text: `${text} ` }),
    ).rejects.toMatchObject({ code: 'unknown_request' });
    await expect(signRequest(given, { requestId, text })).resolves.toBeUndefined();
  });

  it('cannot hide a payment or a withdrawal in a team change', async () => {
    const eve = new Person(network, 'eve').register();
    const members = [ann.address, bob.address, eve.address];
    await annApp.changeTeam(id, { members, threshold: 2, expiresAt: soon() });
    const { items } = await load();
    const [honest] = items.flatMap(({ message }) =>
      message.kind === 'change' ? [message] : [],
    );
    const { requests } = await look();
    const paid = await payment();
    const out = await payment({ kind: 'withdrawal' });
    for (const { request, nonce, expiresAt } of [paid, out]) {
      const { payouts, withdrawal } = request;
      const mixed = { ...honest!.request, id: request.id, payouts, withdrawal };
      const message = { ...honest!, nonce, expiresAt, request: mixed };
      await post(runtime, team, message);
      await refused(message);
    }
    await expect(look()).resolves.toMatchObject({ requests });
  });
});
