import { beforeEach, describe, expect, it } from 'vitest';
import type { SharedAccountsService } from '../../src/shared-accounts/service.js';
import { createRuntime, type Book, type Item } from '../../src/shared-accounts/book.js';
import { core } from '../../src/shared-accounts/core.js';
import { scanBook, scanOperations } from '../../src/shared-accounts/scan.js';
import { post } from '../../src/shared-accounts/channels.js';
import { readState } from '../../src/shared-accounts/state.js';
import { openStoreFile } from '../../src/shared-accounts/store.js';
import {
  readableHistory,
  teamsSinceReturn,
} from '../../src/shared-accounts/former-teams.js';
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
    expect(await request(eve!, poor)).toMatchObject({ status: 'declined' });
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
        status: kind === 'cancel' ? 'cancelled' : 'declined',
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

/** What the device of this person knows, for a changed application. */
const bookOf = async (place: number) => {
  const runtime = await createRuntime(people[place]!.config());
  const file = await openStoreFile(runtime);
  const { books } = await file.load();
  const [book] = books;
  return { runtime, book: book!, state: readState(runtime, book!) };
};
/** What a changed application of one member does: repeats a request in the present team, and cancels it. */
const repeat = async (
  place: number,
  requestId: string,
  { cancel }: { cancel: boolean },
) => {
  const { runtime, book, state } = await bookOf(place);
  const { now, requests } = state;
  const { message } = requests.get(BigInt(`0x${requestId}`))!;
  await post(runtime, book, now!, message);
  if (cancel) {
    await post(runtime, book, now!, { kind: 'cancel', request: message.request.id });
  }
};

/** A changed application says that its member has approved, with a signature that is not for this request. */
const repeatApproval = async (requestId: string) => {
  const { runtime, book } = await bookOf(1);
  const { message } = readState(runtime, book).requests.get(BigInt(`0x${requestId}`))!;
  const other = { ...message.request, id: 1n };
  const signature = core.approvePayment(book.account, other, runtime.secret);
  const request = message.request.id;
  await post(runtime, book, book.teams[0]!, { kind: 'approval', request, signature });
};

