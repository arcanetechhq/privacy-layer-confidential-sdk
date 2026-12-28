import { hash } from '@stellar/stellar-sdk';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  readExitCopy,
  refreshCopy,
  type ExitCopy,
  type ExitPool,
} from '../../src/exit/index.js';
import type { SharedAccountsService } from '../../src/shared-accounts/service.js';
import { EURC, Network, USDC } from '../shared-accounts/network.js';
import { Person, soon } from '../shared-accounts/person.js';

const PATIENCE = 180_000;
const PASSWORD = 'four plain words';

let network: Network;
let ann: Person;
let bob: Person;
let eve: Person;
let shop: Person;
let annApp: SharedAccountsService;
let bobApp: SharedAccountsService;
let id: string;
let address: string;

/** A node that remembers everything from the given place on. */
const node = (oldest = 0): ExitPool => ({
  isUsed: async (_, nullifier) => network.spent.has(BigInt(`0x${nullifier}`)),
  poolSince: async (_, from) => {
    const { leaves, operations, notes, exits } = network.snapshot();
    const known = (index: number) => index >= Math.max(from, oldest);
    const told = new Set(
      [
        ...notes.map(({ index }) => index),
        ...operations.flatMap(({ at }) => [at, at + 1, at + 2, at + 3]),
      ].filter((index) => known(index)),
    );
    return {
      size: leaves.length,
      operations: operations.filter(({ at }) => known(at)),
      notes: notes.filter(({ index }) => known(index)),
      exits,
      isWhole: leaves.every(
        (leaf, index) => index < from || leaf === 0n || told.has(index),
      ),
    };
  },
});
const copyOf = async (app: SharedAccountsService) =>
  readExitCopy(await app.exportCopy(id, PASSWORD), PASSWORD);
const byText = (a: string, b: string) => a.localeCompare(b);
const amounts = ({ parts }: ExitCopy) =>
  parts.map(({ asset, amount }) => `${asset} ${amount}`).toSorted(byText);
const openings = ({ parts, recordNullifier, members, threshold }: ExitCopy) => ({
  recordNullifier,
  members,
  threshold,
  parts: parts.toSorted((a, b) => a.opening.leafIndex - b.opening.leafIndex),
});
const pay = async (amount = 10n) => {
  const requestId = await annApp.pay(id, {
    kind: 'payment',
    recipient: shop.address,
    asset: USDC,
    amount,
    expiresAt: soon(),
  });
  await bobApp.approve(id, requestId);
  await bobApp.send(id, requestId);
};
const changeTo = async (people: Person[], threshold = 2) => {
  const members = people.map((person) => person.address);
  const change = await annApp.changeTeam(id, {
    members,
    threshold,
    expiresAt: soon(),
  });
  await bobApp.sync();
  if (people.includes(bob)) {
    await bobApp.confirm(id, change);
  }
  await annApp.approve(id, change);
  await bobApp.approve(id, change);
  await bobApp.send(id, change);
};

beforeEach(async () => {
  network = new Network();
  const person = (name: string) => new Person(network, name).register();
  [ann, bob, eve, shop] = [person('ann'), person('bob'), person('eve'), person('shop')];
  annApp = await ann.start();
  const members = [ann, bob, eve].map((member) => member.address);
  ({ id, address } = await annApp.create({ name: 'Board', members, threshold: 2 }));
  network.pay(address, 100n);
  bobApp = await bob.start();
  await bobApp.sync();
}, PATIENCE);

