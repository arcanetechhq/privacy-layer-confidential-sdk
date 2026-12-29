import { EXIT_COPY_VERSION, type ExitCopy } from '../exit/copy.js';
import { partsOf } from '../exit/parts.js';
import { sealCopy } from '../exit/sealed-copy.js';
import type { Runtime } from './book.js';
import { isClosed } from './closing.js';
import { copyMark } from './copy-mark.js';
import { core, fieldHex } from './core.js';
import { SharedAccountError } from './errors.js';
import { accountAddress } from './members.js';
import { peopleOf } from './names.js';
import { teamInForce, type Opened } from './workspace.js';

/** The network forgets the operations in which the money and the team were published. This copy does not. */
export async function exportCopy(
  runtime: Runtime,
  { book, state, snapshot }: Opened,
  password: string,
): Promise<string> {
  const { account } = book;
  const { record, money } = state;
  const { team, members } = teamInForce(state);
  if (record === undefined) {
    throw new SharedAccountError('not_in_team', 'You are not in the team in force.');
  }
  const copy: ExitCopy = {
    version: EXIT_COPY_VERSION,
    networkPassphrase: runtime.config.networkPassphrase,
    poolContract: runtime.config.pool.address,
    registryContract: runtime.config.registryContract,
    address: await accountAddress(account),
    members: [...members],
    names: Object.fromEntries(
      peopleOf(book).filter(([address]) => members.includes(address)),
    ),
    threshold: Number(team.threshold),
    recordNullifier: fieldHex(core.recordOf(account, record)),
    isClosed: isClosed(book),
    poolSize: snapshot.leaves.length,
    parts: partsOf({ account, record, money }),
    secrets: core.toMessage({
      account,
      record,
      money,
      teams: book.teams.map(({ team: known, members: wallets }) => ({
        team: known,
        members: wallets,
      })),
    }),
  };
  const sealed = await sealCopy(JSON.stringify(copy), password);
  book.lastCopy = copyMark(book, state);
  return sealed;
}
