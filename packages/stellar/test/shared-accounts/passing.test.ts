import { gzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import { sharedAccount as core } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { createRuntime } from '../../src/shared-accounts/book.js';
import {
  SharedAccountExchangeError,
  type SharedAccountExchange,
} from '../../src/shared-accounts/exchange.js';
import { sealSigned, signMessage } from '../../src/shared-accounts/messages.js';
import {
  openAll,
  readParcel,
  sealAll,
  writeParcel,
} from '../../src/shared-accounts/parcel.js';
import { buildMerge, buildPayment } from '../../src/shared-accounts/requests.js';
import { channelSeed, openChannel } from '../../src/shared-accounts/secrets.js';
import type { SharedAccountsService } from '../../src/shared-accounts/service.js';
import { openStoreFile } from '../../src/shared-accounts/store.js';
import { Network, USDC } from './network.js';
import { Person, soon } from './person.js';

const PATIENCE = 180_000;
const no = () => Promise.reject(new SharedAccountExchangeError('unavailable', 0));
const full = () => Promise.reject(new SharedAccountExchangeError('feed_full', 507));

let network: Network;
let people: Record<'ann' | 'bob' | 'eve' | 'dan', Person>;
let shop: Person;

const appOf = async (
  person: Person,
  exchange: Partial<SharedAccountExchange> = {},
): Promise<SharedAccountsService> => {
  person.overrides = { exchange: { ...network.exchange(), ...exchange } };
  return person.start();
};
const down = { append: no, read: no, invite: no, readInvitations: no };
const only = async (app: SharedAccountsService) => {
  const [account] = await app.sync();
  return account!;
};
const sent = () => [...network.feeds.values()].flat().length;
const storedBy = async (person: Person) => {
  const file = await openStoreFile(await createRuntime(person.config()));
  const { books } = await file.load();
  return books[0]!;
};
const pay = (app: SharedAccountsService, id: string, amount = 10n) =>
  app.pay(id, {
    kind: 'payment',
    recipient: shop.address,
    asset: USDC,
    amount,
    expiresAt: soon(),
  });

const firstChannel = async () => {
  const { teams } = await storedBy(people.ann);
  return openChannel(await channelSeed(teams[0]!.team.epochSecret));
};
const forge = async (
  by: Person,
  message: Parameters<typeof signMessage>[2],
  damage = (signed: Awaited<ReturnType<typeof signMessage>>) => signed,
) => {
  const channel = await firstChannel();
  const signed = damage(await signMessage(channel, by.secret, message));
  const body = await sealAll(channel, [signed]);
  return writeParcel([{ kind: 'messages', body }]);
};
const payment = async () =>
  buildPayment(await createRuntime(people.ann.config()), {
    kind: 'payment',
    recipient: people.ann.address,
    asset: USDC,
    amount: 100n,
    expiresAt: soon(),
  });
const hexOf = (value: bigint) => value.toString(16).padStart(64, '0');

beforeEach(() => {
  network = new Network();
  const person = (name: string) => new Person(network, name).register();
  people = {
    ann: person('ann'),
    bob: person('bob'),
    eve: person('eve'),
    dan: person('dan'),
  };
  shop = person('shop');
});

const create = async (app: SharedAccountsService, names: ('ann' | 'bob' | 'eve')[]) => {
  const members = names.map((name) => people[name].address);
  const account = await app.create({ name: 'Board', members, threshold: 2 });
  network.pay(account.address, 100n);
  return account.id;
};

describe('without the exchange', { timeout: PATIENCE }, () => {
  it('an account is created, found and used with files alone', async () => {
    const ann = await appOf(people.ann, down);
    const id = await create(ann, ['ann', 'bob']);
    const mine = await only(ann);
    expect(ann.isExchangeReachable).toBe(false);
    expect(mine).toMatchObject({ unsentInvitations: 2, canExportInvitation: true });

    const bob = await appOf(people.bob, down);
    expect(await bob.sync()).toEqual([]);
    const opened = await bob.openFile(await ann.exportInvitation(id));
    expect(opened).toEqual({ accountId: id });
    expect(await only(bob)).toMatchObject({ status: 'new', isMember: true });

    const requestId = await pay(ann, id);
    const { requests } = await only(ann);
    expect(requests).toMatchObject([{ isUnsent: true }]);
    const text = await ann.exportRequest(id, requestId);
    expect(await bob.openFile(text)).toEqual({ accountId: id, requestId });
    const shown = people.bob.shown.length;
    await bob.approve(id, requestId);
    expect(people.bob.shown).toHaveLength(shown + 1);
    await bob.send(id, requestId);
    expect(await only(ann)).toMatchObject({
      balances: [{ amount: 90n }],
      requests: [{ status: 'done' }],
    });
  });

  it('an invitation waits until the account can be read there', async () => {
    const append = no;
    const ann = await appOf(people.ann, { append });
    await create(ann, ['ann', 'bob']);
    await only(ann);
    expect(network.invitations).toHaveLength(0);
    await only(await appOf(people.ann));
    expect(network.invitations.length).toBeGreaterThan(0);
  });

  it('a long time without the exchange still gives a file that opens', async () => {
    const ann = await appOf(people.ann, down);
    const id = await create(ann, ['ann', 'bob']);
    for (let count = 0; count < 110; count += 1) {
      await ann.rename(id, `Board ${count}`);
    }
    const requestId = await pay(ann, id);
    const bob = await appOf(people.bob, down);
    const opened = await bob.openFile(await ann.exportRequest(id, requestId));
    expect(opened).toEqual({ accountId: id, requestId });
  });

  it('a request alone brings a member who does not know the account yet', async () => {
    const ann = await appOf(people.ann, down);
    const id = await create(ann, ['ann', 'bob']);
    const requestId = await pay(ann, id);
    const bob = await appOf(people.bob, down);
    await bob.openFile(await ann.exportRequest(id, requestId));
    await bob.approve(id, requestId);
    await expect(bob.send(id, requestId)).resolves.toHaveProperty('txHash');
  });

  it('a member who fills the channel can be removed', async () => {
    const start = await appOf(people.ann);
    const id = await create(start, ['ann', 'bob', 'eve']);
    for (const name of ['bob', 'eve'] as const) {
      await only(await appOf(people[name]));
    }
    const ann = await appOf(people.ann, { append: full, invite: full });
    const bob = await appOf(people.bob, { append: full, invite: full });
    const dan = await appOf(people.dan, { append: full, invite: full });
    const members = (['ann', 'bob', 'dan'] as const).map(
      (name) => people[name].address,
    );
    const change = await ann.changeTeam(id, {
      members,
      threshold: 2,
      expiresAt: soon(),
    });
    const first = await ann.exportRequest(id, change);
    expect(await dan.openFile(first)).toEqual({ accountId: id, requestId: change });
    await dan.confirm(id, change);
    await bob.openFile(first);
    await bob.confirm(id, change);
    await bob.openFile(await dan.exportRequest(id, change));
    await bob.approve(id, change);
    await ann.openFile(await bob.exportRequest(id, change));
    await ann.approve(id, change);
    await ann.send(id, change);
    expect(await only(dan)).toMatchObject({ isMember: true });
    const eve = await appOf(people.eve);
    expect(await only(eve)).toMatchObject({ isMember: false });
  });
});

describe('when the exchange works again', { timeout: PATIENCE }, () => {
  it('gets everything once and in order', async () => {
    const start = await appOf(people.ann);
    const id = await create(start, ['ann', 'bob']);
    const bob = await appOf(people.bob);
    await only(bob);
    const before = sent();
    const offline = await appOf(people.ann, { append: full });
    const requestId = await pay(offline, id);
    for (const name of ['A', 'B', 'A']) {
      await offline.rename(id, name);
    }
    expect(sent()).toBe(before);
    await bob.openFile(await offline.exportRequest(id, requestId));

    const ann = await appOf(people.ann);
    await only(ann);
    const after = sent();
    expect(after).toBeGreaterThan(before);
    await only(ann);
    expect(sent()).toBe(after);
    for (const app of [ann, bob]) {
      const account = await only(app);
      expect(account).toMatchObject({ name: 'A' });
      expect(account.requests).toHaveLength(1);
      expect(account.requests[0]).toMatchObject({
        isUnsent: false,
        approvedBy: [people.ann.address],
      });
    }
  });

  it('does not store a repeated answer, and stops sending what is refused for good', async () => {
    const start = await appOf(people.ann);
    const id = await create(start, ['ann', 'bob']);
    const bob = await appOf(people.bob);
    await only(bob);
    let tries = 0;
    const append = () => {
      tries += 1;
      return Promise.reject(new SharedAccountExchangeError('too_large', 413));
    };
    const ann = await appOf(people.ann, { append });
    const requestId = await pay(ann, id);
    const before = tries;
    expect(await only(ann)).toMatchObject({ requests: [{ isUnsent: true }] });
    expect(tries).toBe(before);

    await bob.openFile(await ann.exportRequest(id, requestId));
    const { items } = await storedBy(people.ann);
    const approval = items.find(({ message }) => message.kind === 'approval');
    const channel = await firstChannel();
    for (let copy = 0; copy < 3; copy += 1) {
      const sealed = await sealSigned(channel, approval!.signed!);
      await network.exchange().append(channel, sealed);
    }
    await only(bob);
    const stored = await storedBy(people.bob);
    expect(
      stored.items.filter(({ message }) => message.kind === 'approval'),
    ).toHaveLength(1);
  });

  it('does not repeat messages after a page that failed', async () => {
    const ann = await appOf(people.ann);
    const id = await create(ann, ['ann', 'bob']);
    await pay(ann, id);
    await pay(ann, id);
    let pages = 0;
    const real = network.exchange();
    const read: SharedAccountExchange['read'] = (channel, after) => {
      pages += 1;
      return pages === 3 ? no() : real.read(channel, after);
    };
    const bob = await appOf(people.bob, { read });
    await bob.sync();
    await bob.sync();
    const { items } = await storedBy(people.bob);
    const requests = items.filter(({ message }) => message.kind === 'request');
    expect(requests).toHaveLength(2);
  });
});

describe('a file', { timeout: PATIENCE }, () => {
  let ann: SharedAccountsService;
  let bob: SharedAccountsService;
  let id: string;
  let text: string;
  let requestId: string;

  beforeEach(async () => {
    ann = await appOf(people.ann);
    id = await create(ann, ['ann', 'bob']);
    bob = await appOf(people.bob, down);
    await bob.openFile(await ann.exportInvitation(id));
    requestId = await pay(ann, id);
    text = await ann.exportRequest(id, requestId);
  }, PATIENCE);

  it('fits into a link and shows nothing', () => {
    expect(text.length).toBeLessThan(4000);
    expect(text).toMatch(/^[\w-]+$/u);
    const bytes = Buffer.from(text, 'base64url').toString('latin1');
    for (const secret of [people.ann.address, shop.address, USDC, id, requestId]) {
      expect(bytes).not.toContain(secret);
    }
  });

  it('opens nothing for others', async () => {
    const eve = await appOf(people.eve);
    await expect(eve.openFile(text)).rejects.toMatchObject({ code: 'not_for_you' });
    expect(await eve.sync()).toEqual([]);
  });

  it('has only a few introductions looked at', async () => {
    const parts = readParcel(await ann.exportInvitation(id));
    const channel = await firstChannel();
    const [good] = (await openAll(channel, parts.at(-1)!.body))!;
    const { signature } = await signMessage(channel, people.eve.secret, {
      kind: 'opened',
    });
    const withBad = async (count: number) => {
      const bad = Array.from({ length: count }, () => ({ ...good!, signature }));
      const body = await sealAll(channel, [...bad, good!]);
      return writeParcel([...parts.slice(0, -1), { kind: 'messages', body }]);
    };
    const newcomer = async () => {
      people.bob.stored.clear();
      return appOf(people.bob, down);
    };
    const first = await newcomer();
    await expect(first.openFile(await withBad(3))).rejects.toMatchObject({
      code: 'not_for_you',
    });
    const second = await newcomer();
    expect(await second.openFile(await withBad(2))).toEqual({ accountId: id });
  });

  it('is refused when it is damaged', async () => {
    const parts = readParcel(text);
    const spoiled = parts.map(({ kind, body }) => {
      const copy = Buffer.from(body);
      copy.writeUInt8(copy.readUInt8(copy.length - 1) ^ 1, copy.length - 1);
      return { kind, body: copy };
    });
    await expect(bob.openFile(writeParcel(spoiled))).rejects.toMatchObject({
      code: 'not_for_you',
    });
    for (const wrong of ['', 'abc', '{}', text.slice(0, -40), `${text}AAAA`]) {
      await expect(bob.openFile(wrong)).rejects.toMatchObject({ code: 'bad_file' });
    }
  });

  it('leads to no request when it brings only an answer', async () => {
    const { items } = await storedBy(people.ann);
    const { message } = items.find((item) => item.message.kind === 'approval')!;
    const lonely = await forge(people.ann, message);
    expect(await bob.openFile(lonely)).toEqual({ accountId: id });
  });

  it('can be opened twice', async () => {
    await bob.openFile(text);
    await bob.openFile(text);
    const [account] = await bob.list();
    expect(account!.requests).toHaveLength(1);
    expect(account!.requests[0]!.approvedBy).toEqual([people.ann.address]);
    const { items } = await storedBy(people.bob);
    const texts = items.flatMap(({ signed }) => signed?.text ?? []);
    expect(new Set(texts).size).toBe(texts.length);
  });

  it('does not bring back a request its author has cancelled', async () => {
    await ann.cancel(id, requestId);
    await bob.openFile(await ann.exportRequest(id, requestId));
    await bob.openFile(text);
    const [account] = await bob.list();
    expect(account!.requests).toMatchObject([{ status: 'cancelled' }]);
  });

  describe('made by a changed application', () => {
    it('gets no signature for a payment called a merge', async () => {
      const paid = await payment();
      const lie = { ...paid, purpose: 'merge' as const, asset: USDC };
      await bob.openFile(await forge(people.ann, lie));
      const [account] = await bob.list();
      expect(account!.requests.at(-1)).toMatchObject({ kind: 'payment' });
      await expect(bob.approve(id, hexOf(paid.request.id))).rejects.toMatchObject({
        code: 'payee_changed',
      });
    });

    it('is not heard when somebody else signed it', async () => {
      const by = await createRuntime(people.ann.config());
      const merge = buildMerge(by, USDC, soon());
      await expect(bob.openFile(await forge(people.eve, merge))).rejects.toMatchObject({
        code: 'not_for_you',
      });
      const other = core.toMessage(buildMerge(by, USDC, soon()));
      const text = await forge(people.ann, merge, (signed) => ({
        ...signed,
        text: other,
      }));
      await expect(bob.openFile(text)).rejects.toMatchObject({ code: 'not_for_you' });
    });

    it('cannot stop a request from being passed on', async () => {
      const channel = await firstChannel();
      const request = BigInt(`0x${requestId}`);
      const text = core.toMessage({ kind: 'decline', request });
      const other = await openStoreFile(await createRuntime(people.ann.config()));
      const { books, ...state } = await other.load();
      const { team } = books[0]!.teams[0]!;
      for (let count = 0; count < 120; count += 1) {
        books[0]!.items.push({
          team: team.hash,
          from: network.registry.get(people.bob.address)!.pub,
          message: { kind: 'decline', request },
          signed: { text: `${text}${' '.repeat(count)}`, signature: {} as never },
        });
      }
      await other.save({ ...state, books });
      const again = await appOf(people.ann);
      const part = readParcel(await again.exportRequest(id, requestId)).at(-1)!;
      const messages = await openAll(channel, part.body);
      expect(messages!.length).toBeLessThan(10);
    });

    it('cannot make the others keep a very long name', async () => {
      const name = 'x'.repeat(10_000);
      const long = await forge(people.ann, { kind: 'rename', name });
      await expect(bob.openFile(long)).rejects.toMatchObject({ code: 'not_for_you' });
    });

    it('has a limited number of messages', async () => {
      const channel = await firstChannel();
      const one = await signMessage(channel, people.ann.secret, { kind: 'opened' });
      const body = await sealAll(
        channel,
        Array.from({ length: 101 }, () => one),
      );
      const short = await sealAll(channel, [one]);
      const many = Array.from({ length: 9 }, () => short);
      for (const bodies of [[body], many]) {
        const parts = bodies.map((each) => ({
          kind: 'messages' as const,
          body: each,
        }));
        await expect(bob.openFile(writeParcel(parts))).rejects.toMatchObject({
          code: 'bad_file',
        });
      }
    });

    it('cannot fill the memory', async () => {
      const channel = await firstChannel();
      const spaces = Buffer.alloc(8_000_000, 0x20);
      const list = Buffer.concat([Buffer.from('['), spaces, Buffer.from(']')]);
      const bomb = await channel.seal(gzipSync(list));
      await expect(
        bob.openFile(writeParcel([{ kind: 'messages', body: bomb }])),
      ).rejects.toMatchObject({ code: 'bad_file' });
    });
  });
});
