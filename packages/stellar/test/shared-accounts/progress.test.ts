import { beforeEach, describe, expect, it } from 'vitest';
import type { SharedAccountsConfig } from '../../src/shared-accounts/ports.js';
import type { SharedAccountsService } from '../../src/shared-accounts/service.js';
import { Network, TIME, USDC } from './network.js';
import { Person, soon } from './person.js';

const PATIENCE = 180_000;
const HOUR = 3_600_000;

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
const fail = (reason: string) => () =>
  Promise.reject(Object.assign(new Error(reason), { reason }));

/** The person at this place starts again with a relayer that does something else. */
async function withRelay(
  place: number,
  submit: SharedAccountsConfig['relay']['submit'],
): Promise<SharedAccountsService> {
  const person = people[place]!;
  person.overrides = { relay: { ...person.config().relay, submit } };
  return person.start();
}

/** Eve sends, and something happens during her proof. */
const sendWhile = async (requestId: string, happens: () => Promise<unknown>) => {
  const eve = people[2]!;
  const { prover } = eve.config();
  eve.overrides = {
    prover: {
      ...prover,
      prove: async (operation) => {
        await happens();
        return prover.prove(operation);
      },
    },
  };
  const app = await eve.start();
  await app.approve(id, requestId);
  return app.send(id, requestId);
};
/** Ann cancels on a device that has not heard of the sending yet. */
const cancelUnaware = async (requestId: string) => {
  const [ann] = people;
  const exchange = network.exchange();
  let isDeaf = true;
  ann!.overrides = {
    exchange: {
      ...exchange,
      read: async (channel, after) => (isDeaf ? [] : exchange.read(channel, after)),
      append: async (channel, body) => {
        await exchange.append(channel, body);
        isDeaf = false;
      },
    },
  };
  const app = await ann!.start();
  await app.cancel(id, requestId);
  return app;
};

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

describe('the time a request was made', { timeout: PATIENCE }, () => {
  it('is known to every member', async () => {
    const [ann, bob] = apps;
    const before = Date.now();
    const requestId = await pay(ann!);
    const { createdAt } = await request(bob!, requestId);
    expect(createdAt).toBeGreaterThanOrEqual(before);
    expect(createdAt).toBeLessThanOrEqual(Date.now());
  });
});

describe('a request that is being sent', { timeout: PATIENCE }, () => {
  it('is shown to the others and can no longer be stopped', async () => {
    const [ann, , eve] = apps;
    const requestId = await pay(ann!);
    const seen: unknown[] = [];
    const bob = await withRelay(1, async (submission) => {
      seen.push(await request(ann!, requestId), await request(eve!, requestId));
      const stopped = { code: 'request_sending' };
      await expect(eve!.decline(id, requestId)).rejects.toMatchObject(stopped);
      await expect(ann!.cancel(id, requestId)).rejects.toMatchObject(stopped);
      return network.submit(submission);
    });
    await bob.approve(id, requestId);
    await bob.send(id, requestId);
    expect(seen).toMatchObject([
      { status: 'open', sendingBy: people[1]!.address },
      { status: 'open', sendingBy: people[1]!.address },
    ]);
    const done = await request(eve!, requestId);
    expect(done).toMatchObject({ status: 'done', declinedBy: [] });
    expect(done.sendingBy).toBeUndefined();
  });

  it('can be stopped again after a refusal, and not after a lost answer', async () => {
    const [ann] = apps;
    const requestId = await pay(ann!);
    const refused = await withRelay(1, fail('kyt_rejected'));
    await refused.approve(id, requestId);
    await expect(refused.send(id, requestId)).rejects.toThrow();
    expect(await request(ann!, requestId)).not.toHaveProperty('sendingBy');
    const lost = await withRelay(1, fail('settlement_timed_out'));
    await expect(lost.send(id, requestId)).rejects.toThrow();
    expect(await request(ann!, requestId)).toMatchObject({
      sendingBy: people[1]!.address,
    });
    people[0]!.overrides = { now: () => Date.now() + HOUR / 10 };
    const later = await people[0]!.start();
    expect(await request(later, requestId)).not.toHaveProperty('sendingBy');
    await later.cancel(id, requestId);
    expect(await request(later, requestId)).toMatchObject({ status: 'cancelled' });
  });
});