describe('an older copy', { timeout: PATIENCE }, () => {
  it('becomes the same as a new one after payments and deposits', async () => {
    const old = await copyOf(annApp);
    await pay();
    network.pay(address, 7n, { asset: EURC });
    await pay(20n);
    network.pay(address, 5n);
    const { copy, mayLackMoney } = await refreshCopy(old, node());
    expect(mayLackMoney).toBe(false);
    expect(amounts(copy)).toEqual(
      [`${EURC} 7`, `${USDC} 5`, `${USDC} 70`].toSorted(byText),
    );
    expect(openings(copy)).toEqual(openings(await copyOf(annApp)));
    expect(network.spent.has(BigInt(`0x${copy.recordNullifier}`))).toBe(false);
  });

  it('that is still accepted gets the later payments', async () => {
    const old = await copyOf(annApp);
    network.pay(address, 5n);
    const { copy } = await refreshCopy(old, node());
    expect(copy.recordNullifier).toBe(old.recordNullifier);
    expect(amounts(copy)).toEqual([`${USDC} 100`, `${USDC} 5`]);
  });

  it('tells that some money may be missing when the node has forgotten a part', async () => {
    const old = await copyOf(annApp);
    network.pay(address, 5n);
    await pay();
    const forgotten = network.leaves.length;
    await pay(20n);
    const { copy, mayLackMoney } = await refreshCopy(old, node(forgotten));
    expect(mayLackMoney).toBe(true);
    expect(network.spent.has(BigInt(`0x${copy.recordNullifier}`))).toBe(false);
    for (const { nullifier } of copy.parts) {
      expect(network.spent.has(BigInt(`0x${nullifier}`))).toBe(false);
    }
  });

  it('tells when only a payment to the account is forgotten', async () => {
    const old = await copyOf(annApp);
    network.pay(address, 5n);
    const forgetful = node(network.leaves.length);
    const { copy, mayLackMoney } = await refreshCopy(old, forgetful);
    expect(copy.recordNullifier).toBe(old.recordNullifier);
    expect(mayLackMoney).toBe(true);
  });

  it('does not take a later record that is already used', async () => {
    const old = await copyOf(annApp);
    await pay();
    const forgotten = network.leaves.length;
    await pay();
    await pay();
    const { isUsed, poolSince } = node(forgotten);
    const partial: ExitPool = {
      isUsed,
      poolSince: async (pool, from) => {
        const since = await poolSince(pool, from);
        return { ...since, operations: since.operations.slice(0, 1), isWhole: false };
      },
    };
    await expect(refreshCopy(old, partial)).rejects.toMatchObject({
      code: 'copy_too_old',
    });
  });

  it('says so when the node remembers nothing useful', async () => {
    const old = await copyOf(annApp);
    await pay();
    await expect(refreshCopy(old, node(network.leaves.length))).rejects.toMatchObject({
      code: 'copy_too_old',
    });
  });

  it('keeps an account closed after a withdrawal without the services', async () => {
    const old = await copyOf(annApp);
    network.exit(address, BigInt(`0x${old.parts[0]!.nullifier}`));
    const { copy } = await refreshCopy(old, node());
    expect(copy.isClosed).toBe(true);
  });

  it('is refused with secrets of something else', async () => {
    const old = await copyOf(annApp);
    const wrong = { ...old, recordNullifier: hash(Buffer.from('x')).toString() };
    await expect(refreshCopy(wrong, node())).rejects.toMatchObject({
      code: 'bad_copy',
    });
    await expect(refreshCopy({ ...old, secrets: '{}' }, node())).rejects.toMatchObject({
      code: 'bad_copy',
    });
  });
});

describe('a copy made before a team change', { timeout: PATIENCE }, () => {
  it('opens nothing for a member who was removed', async () => {
    const eveApp = await eve.start();
    await eveApp.sync();
    const theirs = await copyOf(eveApp);
    await changeTo([ann, bob]);
    network.pay(address, 50n);
    await pay();
    await expect(refreshCopy(theirs, node())).rejects.toMatchObject({
      code: 'team_changed',
    });
    // Nor when the node has forgotten the change itself.
    const last = network.operations.at(-1)!;
    await expect(refreshCopy(theirs, node(last.at))).rejects.toMatchObject({
      code: 'copy_too_old',
    });
    await eveApp.sync();
    await expect(copyOf(eveApp)).rejects.toMatchObject({ code: 'not_in_team' });
  });

  it('is useless for those who stay too, and the application says so', async () => {
    const mine = await copyOf(annApp);
    await changeTo([ann, bob]);
    await expect(refreshCopy(mine, node())).rejects.toMatchObject({
      code: 'team_changed',
    });
    const [account] = await annApp.sync();
    expect(account!.oldCopy).toBe('useless');
  });

  it('is good when it already had the secrets of the next team', async () => {
    const members = [ann.address, bob.address];
    const change = await annApp.changeTeam(id, {
      members,
      threshold: 2,
      expiresAt: soon(),
    });
    const between = await copyOf(annApp);
    await bobApp.sync();
    await bobApp.confirm(id, change);
    await annApp.approve(id, change);
    await bobApp.approve(id, change);
    await bobApp.send(id, change);
    const { copy } = await refreshCopy(between, node());
    expect(copy.members).toEqual(members);
    expect(openings(copy)).toEqual(openings(await copyOf(annApp)));
  });
});
