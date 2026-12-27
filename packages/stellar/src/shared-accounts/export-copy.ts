import type { Runtime } from './book.js';
import { core } from './core.js';
import { accountAddress } from './members.js';
import { teamInForce, type Opened } from './workspace.js';

const COPY_VERSION = 1;

/** What the open exit needs: the network forgets the operations in which the notes and the record were published. */
export async function exportCopy(
  runtime: Runtime,
  { book, state }: Opened,
): Promise<string> {
  const { pool, registryContract } = runtime.config;
  const { record, money } = state;
  return core.toMessage({
    version: COPY_VERSION,
    poolContract: pool.address,
    registryContract,
    address: await accountAddress(book.account),
    account: book.account,
    ...(record ? { record } : {}),
    members: teamInForce(state).members,
    money,
  });
}