describe(
  'a request that is stopped while it is being sent',
  {
    timeout: PATIENCE,
  },
  () => {
    it('is not sent after a cancellation that came during the proof', async () => {
      const requestId = await pay(apps[0]!);
      let seen: unknown;
      const sent = sendWhile(requestId, async () => {
        const ann = await cancelUnaware(requestId);
        seen = await request(ann, requestId);
      });
      await expect(sent).rejects.toMatchObject({ code: 'request_not_open' });
      expect(seen).toMatchObject({
        status: 'open',
        isStopLate: true,
        sendingBy: people[2]!.address,
        canSend: false,
        canApprove: false,
      });
      expect(seen).not.toHaveProperty('closedAt');
      expect(network.submissions).toHaveLength(0);
      for (const app of apps.slice(0, 2)) {
        const known = await request(app, requestId);
        expect(known).toMatchObject({ status: 'cancelled', isStopLate: false });
        expect(known).not.toHaveProperty('sendingBy');
      }
    });

    it('is not called cancelled during a later attempt either', async () => {
      const requestId = await pay(apps[0]!);
      const [ann, bob] = apps;
      let attempt = 0;
      const seen: unknown[] = [];
      const eve = await withRelay(2, async (submission) => {
        attempt += 1;
        if (attempt <= 4) {
          return fail('kyt_rejected')();
        }
        await ann!.cancel(id, requestId);
        seen.push(await request(ann!, requestId));
        return network.submit(submission);
      });
      await eve.approve(id, requestId);
      for (let time = 0; time < 4; time += 1) {
        await expect(eve.send(id, requestId)).rejects.toThrow();
        // Every refusal is told, not only the first one.
        expect(await request(bob!, requestId)).not.toHaveProperty('sendingBy');
      }
      await eve.send(id, requestId);
      expect(seen).toMatchObject([{ status: 'open', isStopLate: true }]);
      expect(await request(ann!, requestId)).toMatchObject({ status: 'done' });
    });

    it('is not sent by two members at once', async () => {
      const requestId = await pay(apps[0]!);
      const eve = await withRelay(2, async (submission) => {
        await expect(apps[1]!.send(id, requestId)).rejects.toMatchObject({
          code: 'request_sending',
        });
        return network.submit(submission);
      });
      await eve.approve(id, requestId);
      await eve.send(id, requestId);
      expect(network.submissions).toHaveLength(1);
    });

    it('is never called cancelled when it was too late', async () => {
      const requestId = await pay(apps[0]!);
      const seen: unknown[] = [];
      const eve = await withRelay(2, async (submission) => {
        const ann = await cancelUnaware(requestId);
        seen.push(await request(ann, requestId), await request(apps[1]!, requestId));
        await expect(apps[1]!.send(id, requestId)).rejects.toMatchObject({
          code: 'request_sending',
        });
        return network.submit(submission);
      });
      await eve.approve(id, requestId);
      await eve.send(id, requestId);
      const late = { status: 'open', isStopLate: true, sendingBy: people[2]!.address };
      expect(seen).toMatchObject([late, late]);
      expect(await request(apps[0]!, requestId)).toMatchObject({
        status: 'done',
        isStopLate: false,
      });
    });
  },
);

describe('a closed request', { timeout: PATIENCE }, () => {
  it('has the time when it was closed', async () => {
    const [ann, bob, eve] = apps;
    const before = Date.now();
    const cancelled = await pay(ann!);
    await ann!.cancel(id, cancelled);
    const declined = await pay(ann!);
    await bob!.decline(id, declined);
    expect(await request(ann!, declined)).not.toHaveProperty('closedAt');
    await eve!.decline(id, declined);
    const done = await pay(ann!);
    const outdated = await changeTeam([0, 1]);
    await bob!.approve(id, done);
    await bob!.send(id, done);
    const seen = await view(eve!);
    const requests = new Map(seen.requests.map((known) => [known.id, known]));
    for (const closed of [cancelled, declined]) {
      expect(requests.get(closed)!.closedAt).toBeGreaterThanOrEqual(before);
      expect(requests.get(closed)!.closedAt).toBeLessThanOrEqual(Date.now());
    }
    expect(requests.get(done)).toMatchObject({ closedAt: TIME + 2 });
    expect(requests.get(outdated)).toMatchObject({
      status: 'outdated',
      closedAt: TIME + 2,
    });
  });
});

