import { hash, Keypair, Networks, StrKey } from '@stellar/stellar-sdk';
import { beforeAll, describe, expect, it } from 'vitest';
import { exitCall } from '../../src/exit/call.js';
import {
  joinExits,
  prepareExit,
  readExitCopy,
  readExitDetails,
  readExitRequest,
  signExit,
  type ExitCopy,
  type ExitRequest,
} from '../../src/exit/index.js';
import { EURC, Network, POOL, REGISTRY, USDC } from '../shared-accounts/network.js';
import { sealCopy } from '../../src/exit/sealed-copy.js';
import { Person } from '../shared-accounts/person.js';

const bytes = (byte: number) => byte.toString(16).padStart(2, '0').repeat(32);
const pair = (byte: number) => ({ x: bytes(byte), y: bytes(byte + 1) });
const account = (byte: number) => StrKey.encodeEd25519PublicKey(Buffer.alloc(32, byte));
const outside = Keypair.random().publicKey();
const signer = (person: Person) => ({
  address: person.address,
  signAuthEntry: async (preimage: string) =>
    Buffer.from(person.wallet.sign(hash(Buffer.from(preimage, 'base64')))).toString(
      'base64',
    ),
});
const travel = (request: ExitRequest) => readExitRequest(JSON.stringify(request));

let people: Person[];
const PASSWORD = 'four plain words';
let sealed: string;
let copy: ExitCopy;
let request: ExitRequest;

const prepare = (over: Partial<Parameters<typeof prepareExit>[0]> = {}) =>
  prepareExit({
    copy,
    parts: copy.parts,
    to: outside,
    signers: people.slice(0, 2).map(({ address }) => address),
    validUntilLedger: 1000,
    ...over,
  });

beforeAll(async () => {
  const network = new Network();
  people = ['ann', 'bob', 'eve'].map((name) => new Person(network, name).register());
  const app = await people[0]!.start();
  const members = people.map(({ address }) => address);
  const created = await app.create({ name: 'Board', members, threshold: 2 });
  network.pay(created.address, 100n);
  network.pay(created.address, 7n, { asset: EURC });
  sealed = await app.exportCopy(created.id, PASSWORD);
  copy = await readExitCopy(sealed, PASSWORD);
  request = prepare();
}, 60_000);

describe('copy of a shared account', { timeout: 60_000 }, () => {
  it('names the account, the team and every part of the money', () => {
    expect(copy).toMatchObject({
      poolContract: POOL,
      registryContract: REGISTRY,
      networkPassphrase: Networks.TESTNET,
      threshold: 2,
    });
    expect(copy.members).toHaveLength(3);
    expect(copy.parts.map(({ asset, amount }) => [asset, amount])).toEqual([
      [USDC, '100'],
      [EURC, '7'],
    ]);
  });

  it('shows nothing without the password', async () => {
    for (const visible of [copy.address, copy.members[0]!, copy.recordNullifier]) {
      expect(sealed).not.toContain(visible);
    }
    await expect(readExitCopy(sealed, `${PASSWORD}!`)).rejects.toMatchObject({
      code: 'wrong_password',
    });
    expect(await sealCopy('same', PASSWORD)).not.toBe(await sealCopy('same', PASSWORD));
  });

  it('is not made with a short password and not read unsealed', async () => {
    await expect(sealCopy('{}', 'elevenchars')).rejects.toMatchObject({
      code: 'weak_password',
    });
    await expect(readExitCopy(JSON.stringify(copy), PASSWORD)).rejects.toMatchObject({
      code: 'bad_copy',
    });
  });

  it('is refused when something in it is damaged', async () => {
    const text = JSON.stringify(copy);
    for (const broken of [
      '',
      'null',
      '{}',
      text.replace('"version":1', '"version":2'),
      text.replace('"threshold":2', '"threshold":4'),
      text.replace('"amount":"100"', '"amount":"-1"'),
      text.replace(copy.recordNullifier, 'zz'),
      text.replace(copy.members[0]!, 'GABC'),
    ]) {
      const damaged = await sealCopy(broken, PASSWORD);
      await expect(readExitCopy(damaged, PASSWORD)).rejects.toThrow('not a copy');
    }
  });
});

