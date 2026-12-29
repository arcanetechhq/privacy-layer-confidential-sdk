import type { sharedAccount } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createRuntime,
  type Book,
  type Runtime,
} from '../../src/shared-accounts/book.js';
import { post } from '../../src/shared-accounts/channels.js';
import { core, type SharedRequest } from '../../src/shared-accounts/core.js';
import type { SharedAccountsService } from '../../src/shared-accounts/service.js';
import { openStoreFile } from '../../src/shared-accounts/store.js';
import { Network, USDC } from './network.js';
import { Person, soon } from './person.js';

type Confirmation = sharedAccount.Confirmation;

const PATIENCE = 180_000;
const MINUTE = 60_000;

let network: Network;
let people: Person[];
let apps: SharedAccountsService[];
let id: string;
/** What Eve, a member with a changed application, has in hand. */
let evil: { runtime: Runtime; book: Book };

const places = (list: number[]) => list.map((place) => people[place]!.address);
const request = async (app: SharedAccountsService, requestId: string) => {
  const views = await app.sync();
  const { requests } = views.find((account) => account.id === id)!;
  return requests.find((known) => known.id === requestId)!;
};
const say = (message: Parameters<typeof post>[3]) =>
  post(evil.runtime, evil.book, evil.book.teams[0]!, message);
const evilNow = async () => {
  const file = await openStoreFile(evil.runtime);
  const store = await file.load();
  return { book: store.books[0]! };
};
/** Signed by Eve as it should be, but for a record that is not the next one. */
function falseConfirmation(book: Book, request: SharedRequest): Confirmation {
  const leaf = 5n;
  const approval = core.approvalMessage(book.account, request, book.teams[0]!.team);
  const rest = [...book.account.pool, leaf, ...request.newTeam!.by!];
  let [bound] = rest as [bigint];
  for (const next of rest.slice(1)) {
    bound = core.poseidon(bound, next);
  }
  const message = core.poseidon(0x50_53_41_4bn, approval, bound);
  return { leaf, ...core.signFieldMessage(evil.runtime.secret, message) };
}
const keyOf = (requestId: string) => BigInt(`0x${requestId}`);
const feedLengths = () => [...network.feeds.values()].map((feed) => feed.length);
const pay = () =>
  apps[0]!.pay(id, {
    kind: 'payment',
    recipient: people[3]!.address,
    asset: USDC,
    amount: 10n,
    expiresAt: soon(),
  });
const change = (members: number[]) =>
  apps[0]!.changeTeam(id, {
    members: places(members),
    threshold: 2,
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
  ({ id } = account);
  await apps[1]!.sync();
  await apps[2]!.sync();
  network.pay(account.address, 100n);
  const runtime = await createRuntime(people[2]!.config());
  const file = await openStoreFile(runtime);
  const store = await file.load();
  evil = { runtime, book: store.books[0]! };
}, PATIENCE);

describe('a member who says false things', { timeout: PATIENCE }, () => {
  it('cannot stop a cancellation for long by saying that they send', async () => {
    const [ann, bob] = apps;
    const requestId = await pay();
    await bob!.approve(id, requestId);
    const start = Date.now();
    const seen: boolean[] = [];
    for (let round = 0; round < 5; round += 1) {
      const now = start + round * 5 * MINUTE;
      await say({
        kind: 'sending',
        request: keyOf(requestId),
        until: BigInt(now + 5.9 * MINUTE),
      });
      people[0]!.overrides = { now: () => now };
      const app = await people[0]!.start();
      seen.push('sendingBy' in (await request(app, requestId)));
    }
    expect(seen).toEqual([true, true, true, false, false]);
    people[0]!.overrides = { now: () => start + 20 * MINUTE };
    const later = await people[0]!.start();
    await later.cancel(id, requestId);
    expect(await request(ann!, requestId)).toMatchObject({ status: 'cancelled' });
  });

  it('cannot confirm for the others or fill the channel of the next team', async () => {
    const [ann, bob, , dan] = apps;
    const requestId = await change([0, 1, 3]);
    await request(dan!, requestId);
    const keys = [people[1]!, people[3]!].map(({ secret }) => core.publicKey(secret));
    for (let round = 1n; round <= 10n; round += 1n) {
      for (const pub of keys) {
        const confirmation = { pub, R8: pub, S: round, leaf: round };
        await say({ kind: 'confirmation', request: keyOf(requestId), confirmation });
      }
    }
    const before = feedLengths();
    await request(ann!, requestId);
    const added = feedLengths().map((length, place) => length - before[place]!);
    expect(Math.max(...added)).toBeLessThanOrEqual(1);
    expect(await request(dan!, requestId)).toMatchObject({
      confirmedBy: [people[0]!.address],
      canConfirm: true,
    });
    await dan!.confirm(id, requestId);
    await bob!.confirm(id, requestId);
    await ann!.sync();
    expect(await request(dan!, requestId)).toMatchObject({
      confirmedBy: expect.arrayContaining(places([0, 1, 3])),
    });
    expect(await request(ann!, requestId)).toMatchObject({ approvedBy: places([0]) });
  });

  it('cannot move the time when a request was closed', async () => {
    const [ann, bob] = apps;
    const start = Date.now();
    const cancelled = await pay();
    await ann!.cancel(id, cancelled);
    const declined = await pay();
    await bob!.decline(id, declined);
    await apps[2]!.decline(id, declined);
    for (const requestId of [cancelled, declined]) {
      await say({ kind: 'decline', request: keyOf(requestId), at: 1n });
      await say({ kind: 'decline', request: keyOf(requestId) });
      await say({ kind: 'decline', request: keyOf(requestId), at: BigInt(Date.now()) });
      const { closedAt } = await request(ann!, requestId);
      expect(closedAt).toBeGreaterThanOrEqual(start);
    }
  });

  it('cannot hide the confirmation of a member behind a false one', async () => {
    const [ann, bob, , dan] = apps;
    const requestId = await change([0, 2, 3]);
    await apps[2]!.sync();
    const { book } = await evilNow();
    const found = book.items.flatMap(({ message }) =>
      message.kind === 'change' ? [message.request] : [],
    );
    await say({
      kind: 'confirmation',
      request: keyOf(requestId),
      confirmation: falseConfirmation(book, found[0]!),
    });
    await apps[2]!.confirm(id, requestId);
    await dan!.sync();
    await dan!.confirm(id, requestId);
    await ann!.sync();
    await bob!.approve(id, requestId);
    const { approvedBy } = await request(bob!, requestId);
    expect(approvedBy).toHaveLength(2);
  });

  it('cannot give a member the name of another one', async () => {
    const [bob, eve] = places([1, 2]) as [string, string];
    await say({ kind: 'people', people: [[bob, 'Bob']] });
    await say({ kind: 'people', people: [[bob, 'Eve']] });
    await say({ kind: 'people', people: [[eve, `${bob} (treasurer)`]] });
    await say({ kind: 'people', people: [[eve, 'E'.repeat(50_000)]] });
    for (const name of ['BOB', 'B\u200Bob', `${bob.slice(0, 6)}...${bob.slice(-4)}`]) {
      await say({ kind: 'people', people: [[eve, name]] });
    }
    const [view] = await apps[0]!.sync();
    expect(view!.names).toEqual({ [bob]: 'Bob' });
  });
});
