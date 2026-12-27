import { Buffer } from 'buffer';
import type { Runtime } from './book.js';
import {
  addressBytes,
  core,
  type OpenTeam,
  type RegistryEntry,
  type SharedAccount,
} from './core.js';
import { envelopeText } from './messages.js';
import { SharedAccountError } from './errors.js';
import { channelSeed, registrationKeypair, sealFor } from './secrets.js';

export const lookupAll = (
  runtime: Runtime,
  members: readonly string[],
): Promise<(RegistryEntry | undefined)[]> =>
  Promise.all(members.map((member) => runtime.config.pool.lookup(member)));

/** Registry entries of people who are about to be in a team. Everybody needs a private address first. */
export async function requireMembers(
  runtime: Runtime,
  members: readonly string[],
): Promise<RegistryEntry[]> {
  if (new Set(members).size !== members.length) {
    throw new SharedAccountError('bad_team', 'One member is in the list twice.');
  }
  const entries = await lookupAll(runtime, members);
  return entries.map((entry, place) => {
    if (!entry) {
      throw new SharedAccountError(
        'member_not_registered',
        `${members[place]} has no private address yet.`,
      );
    }
    return entry;
  });
}

export async function accountAddress(account: SharedAccount): Promise<string> {
  const keypair = await registrationKeypair(account);
  return keypair.publicKey();
}

const POLL_MS = 2000;
const POLL_ATTEMPTS = 45;

/** Writes the address of the account to the registry and reads it back. Nobody is invited before that:
 *  every invited person could write a wrong entry, and the entry is permanent. */
export async function registerAccount(
  runtime: Runtime,
  account: SharedAccount,
): Promise<void> {
  const { pool, relay, registryContract, signRegistration } = runtime.config;
  const keypair = await registrationKeypair(account);
  const owner = keypair.publicKey();
  if (!(await pool.lookup(owner))) {
    const authorization = await signRegistration({
      signerSeed: keypair.rawSecretKey(),
      registryContract,
      owner,
      publicKey: account.address.pub,
      nkCommit: account.id,
      proof: core.registrationProof(
        account,
        addressBytes(owner),
        addressBytes(registryContract),
      ),
    });
    await relay.registerAddress(authorization);
  }
  for (let attempt = 1; ; attempt += 1) {
    const entry = await pool.lookup(owner);
    if (entry || attempt === POLL_ATTEMPTS) {
      return core.checkRegistration(account, entry);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

/** Tells people where the messages of the team are. The feed of invitations shows neither who is invited nor by whom. */
export async function invite(
  runtime: Runtime,
  team: OpenTeam,
  people: readonly RegistryEntry[],
): Promise<void> {
  const { exchange, pool, prover } = runtime.config;
  const seed = await channelSeed(team.epochSecret);
  const text = envelopeText({
    pool: pool.address,
    seed: Buffer.from(seed).toString('hex'),
  });
  for (const { pub } of people) {
    await exchange.invite(await sealFor(prover.sharedKey, pub, text));
  }
}
