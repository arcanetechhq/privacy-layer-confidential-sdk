import { beforeEach, describe, expect, it } from 'vitest';
import { readExitCopy } from '../../src/exit/index.js';
import {
  SharedAccountExchangeError,
  type SharedAccountExchange,
} from '../../src/shared-accounts/exchange.js';
import type { SharedAccountsService } from '../../src/shared-accounts/service.js';
import { Network, USDC } from './network.js';
import { Person, soon } from './person.js';

const PATIENCE = 180_000;
const PASSWORD = 'four plain words';

let network: Network;
let ann: Person;
let bob: Person;
let annApp: SharedAccountsService;
let bobApp: SharedAccountsService;
let id: string;
let address: string;

const feed = () => Math.max(...[...network.feeds.values()].map(({ length }) => length));
const pay = () =>
  annApp.pay(id, {
    kind: 'payment',
    recipient: bob.address,
    asset: USDC,
    amount: 10n,
    expiresAt: soon(),
  });

beforeEach(async () => {
  network = new Network();
  ann = new Person(network, 'ann').register();
  bob = new Person(network, 'bob').register();
  annApp = await ann.start();
  bobApp = await bob.start();
  const members = [ann.address, bob.address];
  ({ id, address } = await annApp.create({ name: 'Board', members, threshold: 2 }));
  await bobApp.sync();
}, PATIENCE);

describe('a busy account', { timeout: PATIENCE }, () => {
  it('tells about many small payments in a few messages', async () => {
    for (let count = 0; count < 120; count += 1) {
      network.pay(address, 1n);
    }
    await annApp.sync();
    const before = feed();
    await bobApp.sync();
    expect(feed()).toBe(before);
    expect(before).toBeLessThan(8);
    const sizes = [...network.feeds.values()].flat().map(({ length }) => length);
    // The exchange takes 262 144 bytes.
    expect(Math.max(...sizes)).toBeLessThan(131_072);
    network.forget();
    const later = await bob.start();
    const [account] = await later.sync();
    expect(account).toMatchObject({ balances: [{ amount: 120n, parts: 120 }] });
    expect(account!.deposits.every(({ receipt }) => receipt)).toBe(true);
  });

  it('can still be read when the exchange takes no more messages', async () => {
    const full: SharedAccountExchange = {
      ...network.exchange(),
      append: () => Promise.reject(new SharedAccountExchangeError('feed_full', 507)),
    };
    ann.overrides = { exchange: full };
    annApp = await ann.start();
    network.pay(address, 100n);
    const [account] = await annApp.sync();
    expect(account).toMatchObject({ isUpToDate: true, balances: [{ amount: 100n }] });
    const requestId = await pay();
    const [later] = await annApp.list();
    expect(later!.requests).toMatchObject([{ id: requestId, isUnsent: true }]);
  });
});

describe('a downloaded copy', { timeout: PATIENCE }, () => {
  it('is called old after an operation or a payment, and never before', async () => {
    const oldCopy = async () => {
      const [account] = await annApp.sync();
      return account!.oldCopy;
    };
    network.pay(address, 100n);
    expect(await oldCopy()).toBeUndefined();
    await annApp.exportCopy(id, PASSWORD);
    expect(await oldCopy()).toBeUndefined();
    network.pay(address, 5n);
    expect(await oldCopy()).toBe('lacks_money');
    const old = await readExitCopy(await annApp.exportCopy(id, PASSWORD), PASSWORD);
    expect(await oldCopy()).toBeUndefined();
    const requestId = await pay();
    await bobApp.approve(id, requestId);
    await bobApp.send(id, requestId);
    expect(await oldCopy()).toBe('behind');
    expect(network.spent.has(BigInt(`0x${old.recordNullifier}`))).toBe(true);
  });
});

describe('the number of an account', { timeout: PATIENCE }, () => {
  it('is the same for the team and is not in the public registry', async () => {
    const [theirs] = await bobApp.sync();
    expect(theirs!.id).toBe(id);
    const known = [...network.registry.values()].flatMap(({ pub, nkCommit }) => [
      ...pub,
      nkCommit,
    ]);
    expect(known).not.toContain(BigInt(`0x${id}`));
  });
});
