import { Keypair } from '@stellar/stellar-sdk';
import { beforeEach, describe, expect, it } from 'vitest';
import { fieldHex } from '../../src/shared-accounts/core.js';
import type { SharedAccountsService } from '../../src/shared-accounts/service.js';
import { EURC, Network, TIME, USDC } from './network.js';
import { Person, soon } from './person.js';

let network: Network;
let people: Person[];
let apps: SharedAccountsService[];
let id: string;
let address: string;

const view = async (app: SharedAccountsService) => {
  const views = await app.sync();
  return views.find((account) => account.id === id)!;
};
const balance = async (app: SharedAccountsService, asset = USDC) => {
  const { balances } = await view(app);
  return balances.find((row) => row.asset === asset)?.amount ?? 0n;
};
const request = async (app: SharedAccountsService, requestId: string) => {
  const { requests } = await view(app);
  return requests.find((known) => known.id === requestId)!;
};
const pay = (app: SharedAccountsService, recipient: string, amount: bigint) =>
  app.pay(id, {
    kind: 'payment',
    recipient,
    asset: USDC,
    amount,
    expiresAt: soon(),
    comment: 'rent 12n',
  });

const PATIENCE = 180_000;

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
  id = account.id;
  address = account.address;
  await apps[1]!.sync();
  await apps[2]!.sync();
}, PATIENCE);

describe('shared account', { timeout: PATIENCE }, () => {
  it('appears for every member and for nobody else', async () => {
    for (const app of apps.slice(0, 3)) {
      const account = await view(app);
      expect(account).toMatchObject({ name: 'Board', isMember: true, address });
      expect(account.team).toMatchObject({ threshold: 2 });
    }
    expect(await apps[3]!.sync()).toEqual([]);
    expect(network.registry.has(address)).toBe(true);
  });

  it('counts a member as arrived only after that person added the account', async () => {
    const [ann, bob] = apps;
    const arrived = async () => {
      const { team } = await view(ann!);
      return team!.members.map(({ hasOpened }) => hasOpened);
    };
    network.pay(address, 100n);
    await bob!.sync();
    expect(await arrived()).toEqual([true, false, false]);
    await bob!.setStatus(id, 'added');
    expect(await arrived()).toEqual([true, true, false]);
  });

  it('pays after two approvals, and every member sees the rest', async () => {
    const [ann, bob, eve] = apps;
    network.pay(address, 100n);
    const requestId = await pay(ann!, people[3]!.address, 30n);
    await expect(ann!.send(id, requestId)).rejects.toMatchObject({
      code: 'not_enough_approvals',
    });
    expect(await request(bob!, requestId)).toMatchObject({
      status: 'open',
      comment: 'rent 12n',
      summary: { amount: 30n, asset: USDC, waitsForClaim: false },
      recipient: people[3]!.address,
      canApprove: true,
      canSend: false,
    });
    await bob!.approve(id, requestId);
    expect(await request(eve!, requestId)).toMatchObject({ canSend: true });
    await eve!.send(id, requestId);
    for (const app of [ann!, bob!, eve!]) {
      expect(await balance(app)).toBe(70n);
      expect(await request(app, requestId)).toMatchObject({ status: 'done' });
    }
    const [submission] = network.submissions;
    expect(submission!.outputNoteEphemeralScalars).toHaveLength(4);
    expect(submission!.applicationIdHints).toHaveLength(8);
  });

  it('pays an unregistered address through escrow and withdraws to any address', async () => {
    const [ann, bob] = apps;
    const stranger = Keypair.random().publicKey();
    network.pay(address, 100n);
    const escrow = await pay(ann!, stranger, 10n);
    expect(await request(bob!, escrow)).toMatchObject({
      summary: { recipient: stranger, waitsForClaim: true, amount: 10n },
    });
    await bob!.approve(id, escrow);
    await bob!.send(id, escrow);
    const withdrawal = await ann!.pay(id, {
      kind: 'withdrawal',
      recipient: stranger,
      asset: USDC,
      amount: 25n,
      expiresAt: soon(),
    });
    await bob!.approve(id, withdrawal);
    await bob!.send(id, withdrawal);
    expect(await balance(ann!)).toBe(65n);
  });

  it('computes the operation again when another one comes first', async () => {
    const [ann, bob, eve] = apps;
    network.pay(address, 100n);
    const first = await pay(ann!, people[3]!.address, 10n);
    const second = await pay(ann!, people[3]!.address, 20n);
    await bob!.approve(id, first);
    await bob!.approve(id, second);
    await eve!.sync();
    let raced: Promise<unknown> | undefined;
    const config = people[2]!.config();
    const relay = {
      ...config.relay,
      submit: async (submission: Parameters<typeof config.relay.submit>[0]) => {
        raced ??= bob!.send(id, first);
        await raced;
        return network.submit(submission);
      },
    };
    people[2]!.overrides = { relay };
    const slow = await people[2]!.start();
    await slow.send(id, second);
    expect(await balance(ann!)).toBe(70n);
    expect(network.operations).toHaveLength(2);
  });

  it('never sends one request twice', async () => {
    const [ann, bob] = apps;
    network.pay(address, 100n);
    const requestId = await pay(ann!, people[3]!.address, 10n);
    await bob!.approve(id, requestId);
    await bob!.send(id, requestId);
    await expect(ann!.send(id, requestId)).rejects.toMatchObject({
      code: 'request_not_open',
    });
  });

  it('asks to merge small parts first, then pays', async () => {
    const [ann, bob] = apps;
    for (const amount of [10n, 20n, 30n]) {
      network.pay(address, amount);
    }
    network.pay(address, 5n, { asset: EURC });
    expect(await view(ann!)).toMatchObject({
      balances: [
        { asset: USDC, amount: 60n, parts: 3, spendableAtOnce: 50n },
        { asset: EURC, amount: 5n, parts: 1, spendableAtOnce: 5n },
      ],
    });
    const requestId = await pay(ann!, people[3]!.address, 55n);
    await bob!.approve(id, requestId);
    await expect(bob!.send(id, requestId)).rejects.toMatchObject({
      code: 'merge_first',
    });
    const merge = await ann!.merge(id, { asset: USDC, expiresAt: soon() });
    await bob!.approve(id, merge);
    await bob!.send(id, merge);
    await bob!.send(id, requestId);
    expect(await balance(ann!)).toBe(5n);
    expect(await balance(ann!, EURC)).toBe(5n);
  });
});

