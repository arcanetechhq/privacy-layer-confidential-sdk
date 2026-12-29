import { beforeEach, describe, expect, it } from 'vitest';
import type { SharedAccountsService } from '../../src/shared-accounts/service.js';
import { readableHistory } from '../../src/shared-accounts/former-teams.js';
import { Network, USDC } from './network.js';
import { Person, soon } from './person.js';

const PATIENCE = 180_000;

let network: Network;
let people: Person[];
let apps: SharedAccountsService[];
let id: string;
let address: string;

const places = (list: number[]) => list.map((place) => people[place]!.address);
const view = async (app: SharedAccountsService) => {
  const views = await app.sync();
  return views.find((account) => account.id === id)!;
};
const request = async (app: SharedAccountsService, requestId: string) => {
  const { requests } = await view(app);
  return requests.find((known) => known.id === requestId)!;
};
const pay = (app: SharedAccountsService, amount = 10n) =>
  app.pay(id, {
    kind: 'payment',
    recipient: people[3]!.address,
    asset: USDC,
    amount,
    expiresAt: soon(),
  });
const changeTeam = (members: number[], threshold = 2) =>
  apps[0]!.changeTeam(id, {
    members: places(members),
    threshold,
    expiresAt: soon(),
  });

beforeEach(async () => {
  network = new Network();
  people = ['ann', 'bob', 'eve', 'dan'].map((name) =>
    new Person(network, name).register(),
  );
  apps = await Promise.all(people.map((person) => person.start()));
  const account = await apps[0]!.create({
    name: 'Board',
    members: places([0, 1, 2]),
    threshold: 2,
  });
  ({ id, address } = account);
  await apps[1]!.sync();
  await apps[2]!.sync();
  network.pay(address, 100n);
}, PATIENCE);

/** Ann and Bob, who are in every team, bring a new one into force. */
const replace = async (members: number[], joining: SharedAccountsService[] = []) => {
  const [ann, bob] = apps;
  const change = await changeTeam(members);
  for (const app of [bob!, ...joining]) {
    await app.sync();
    await app.confirm(id, change);
  }
  const { canApprove } = await request(ann!, change);
  if (canApprove) {
    await ann!.approve(id, change, { warningsRead: true });
  }
  await bob!.approve(id, change, { warningsRead: true });
  await bob!.send(id, change);
};
const refused = { code: 'request_not_open' };

describe('a member who comes back', { timeout: PATIENCE }, () => {
  it('does not bring a refused request back', async () => {
    const [ann, bob, eve] = apps;
    const poor = await pay(ann!, 1000n);
    await eve!.approve(id, poor);
    await bob!.decline(id, poor);
    expect(await request(ann!, poor)).toMatchObject({ status: 'open' });
    await replace([0, 1]);
    expect(await request(ann!, poor)).toMatchObject({ status: 'declined' });
    await replace([0, 1, 2], [eve!]);
    network.pay(address, 5000n);
    for (const app of [ann!, bob!]) {
      const known = await request(app, poor);
      expect(known).toMatchObject({ status: 'declined', canSend: false });
      expect(known.closedAt).toBeDefined();
      await expect(app.send(id, poor)).rejects.toMatchObject(refused);
    }
    expect(await request(eve!, poor)).toMatchObject({ status: 'outdated' });
    await expect(eve!.send(id, poor)).rejects.toMatchObject(refused);
  });

  it.each(['decline', 'cancel'] as const)(
    'cannot approve what was stopped meanwhile: %s',
    async (kind) => {
      const [ann, bob, eve, dan] = apps;
      const stopped = await pay(ann!);
      await eve!.sync();
      await replace([0, 1]);
      await (kind === 'cancel' ? ann! : bob!)[kind](id, stopped);
      await replace([0, 1, 2, 3], [eve!, dan!]);
      await ann!.sync();
      expect(await request(eve!, stopped)).toMatchObject({
        status: 'outdated',
        canApprove: false,
      });
      await expect(eve!.approve(id, stopped)).rejects.toMatchObject(refused);
      expect(await request(dan!, stopped)).toBeUndefined();
    },
  );

  it('and a new one can approve what is still open, and the author can cancel it', async () => {
    const [ann, bob, eve, dan] = apps;
    const [paid, cancelled] = [await pay(ann!), await pay(ann!)];
    await replace([0, 1]);
    await replace([0, 1, 2, 3], [eve!, dan!]);
    // Bob brings one of them to the new team before the author does.
    await bob!.approve(id, cancelled);
    await ann!.sync();
    for (const app of [eve!, dan!]) {
      expect(await request(app, paid)).toMatchObject({
        status: 'open',
        author: people[0]!.address,
        canApprove: true,
      });
    }
    await ann!.cancel(id, cancelled);
    for (const app of apps) {
      expect(await request(app, cancelled)).toMatchObject({ status: 'cancelled' });
    }
    await eve!.approve(id, paid);
    await dan!.approve(id, paid);
    await dan!.send(id, paid);
    expect(await request(ann!, paid)).toMatchObject({ status: 'done' });
  });
});

it('reads only sound former teams from an invitation', () => {
  const broken = [
    ...(JSON.parse('[null, 1, {}, {"team": null}]') as unknown[]),
    { team: { hash: 1n }, blind: 1n, index: 1 },
  ];
  expect(readableHistory(broken)).toEqual([]);
  expect(readableHistory('nothing')).toEqual([]);
});
