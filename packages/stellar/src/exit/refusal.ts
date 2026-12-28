import { ExitError } from './exit-error.js';

/** Contract errors that people can do something about. */
const REASONS = new Map([
  ['6', 'There is no such account. A new account can receive only XLM.'],
  ['13', 'The destination cannot hold this token yet: it has no trustline for it.'],
  [
    '10001',
    'This money was already withdrawn, or the team was changed after the copy was made.',
  ],
  [
    '10023',
    'The pool does not know this account. The copy is for another pool or is damaged.',
  ],
  [
    '10024',
    'One of the signers is not in the team, or has another key in the registry.',
  ],
  ['10025', 'The destination cannot receive this money.'],
  ['10026', 'The destination, a signer or the account is blocked.'],
  ['10027', 'A signer or the account was registered too recently. Try again later.'],
]);

/** The money has left, or these very signatures were used: a signature works once. */
export const isGone = (detail: string): boolean =>
  /Error\((?:Contract, #10001|Auth, ExistingValue)\)/u.test(detail);

export function refusal(detail: string): ExitError {
  const code = /Error\(Contract, #(\d+)\)/u.exec(detail)?.[1] ?? '';
  const [firstLine = ''] = detail.split('\n');
  return new ExitError(
    'refused',
    REASONS.get(code) ?? `The network refused: ${firstLine}`,
  );
}