describe('names and answers in a shared account', { timeout: PATIENCE }, () => {
  it('has names from the team and an own name for each person', async () => {
    const [ann, bob, , dan] = apps;
    const [annAddress, bobAddress, , danAddress] = people.map(({ address: at }) => at);
    const second = await ann!.create({
      name: 'Two',
      members: [annAddress!, bobAddress!],
      threshold: 2,
      names: { [bobAddress!]: 'Boris 12n' },
    });
    ({ id } = second);
    await bob!.sync();
    await bob!.setOwnName(id, 'Mine');
    expect(await view(bob!)).toMatchObject({
      name: 'Mine',
      teamName: 'Two',
      names: { [bobAddress!]: 'Boris 12n' },
    });
    await bob!.rename(id, 'Both');
    expect(await view(ann!)).toMatchObject({ name: 'Both', teamName: 'Both' });
    await bob!.setOwnName(id, ' ');
    expect(await view(bob!)).toMatchObject({ name: 'Both' });
    await bob!.changeTeam(id, {
      members: [annAddress!, bobAddress!, danAddress!],
      threshold: 2,
      expiresAt: soon(),
      names: { [danAddress!]: 'Dan' },
    });
    for (const app of [ann!, dan!]) {
      expect(await view(app)).toMatchObject({
        name: 'Both',
        names: { [bobAddress!]: 'Boris 12n', [danAddress!]: 'Dan' },
      });
    }
  });

  it('closes a request when too few members are left to approve it', async () => {
    const [ann, bob, eve] = apps;
    network.pay(address, 100n);
    const requestId = await pay(ann!, people[3]!.address, 10n);
    await bob!.decline(id, requestId);
    expect(await request(eve!, requestId)).toMatchObject({
      status: 'open',
      canApprove: true,
      declinedBy: [people[1]!.address],
    });
    await eve!.decline(id, requestId);
    expect(await request(bob!, requestId)).toMatchObject({
      status: 'declined',
      canApprove: false,
    });
    await expect(bob!.approve(id, requestId)).rejects.toMatchObject({
      code: 'request_not_open',
    });
  });

  it('keeps a declined request closed after the team changed', async () => {
    const [ann, bob, eve, dan] = apps;
    network.pay(address, 100n);
    const declined = await pay(ann!, people[3]!.address, 10n);
    const open = await pay(ann!, people[3]!.address, 20n);
    await bob!.decline(id, declined);
    await eve!.decline(id, declined);
    await bob!.decline(id, open);
    const change = await ann!.changeTeam(id, {
      members: [0, 2, 3].map((place) => people[place]!.address),
      threshold: 2,
      expiresAt: soon(),
    });
    await dan!.sync();
    await dan!.confirm(id, change);
    await eve!.confirm(id, change);
    await ann!.approve(id, change);
    await eve!.approve(id, change);
    await ann!.send(id, change);
    for (const app of [ann!, eve!]) {
      expect(await request(app, declined)).toMatchObject({
        status: 'declined',
        canApprove: false,
      });
      expect(await request(app, open)).toMatchObject({ status: 'open' });
    }
    expect(await request(dan!, declined)).toBeUndefined();
  });

  it('lets a member who declined approve while the request is open', async () => {
    const [ann, bob, eve] = apps;
    network.pay(address, 100n);
    const requestId = await pay(ann!, people[3]!.address, 10n);
    await bob!.decline(id, requestId);
    await bob!.approve(id, requestId);
    await eve!.decline(id, requestId);
    expect(await request(eve!, requestId)).toMatchObject({
      status: 'open',
      canSend: true,
    });
  });
});

