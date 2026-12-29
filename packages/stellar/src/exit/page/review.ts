import type { DestinationWarning, ExitNetwork } from '../network.js';
import {
  joinExits,
  readExitDetails,
  readExitRequest,
  signExit,
  type ExitRequest,
} from '../request.js';
import {
  action,
  closeWayBack,
  element,
  facts,
  files,
  list,
  person,
  save,
  show,
  tell,
} from './dom.js';
import { describeMoney } from './money.js';
import { connectWallet } from './wallet.js';

const WARNINGS: Record<DestinationWarning, string> = {
  no_such_account:
    'There is no such account on the network yet. Check every character. A new account can receive only XLM, and at least 1 XLM.',
  contract:
    'This is a contract, not an ordinary account. If it cannot send tokens on, the money is lost.',
  issuer:
    'This account issues one of these tokens. Tokens sent to their issuer are destroyed.',
};

const ALWAYS = [
  'This cannot be undone. Compare the destination with its owner by phone or in person.',
  'If the destination is an exchange that asks for a memo, stop. This withdrawal has no memo, so the exchange may not credit the money.',
  'The withdrawal is public. The members, the threshold, the amounts and the key of the account stay on the network forever.',
  'The first withdrawal closes the account for good: no more payments, no changes of the team, no new money to its address. Withdraw everything and open a new account. Money that still arrives can be withdrawn here with a new copy.',
  'Everyone who paid this account will be able to see when their payment was spent, also in the past.',
];

export type Place = {
  network: ExitNetwork;
  /** Shows what was before, for example to correct the destination. */
  back: () => HTMLElement;
  /** From the own copy. A file from somebody else has only addresses. */
  names: Readonly<Record<string, string>>;
};

const signersOf = (request: ExitRequest, names: Place['names']) => {
  const { signers, signedBy } = readExitDetails(request);
  return signers.map((signer) =>
    element(
      'div',
      {},
      person(signer, names),
      signedBy.includes(signer) ? ' ✓ signed' : ' has not signed',
    ),
  );
};

/** Sends the parts one by one. What was sent stays sent, so each one is shown at once. */
async function send(request: ExitRequest, place: Place): Promise<void> {
  const payer = await connectWallet(request.networkPassphrase);
  closeWayBack();
  place.back = () => element('span');
  const total = request.calls.length;
  let sent = 0;
  const report = element('ul', {});
  document.querySelector('main')?.append(report);
  await place.network.submit(request, payer, (txHash) => {
    sent += 1;
    report.append(element('li', {}, `Transaction ${sent} of ${total}: ${txHash}`));
    tell(`Withdrawn: ${sent} of ${total}.`, 'busy');
  });
  const rest = sent < total ? ' The other parts had left before.' : '';
  tell(
    `Everything in this request is withdrawn.${rest} The account is closed now. Do not send money to its address. If some still arrives, withdraw it here with a new copy.`,
    'done',
  );
}

async function sign(request: ExitRequest, place: Place): Promise<void> {
  const wallet = await connectWallet(request.networkPassphrase);
  const total = request.calls.length;
  tell(`Confirm in the wallet: ${total} signatures.`, 'busy');
  const signed = await signExit(request, wallet);
  await showReview(signed, place);
  const { signers, signedBy } = readExitDetails(signed);
  const next =
    signedBy.length === signers.length
      ? 'Everybody has signed. Send it now.'
      : 'Save the file and give it to the others.';
  tell(`Signed. ${next}`, 'done');
}

function controls(request: ExitRequest, place: Place): HTMLElement {
  const { signers, signedBy } = readExitDetails(request);
  const read = element('input', { type: 'checkbox' });
  const canSend = signedBy.length === signers.length;
  const guarded = (run: () => Promise<void>) => () => {
    if (!read.checked) {
      throw new Error('First confirm that you have checked the destination.');
    }
    return run();
  };
  return element(
    'section',
    {},
    element(
      'label',
      { className: 'check' },
      read,
      'I have checked the amount and every character of the destination.',
    ),
    element(
      'div',
      { className: 'buttons' },
      canSend
        ? action(
            'Send',
            guarded(() => send(request, place)),
            'primary',
          )
        : action(
            'Sign with the wallet',
            guarded(() => sign(request, place)),
            'primary',
          ),
      action('Save the file', () => {
        save(`withdrawal-${signedBy.length}-signed.json`, JSON.stringify(request));
        tell('Give this file only to the members: it opens the account.');
      }),
    ),
    element('h3', {}, 'Add files signed by others'),
    files(
      (texts) =>
        showReview(
          joinExits([request, ...texts.map((text) => readExitRequest(text))]),
          place,
        ),
      true,
    ),
  );
}

/** Shows what the request does. Everything here is read from what is signed. */
export async function showReview(request: ExitRequest, place: Place): Promise<void> {
  const { network, back, names } = place;
  const details = readExitDetails(request);
  const assets = [...new Set(details.parts.map(({ asset }) => asset))];
  const [money, warnings, hours] = await Promise.all([
    describeMoney(network, details.parts),
    network.checkDestination(details.to, assets),
    network.hoursLeft(request),
  ]);
  show(
    back(),
    element('h2', {}, 'Check the withdrawal'),
    facts([
      ['Amount', list(money)],
      ['Destination', element('code', { className: 'address' }, details.to)],
      ['Signers', list(signersOf(request, names))],
      ['Transactions', String(details.parts.length)],
      [
        'Signatures are good for',
        hours === 0 ? 'nothing, they have expired' : `about ${Math.ceil(hours)} h`,
      ],
      ['Pool', details.pool],
      ['Network', details.networkPassphrase],
    ]),
    list([...warnings.map((name) => WARNINGS[name]), ...ALWAYS], 'warnings'),
    controls(request, place),
  );
}
