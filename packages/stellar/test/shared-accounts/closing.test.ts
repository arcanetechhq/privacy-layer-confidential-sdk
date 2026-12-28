import { Keypair } from '@stellar/stellar-sdk';
import { beforeEach, describe, expect, it } from 'vitest';
import { readExitCopy } from '../../src/exit/index.js';
import type { SharedAccountsService } from '../../src/shared-accounts/service.js';
import { Network, USDC } from './network.js';
import { Person, soon } from './person.js';

const PATIENCE = 180_000;
const PASSWORD = 'four random words here';
const SHOP = Keypair.random().publicKey();

let network: Network;
let people: Person[];
let apps: SharedAccountsService[];
let id: string;
let address: string;

const view = async (app: SharedAccountsService) => {
  const views = await app.sync();
  return views.find((account) => account.id === id)!;
};
const pay = (app: SharedAccountsService, amount: bigint) =>
  app.pay(id, {
    kind: 'withdrawal',
    recipient: SHOP,
    asset: USDC,
    amount,
    expiresAt: soon(),
  });
const openCopy = async (app: SharedAccountsService) =>
  readExitCopy(await app.exportCopy(id, PASSWORD), PASSWORD);
/** The members withdraw one part with a copy and their wallets. */
async function exitPart(app: SharedAccountsService, amount: string): Promise<void> {
  const { parts } = await openCopy(app);
  const part = parts.find((known) => known.amount === amount)!;
  network.exit(address, BigInt(`0x${part.nullifier}`));
}
async function changeTeam(places: number[]): Promise<void> {
  const [ann, bob] = apps;
  const change = await ann!.changeTeam(id, {
    members: places.map((place) => people[place]!.address),
    threshold: 2,
    expiresAt: soon(),
  });
  for (const place of places.filter((known) => known !== 0)) {
    await apps[place]!.sync();
    await apps[place]!.confirm(id, change);
  }
  await ann!.approve(id, change);
  await bob!.approve(id, change);
  await ann!.send(id, change);
}

beforeEach(async () => {
  network = new Network();
  people = ['ann', 'bob', 'eve', 'dan'].map((name) =>
    new Person(network, name).register(),
  );
  apps = await Promise.all(people.map((person) => person.start()));
  const account = await apps[0]!.create({
    name: 'Board',
    members: people.slice(0, 3).map((person) => person.address),
    threshold: 2,
  });
  ({ id, address } = account);
  await apps[1]!.sync();
  await apps[2]!.sync();
}, PATIENCE);

describe(
  'account after a withdrawal without the services',
  { timeout: PATIENCE },
  () => {
    it('is closed for everybody and does nothing more', async () => {
      const [ann, bob, eve] = apps;
      network.pay(address, 100n);
      network.pay(address, 40n);
      const waiting = await pay(ann!, 10n);
      const approved = await pay(ann!, 11n);
      await bob!.approve(id, approved);
      expect(await view(eve!)).toMatchObject({ isClosed: false });
      await exitPart(ann!, '100');
      for (const app of [ann!, bob!, eve!]) {
        const account = await view(app);
        expect(account).toMatchObject({ isClosed: true, isUpToDate: true });
        expect(account.balances).toMatchObject([{ amount: 40n }]);
        expect(account.requests).toMatchObject([
          { status: 'closed', canApprove: false, canSend: false },
          { status: 'closed', canApprove: false, canSend: false },
        ]);
      }
      const closed = { code: 'account_closed' };
      const members = people.slice(0, 2).map((person) => person.address);
      const expiresAt = soon();
      await expect(pay(ann!, 1n)).rejects.toMatchObject(closed);
      await expect(ann!.merge(id, { asset: USDC, expiresAt })).rejects.toMatchObject(
        closed,
      );
      await expect(
        ann!.changeTeam(id, { members, threshold: 2, expiresAt }),
      ).rejects.toMatchObject(closed);
      await expect(bob!.approve(id, waiting)).rejects.toMatchObject(closed);
      await expect(eve!.send(id, approved)).rejects.toMatchObject(closed);
      expect(network.submissions).toHaveLength(0);
    });

    it('shows money that arrives later and gives a copy to withdraw it', async () => {
      const [ann, bob] = apps;
      network.pay(address, 100n);
      await exitPart(ann!, '100');
      expect(await view(bob!)).toMatchObject({ isClosed: true, balances: [] });
      network.pay(address, 7n);
      expect(await view(bob!)).toMatchObject({
        isClosed: true,
        balances: [{ amount: 7n }],
      });
      const { parts, isClosed } = await openCopy(bob!);
      expect(isClosed).toBe(true);
      expect(parts.map(({ amount }) => amount)).toEqual(['7']);
    });

    it('is recognised after an operation, when the network has forgotten the withdrawal', async () => {
      const [ann, bob, eve] = apps;
      network.pay(address, 100n);
      const sent = await pay(ann!, 30n);
      await bob!.approve(id, sent);
      await bob!.send(id, sent);
      await eve!.sync();
      await exitPart(ann!, '70');
      network.forget();
      expect(await view(eve!)).toMatchObject({ isClosed: true, balances: [] });
      people[1]!.stored.clear();
      expect(await view(await people[1]!.start())).toMatchObject({ isClosed: true });
    });

    it('is told to a newcomer who cannot see it alone', async () => {
      const [ann, bob, , dan] = apps;
      network.pay(address, 130n);
      const sent = await pay(ann!, 30n);
      await bob!.approve(id, sent);
      await bob!.send(id, sent);
      await changeTeam([0, 1, 3]);
      expect(await view(dan!)).toMatchObject({ isMember: true, isClosed: false });
      await exitPart(ann!, '100');
      network.forget();
      const feeds = new Map(network.feeds);
      expect(await view(dan!)).toMatchObject({ isClosed: false, balances: [] });
      network.feeds = feeds;
      expect(await view(ann!)).toMatchObject({ isClosed: true });
      expect(await view(dan!)).toMatchObject({ isClosed: true });
    });

    it('is not confused with operations of a team this person is not in', async () => {
      const [ann, bob, eve, dan] = apps;
      network.pay(address, 100n);
      network.pay(address, 40n);
      await eve!.sync();
      await changeTeam([0, 1, 3]);
      await eve!.sync();
      for (const amount of [90n, 30n]) {
        const sent = await pay(ann!, amount);
        await bob!.approve(id, sent);
        await bob!.send(id, sent);
      }
      expect(await view(eve!)).toMatchObject({ isMember: false, isClosed: false });
      expect(await view(dan!)).toMatchObject({
        isClosed: false,
        balances: [{ amount: 20n }],
      });
    });

    it('is not confused with an operation this device has never seen', async () => {
      const [ann, bob, eve] = apps;
      network.pay(address, 100n);
      await eve!.sync();
      const feeds = new Map(network.feeds);
      const first = await pay(ann!, 30n);
      await bob!.approve(id, first);
      await bob!.send(id, first);
      network.forget();
      const second = await pay(ann!, 20n);
      await bob!.approve(id, second);
      await bob!.send(id, second);
      const complete = network.feeds;
      network.feeds = feeds;
      expect(await view(eve!)).toMatchObject({ isClosed: false });
      network.feeds = complete;
      expect(await view(eve!)).toMatchObject({
        isClosed: false,
        balances: [{ amount: 50n }],
      });
    });
  },
);