describe('history of a shared account', { timeout: PATIENCE }, () => {
  it('keeps dates, transactions and approvals after a team change and on a new device', async () => {
    const [ann, bob, eve] = apps;
    network.pay(address, 100n);
    const requestId = await pay(ann!, people[3]!.address, 30n);
    await bob!.approve(id, requestId);
    const { txHash } = await bob!.send(id, requestId);
    const change = await ann!.changeTeam(id, {
      members: [0, 2].map((place) => people[place]!.address),
      threshold: 2,
      expiresAt: soon(),
    });
    await eve!.confirm(id, change);
    await ann!.approve(id, change);
    await eve!.approve(id, change);
    await ann!.send(id, change);
    await ann!.sync();
    network.forget();
    people[2]!.stored.clear();
    const again = await people[2]!.start();
    for (const app of [ann!, again]) {
      const { deposits } = await view(app);
      expect(deposits).toEqual([
        { asset: USDC, amount: 100n, receipt: { time: TIME, txHash: 'tx-0' } },
      ]);
      expect(await request(app, requestId)).toMatchObject({
        status: 'done',
        author: people[0]!.address,
        approvedBy: [people[0]!.address, people[1]!.address],
        approvalsNeeded: 2,
        receipt: { time: TIME + 2, txHash },
      });
    }
  });
});

describe('team of a shared account', { timeout: PATIENCE }, () => {
  it('changes the team: a newcomer sees the money, the former member cannot act', async () => {
    const [ann, bob, eve, dan] = apps;
    network.pay(address, 100n);
    const before = await pay(ann!, people[3]!.address, 40n);
    await bob!.approve(id, before);
    await bob!.send(id, before);
    const waiting = await pay(ann!, people[2]!.address, 1n);

    const change = await ann!.changeTeam(id, {
      members: [0, 1, 3].map((place) => people[place]!.address),
      threshold: 2,
      expiresAt: soon(),
    });
    await expect(bob!.approve(id, change)).rejects.toThrow(/confirmed/u);
    await bob!.confirm(id, change);
    expect(await view(dan!)).toMatchObject({ isMember: false, status: 'new' });
    await dan!.confirm(id, change);
    await ann!.approve(id, change);
    await ann!.sync();
    const seen = await request(eve!, change);
    expect(seen).toMatchObject({
      kind: 'team-change',
      canConfirm: false,
      canApprove: true,
    });
    expect(new Set(seen!.confirmedBy)).toEqual(new Set(seen!.newTeam!.members));
    await eve!.approve(id, change);
    await expect(eve!.send(id, change)).rejects.toThrow();
    await ann!.send(id, change);

    for (const app of [ann!, bob!, dan!]) {
      expect(await balance(app)).toBe(60n);
      const { team } = await view(app);
      expect(team!.members.map((member) => member.address)).toEqual(
        [0, 1, 3].map((place) => people[place]!.address),
      );
    }
    expect(await view(eve!)).toMatchObject({ isMember: false, balances: [] });
    await expect(pay(eve!, people[2]!.address, 1n)).rejects.toMatchObject({
      code: 'not_in_team',
    });

    // Approvals of the former team do not count, the request itself stays.
    await bob!.approve(id, waiting);
    expect(await request(dan!, waiting)).toMatchObject({
      approvedBy: expect.any(Array),
    });
    await dan!.approve(id, waiting);
    await dan!.send(id, waiting);
    expect(await balance(bob!)).toBe(59n);
  });

  it('counts a confirmation once, also when somebody passes it on', async () => {
    const [ann, bob, eve, dan] = apps;
    const change = await ann!.changeTeam(id, {
      members: [0, 1, 3].map((place) => people[place]!.address),
      threshold: 2,
      expiresAt: soon(),
    });
    await dan!.sync();
    await dan!.confirm(id, change);
    for (const app of [ann!, bob!, ann!, eve!]) {
      expect(await request(app, change)).toMatchObject({ canApprove: false });
    }
  });

  it('lets a former member come back', async () => {
    const [ann, bob, eve] = apps;
    network.pay(address, 100n);
    const without = await ann!.changeTeam(id, {
      members: [0, 1].map((place) => people[place]!.address),
      threshold: 2,
      expiresAt: soon(),
    });
    await bob!.confirm(id, without);
    await ann!.approve(id, without);
    await bob!.approve(id, without);
    await bob!.send(id, without);
    expect(await view(eve!)).toMatchObject({ isMember: false });
    const back = await ann!.changeTeam(id, {
      members: [0, 1, 2].map((place) => people[place]!.address),
      threshold: 3,
      expiresAt: soon(),
    });
    await bob!.confirm(id, back);
    await eve!.sync();
    await eve!.confirm(id, back);
    await expect(ann!.approve(id, back)).rejects.toMatchObject({
      code: 'needs_attention',
    });
    await ann!.approve(id, back, { warningsRead: true });
    await bob!.approve(id, back, { warningsRead: true });
    await bob!.send(id, back);
    expect(await balance(eve!)).toBe(100n);
    expect(await view(eve!)).toMatchObject({ team: { threshold: 3 } });
  });
});

