import { Buffer } from 'buffer';
import { Networks } from '@stellar/stellar-sdk';
import { readExitCopy } from '../copy.js';
import { ExitNetwork } from '../network.js';
import { readExitRequest } from '../request.js';
import { element, field, files, show, tell, wayBack } from './dom.js';
import { showPrepare } from './prepare.js';
import { showReview } from './review.js';

type WayBack = ReturnType<typeof wayBack>;

/** Some code the page uses expects the `Buffer` of Node.js. Applications provide it, and a page alone does not. */
Object.assign(globalThis, { Buffer });

const NODES = new Map<string, string>([
  [Networks.PUBLIC, 'https://mainnet.sorobanrpc.com'],
  [Networks.TESTNET, 'https://soroban-testnet.stellar.org'],
]);

function start(): void {
  const node = element('input', {
    type: 'url',
    placeholder: 'A public node of this network',
  });
  const password = element('input', { type: 'password', autocomplete: 'off' });
  const connect = (networkPassphrase: string) => {
    const url = node.value.trim() || NODES.get(networkPassphrase);
    if (!url) {
      throw new Error(
        `Enter the address of a Stellar RPC node for "${networkPassphrase}".`,
      );
    }
    tell('Reading the network…', 'busy');
    return new ExitNetwork(url, networkPassphrase);
  };
  const open =
    <T extends { networkPassphrase: string }>(
      read: (text: string) => T | Promise<T>,
      next: (value: T, network: ExitNetwork, back: WayBack) => Promise<void>,
    ) =>
    async ([text = '']: string[]) => {
      const value = await read(text);
      await next(value, connect(value.networkPassphrase), wayBack());
      tell('');
    };
  show(
    element('h2', {}, 'Start'),
    field('Password of the copy', password),
    field(
      'I have a copy of the account',
      files(open((text) => readExitCopy(text, password.value), showPrepare)),
    ),
    field(
      'Somebody sent me a file to sign',
      files(
        open(readExitRequest, (request, network, back) =>
          showReview(request, { network, back, names: {} }),
        ),
      ),
    ),
    element(
      'details',
      {},
      element('summary', {}, 'Use another Stellar RPC node'),
      field('Address of the node', node),
    ),
  );
}

start();