describe('a refused request', { timeout: PATIENCE }, () => {
  it('stays refused when a removed member comes back', async () => {
    const [ann, bob, eve] = apps;
    const poor = await pay(ann!, 1000n);
    await eve!.approve(id, poor);
    await bob!.decline(id, poor);
    expect(await request(ann!, poor)).toMatchObject({ status: 'open' });
    const replace = async (members: number[], confirming: SharedAccountsService[]) => {
      const change = await changeTeam(members);
      for (const app of confirming) {
        await app.sync();
        await app.confirm(id, change);
      }
      await ann!.sync();
      const { canApprove } = await request(ann!, change);
      if (canApprove) {
        await ann!.approve(id, change, { warningsRead: true });
      }
      await bob!.approve(id, change, { warningsRead: true });
      await bob!.send(id, change);
    };
    await replace([0, 1], [bob!]);
    expect(await request(ann!, poor)).toMatchObject({ status: 'declined' });
    await replace([0, 1, 2], [bob!, eve!]);
    for (const app of [ann!, bob!, eve!]) {
      const known = await request(app, poor);
      expect(known).toMatchObject({ status: 'declined', canSend: false });
      expect(known.closedAt).toBeDefined();
    }
    network.pay(address, 5000n);
    await expect(ann!.send(id, poor)).rejects.toMatchObject({
      code: 'request_not_open',
    });
  });
});

describe('a team change', { timeout: PATIENCE }, () => {
  it('is approved by its author with one answer in the wallet', async () => {
    const [ann, bob, eve] = apps;
    const change = await changeTeam([0, 1]);
    const [person] = people;
    expect(person!.shown.at(-1)).toContain('Action: Propose and approve a new team');
    const asked = person!.shown.length;
    expect(await request(ann!, change)).toMatchObject({
      approvedBy: [],
      willApprove: true,
    });
    expect(await request(bob!, change)).toMatchObject({ willApprove: false });
    // The application of the author was closed meanwhile.
    const again = await person!.start();
    await bob!.confirm(id, change);
    expect(await request(again, change)).toMatchObject({
      approvedBy: [people[0]!.address],
      willApprove: false,
      canApprove: false,
    });
    expect(person!.shown).toHaveLength(asked);
    await eve!.approve(id, change);
    await again.send(id, change);
    expect(await view(eve!)).toMatchObject({ isMember: false });
  });

  it('is not approved for an author who said no meanwhile', async () => {
    const [ann, bob] = apps;
    const change = await changeTeam([0, 1]);
    await ann!.decline(id, change);
    await bob!.confirm(id, change);
    expect(await request(ann!, change)).toMatchObject({
      approvedBy: [],
      willApprove: false,
      declinedBy: [people[0]!.address],
    });
  });

  it('shows a newcomer who has confirmed, and everybody the team before', async () => {
    const [ann, bob, , dan] = apps;
    const change = await changeTeam([0, 1, 3]);
    await bob!.confirm(id, change);
    await ann!.sync();
    const seen = await request(dan!, change);
    expect(new Set(seen.confirmedBy)).toEqual(new Set(places([0, 1])));
    expect(seen.formerTeam).toBeUndefined();
    expect(await view(dan!)).toMatchObject({ invitedBy: people[0]!.address });
    await dan!.confirm(id, change);
    await ann!.sync();
    await bob!.approve(id, change);
    await bob!.send(id, change);
    for (const app of apps.slice(0, 3)) {
      expect(await request(app, change)).toMatchObject({
        status: 'done',
        newTeam: { members: places([0, 1, 3]), threshold: 2 },
        formerTeam: { members: places([0, 1, 2]), threshold: 2 },
      });
    }
  });
});

it('tells who created the account', { timeout: PATIENCE }, async () => {
  expect(await view(apps[2]!)).toMatchObject({ invitedBy: people[0]!.address });
});