describe('a request belongs to its author', { timeout: PATIENCE }, () => {
  it('also when a member repeats it to cancel it', async () => {
    const [ann, bob, eve] = apps;
    const paid = await pay(ann!);
    const removal = await changeTeam([0, 1]);
    await eve!.sync();
    await repeat(2, paid, { cancel: true });
    await repeat(2, removal, { cancel: true });
    for (const app of [ann!, bob!]) {
      expect(await request(app, paid)).toMatchObject({ status: 'open' });
      expect(await request(app, removal)).toMatchObject({ status: 'open' });
    }
    expect(await request(bob!, paid)).toMatchObject({ canCancel: false });
    await expect(bob!.cancel(id, paid)).rejects.toMatchObject(refused);
  });

  it('who alone can bring it back to those who were out', async () => {
    const [ann, bob, eve, dan] = apps;
    const stopped = await pay(ann!);
    await eve!.sync();
    await replace([0, 1]);
    await ann!.cancel(id, stopped);
    await replace([0, 1, 2, 3], [eve!, dan!]);
    await bob!.sync();
    await repeat(1, stopped, { cancel: false });
    for (const app of [eve!, dan!]) {
      expect(await request(app, stopped)).toMatchObject({ status: 'outdated' });
      await expect(app.approve(id, stopped)).rejects.toMatchObject(refused);
    }
    // The application of the author answers on its own.
    await ann!.sync();
    for (const app of [eve!, dan!]) {
      expect(await request(app, stopped)).toMatchObject({ status: 'cancelled' });
    }
  });

  it('who can cancel it after coming back', async () => {
    const [ann, bob, eve] = apps;
    const own = await pay(eve!);
    await replace([0, 1]);
    await replace([0, 1, 2], [eve!]);
    expect(await request(eve!, own)).toMatchObject({
      status: 'outdated',
      canCancel: true,
    });
    await eve!.cancel(id, own);
    for (const app of [ann!, bob!, eve!]) {
      expect(await request(app, own)).toMatchObject({
        status: 'cancelled',
        canCancel: false,
      });
    }
  });

  it('who takes it back when the refusal was heard too late', async () => {
    const [ann, bob, eve, dan] = apps;
    const poor = await pay(ann!);
    await eve!.sync();
    await replace([0, 1]);
    const change = await changeTeam([0, 1, 2, 3]);
    for (const app of [bob!, eve!, dan!]) {
      await app.sync();
      await app.confirm(id, change);
    }
    await ann!.sync();
    const { canApprove } = await request(ann!, change);
    if (canApprove) {
      await ann!.approve(id, change, { warningsRead: true });
    }
    await bob!.decline(id, poor);
    await bob!.approve(id, change, { warningsRead: true });
    await bob!.send(id, change);
    // The exchange shows Ann nothing new for a while.
    const exchange = network.exchange();
    let isDeaf = true;
    people[0]!.overrides = {
      exchange: {
        ...exchange,
        read: async (channel, after) => (isDeaf ? [] : exchange.read(channel, after)),
      },
    };
    const later = await people[0]!.start();
    expect(await request(later, poor)).toMatchObject({ status: 'open' });
    expect(await request(eve!, poor)).toMatchObject({ status: 'open' });
    isDeaf = false;
    await later.sync();
    for (const app of [later, eve!, dan!]) {
      expect(await request(app, poor)).toMatchObject({ status: 'declined' });
    }
    expect(await request(bob!, poor)).toMatchObject({ canApprove: false });
  });

  it('and cannot be refused in a team it was never brought to', async () => {
    const [ann, bob, eve, dan] = apps;
    await replace([0, 1]);
    const old = await bookOf(1);
    await replace([0, 1, 2, 3], [eve!, dan!]);
    const fresh = await pay(ann!);
    await bob!.sync();
    const { runtime, book, state } = await bookOf(1);
    const { message } = state.requests.get(BigInt(`0x${fresh}`))!;
    await post(runtime, book, old.state.now!, message);
    const { id: named } = message.request;
    await post(runtime, book, old.state.now!, { kind: 'decline', request: named });
    await ann!.sync();
    for (const app of apps) {
      expect(await request(app, fresh)).toMatchObject({ status: 'open' });
    }
  });

  it('who has left, so nobody can bring it to newcomers', async () => {
    const [ann, bob, eve, dan] = apps;
    const open = await pay(eve!);
    const cancelled = await pay(eve!);
    await eve!.cancel(id, cancelled);
    await replace([0, 1, 3], [dan!]);
    await bob!.sync();
    await repeat(1, cancelled, { cancel: false });
    expect(await request(ann!, open)).toMatchObject({ status: 'open' });
    await ann!.approve(id, open);
    for (const requestId of [open, cancelled]) {
      expect(await request(dan!, requestId)).toMatchObject({ status: 'outdated' });
    }
    await bob!.approve(id, open);
    await bob!.send(id, open);
    expect(await request(dan!, open)).toMatchObject({ status: 'done' });
  });

  it('is not shown as open by a false report of an operation', async () => {
    const [ann, , eve] = apps;
    await pay(ann!);
    await replace([0, 1]);
    await replace([0, 1, 2], [eve!]);
    await eve!.sync();
    const founder = await bookOf(0);
    const { runtime, book } = await bookOf(2);
    const sinceOf = (known: Book, me = runtime) =>
      teamsSinceReturn(me, known, scanBook(me, known));
    expect(sinceOf(founder.book, founder.runtime)).toBeUndefined();
    expect(sinceOf(book)?.size).toBe(1);
    const last = book.operations.at(-1)!;
    const signals = last.signals.with(2, core.recordOf(book.account));
    const lie = { ...last, signals };
    const others = book.operations.slice(0, -1);
    const uninvited = { ...book };
    delete uninvited.joined;
    // Next to the true report, and alone but against the invitation.
    expect(sinceOf({ ...uninvited, operations: [lie, ...book.operations] })?.size).toBe(
      1,
    );
    expect(sinceOf({ ...book, operations: [...others, lie] })?.size).toBe(1);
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

const isBad = ({ checked }: Item) => checked?.every(([, isGood]) => !isGood);

it('keeps what was found out about signatures', { timeout: PATIENCE }, async () => {
  const [ann, bob] = apps;
  const paid = await pay(ann!);
  await bob!.approve(id, paid);
  await replace([0, 1]);
  await repeatApproval(paid);
  const { requests } = await view(ann!);
  const { book } = await bookOf(0);
  const answers = book.items.flatMap(({ message, checked }) =>
    message.kind === 'approval' || message.kind === 'confirmation'
      ? [{ kind: message.kind, checked }]
      : [],
  );
  expect(answers.map(({ kind }) => kind)).toContain('confirmation');
  expect(answers.every(({ checked }) => checked?.length)).toBe(true);
  expect(book.items.filter((item) => isBad(item))).toHaveLength(1);
  const restarted = await people[0]!.start();
  await expect(restarted.sync()).resolves.toMatchObject([{ requests }]);
});

it('does not read the same operations twice', { timeout: PATIENCE }, async () => {
  const { runtime, book } = await bookOf(0);
  const first = scanBook(runtime, book);
  expect(scanBook(runtime, book)).toBe(first);
  await replace([0, 1]);
  await view(apps[0]!);
  const { book: later } = await bookOf(0);
  book.teams.push(...later.teams.slice(book.teams.length));
  const known = scanBook(runtime, book);
  book.operations.push(...later.operations);
  const { record } = scanBook(runtime, book);
  expect(record).not.toEqual(known.record);
  expect(record).toEqual(scanOperations(runtime, book, later.operations).record);
});