describe('call of the pool', () => {
  it('is what the interface of the contract describes', () => {
    // Hashes of the same calls made from the interface inside the compiled contract.
    const calls = [undefined, 9].map((stateLeaf) =>
      exitCall({
        pool: StrKey.encodeContract(Buffer.alloc(32, 40)),
        signers: [account(30), account(31)],
        to: account(32),
        opening: {
          note: {
            value: bytes(1),
            secret: bytes(2),
            nullifier: bytes(3),
            owner_pub_x: bytes(4),
            owner_pub_y: bytes(5),
            owner_mode: bytes(0),
            nk_commit: bytes(6),
            asset_hi: bytes(7),
            asset_lo: bytes(8),
            application_id: bytes(9),
          },
          leafIndex: 12,
          account: {
            nullifier_key: bytes(10),
            genesis_policy: bytes(11),
            genesis_view: pair(12),
            members: [pair(14), pair(16)],
            threshold: 2,
            epoch_commit: bytes(18),
            view: pair(19),
            state_leaf: stateLeaf,
            state_blind: bytes(21),
          },
        },
      }),
    );
    expect(
      calls.map((call) => Buffer.from(hash(call.toXdr())).toString('hex')),
    ).toEqual([
      '00cb1db3469a98988a98fe32e8e2b940f31aa1e2ddf81ccc3de2373556907757',
      'f4d75026ffcde920d9226d9121197a89e0e20ecf8f43b8736e22c381a7a8d7f8',
    ]);
  });
});

describe('request to withdraw', () => {
  it('shows what the calls do', () => {
    expect(readExitDetails(travel(request))).toEqual({
      pool: POOL,
      to: outside,
      parts: [
        { asset: USDC, amount: 100n },
        { asset: EURC, amount: 7n },
      ],
      signers: people.slice(0, 2).map(({ address }) => address),
      signedBy: [],
      validUntilLedger: 1000,
      networkPassphrase: Networks.TESTNET,
    });
  });

  it('refuses addresses where the money would be lost', () => {
    for (const to of [copy.address, POOL, REGISTRY, USDC, 'GABC', '']) {
      expect(() => prepare({ to })).toThrow(
        expect.objectContaining({ code: 'bad_destination' }),
      );
    }
  });

  it('refuses a wrong list of signers and an empty withdrawal', () => {
    const [ann, bob] = people.map(({ address }) => address);
    for (const signers of [[ann!], [ann!, ann!], [ann!, outside], []]) {
      expect(() => prepare({ signers })).toThrow(
        expect.objectContaining({ code: 'wrong_signers' }),
      );
    }
    expect(() => prepare({ parts: [] })).toThrow(
      expect.objectContaining({ code: 'nothing_to_withdraw' }),
    );
    expect(prepare({ signers: [ann!, bob!] }).calls).toHaveLength(2);
  });

  it('collects signatures in any order', async () => {
    const [ann, bob] = people;
    const byAnn = travel(await signExit(travel(request), signer(ann!)));
    const byBob = travel(await signExit(travel(request), signer(bob!)));
    expect(readExitDetails(byAnn).signedBy).toEqual([ann!.address]);
    expect(readExitDetails(joinExits([byBob, byAnn])).signedBy).toEqual([
      ann!.address,
      bob!.address,
    ]);
  });

  it('refuses a stranger and a wrong signature', async () => {
    const [ann, bob, eve] = people;
    await expect(signExit(request, signer(eve!))).rejects.toMatchObject({
      code: 'not_a_signer',
    });
    const { signAuthEntry } = signer(bob!);
    await expect(
      signExit(request, { address: ann!.address, signAuthEntry }),
    ).rejects.toThrow();
  });

  it('does not count signatures given for something else', async () => {
    const [ann] = people;
    const other = await signExit(
      prepare({ to: Keypair.random().publicKey() }),
      signer(ann!),
    );
    const swapped = travel({ ...request, signatures: other.signatures });
    expect(readExitDetails(swapped).signedBy).toEqual([]);
    expect(() => joinExits([request, other])).toThrow(
      expect.objectContaining({ code: 'different_requests' }),
    );
  });

  it('refuses calls that do not agree', () => {
    const thief = prepare({ to: Keypair.random().publicKey() });
    const mixed = { ...request, calls: [request.calls[0]!, thief.calls[1]!] };
    for (const text of [
      '',
      '{}',
      JSON.stringify(mixed),
      JSON.stringify({ ...request, calls: [] }),
    ]) {
      expect(() => readExitRequest(text)).toThrow(
        expect.objectContaining({ code: 'bad_request' }),
      );
    }
  });
});