describe('device of a member', { timeout: PATIENCE }, () => {
  it('works on a new device and after the network forgot everything', async () => {
    const [ann, bob] = apps;
    network.pay(address, 100n);
    const requestId = await pay(ann!, people[3]!.address, 40n);
    await bob!.approve(id, requestId);
    await bob!.send(id, requestId);
    network.forget();
    people[2]!.stored.clear();
    const eve = await people[2]!.start();
    expect(await balance(eve)).toBe(60n);
    const again = await pay(eve, people[3]!.address, 5n);
    await bob!.approve(id, again);
    await eve.send(id, again);
    expect(await balance(ann!)).toBe(55n);
  });

  it('gets payments the network forgot from a private-data service', async () => {
    network.pay(address, 100n);
    network.pay(address, 7n, { asset: EURC });
    const elsewhere = new Network();
    elsewhere.registry = network.registry;
    elsewhere.pay(address, 1000n);
    const notes = [...network.notes, ...elsewhere.notes];
    network.forget();
    expect(await balance(apps[0]!)).toBe(0n);
    const [eve] = people.slice(2);
    const asked: string[] = [];
    eve!.overrides = {
      findNotes: async ({ privateAddress, asset }) => {
        asked.push(privateAddress);
        if (asset !== USDC) {
          throw new Error('offline');
        }
        const real = notes.map(({ leaf, ephemeralKey, ciphertext }) => ({
          commitment: fieldHex(leaf),
          ephemeralX: fieldHex(ephemeralKey[0]),
          ephemeralY: fieldHex(ephemeralKey[1]),
          encryptedData: ciphertext.map((limb) => fieldHex(limb)).join(''),
        }));
        const [first] = real;
        return [
          { ...first!, encryptedData: 'broken' },
          { ...first!, commitment: fieldHex(5n) },
          ...real,
        ];
      },
    };
    const app = await eve!.start();
    expect(await balance(app)).toBe(100n);
    expect(asked[0]).toMatch(/^stpl1/u);
    // The others learn it from the member who asked.
    expect(await balance(apps[0]!)).toBe(100n);
  });

  it('signs nothing while an operation is unknown to this device', async () => {
    const [ann, bob, eve] = apps;
    await eve!.sync();
    network.pay(address, 100n);
    await ann!.sync();
    const requestId = await pay(ann!, people[3]!.address, 40n);
    await bob!.approve(id, requestId);
    const feeds = new Map(network.feeds);
    await bob!.send(id, requestId);
    network.feeds = feeds;
    network.forget();
    expect(await view(eve!)).toMatchObject({ isUpToDate: false });
    await expect(pay(eve!, people[3]!.address, 1n)).rejects.toMatchObject({
      code: 'account_is_behind',
    });
  });

  it('finishes a creation that was interrupted', async () => {
    const person = people[3]!;
    const config = person.config();
    person.overrides = {
      relay: {
        ...config.relay,
        registerAddress: () => Promise.reject(new Error('offline')),
      },
    };
    const broken = await person.start();
    const members = [person.address, people[0]!.address];
    await expect(broken.create({ name: 'Two', members, threshold: 2 })).rejects.toThrow(
      'offline',
    );
    person.overrides = {};
    const restarted = await person.start();
    const [account] = await restarted.sync();
    expect(account).toMatchObject({ name: 'Two', status: 'added' });
    expect(network.registry.has(account!.address)).toBe(true);
    const views = await apps[0]!.sync();
    expect(views.map(({ name }) => name)).toEqual(['Board', 'Two']);
  });
});
