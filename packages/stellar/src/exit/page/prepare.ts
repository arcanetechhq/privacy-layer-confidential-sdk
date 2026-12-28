import type { ExitCopy, ExitPart } from '../copy.js';
import type { ExitNetwork } from '../network.js';
import { prepareExit } from '../request.js';
import { action, element, facts, field, list, show, tell } from './dom.js';
import { describeMoney } from './money.js';
import { showReview } from './review.js';

const HOURS = 24;
const OUTDATED =
  'The account was used after this copy was made, so the pool does not accept this copy any more. Use a copy made after the last operation, by any member of the team.';
const CLOSED =
  'Money already left this account this way, so the account is closed. Do not send anything to its address. Withdraw the rest here, and open a new account.';

function form(
  copy: ExitCopy,
  parts: readonly ExitPart[],
  network: ExitNetwork,
): HTMLElement {
  const to = element('input', { type: 'text', spellcheck: false, placeholder: 'G…' });
  const hours = element('input', { type: 'number', min: '1', value: String(HOURS) });
  const boxes = copy.members.map((member, place) => ({
    member,
    box: element('input', { type: 'checkbox', checked: place < copy.threshold }),
  }));
  const prepare = async () => {
    const request = prepareExit({
      copy,
      parts,
      to: to.value.trim(),
      signers: boxes.filter(({ box }) => box.checked).map(({ member }) => member),
      validUntilLedger: await network.ledgerIn(Number(hours.value) || HOURS),
    });
    await showReview(request, network);
    tell('Nothing is sent yet. Sign it, then pass the file to the other signers.');
  };
  return element(
    'section',
    {},
    field('Send everything to this Stellar address', to),
    element('h3', {}, `Who signs, at least ${copy.threshold}`),
    ...boxes.map(({ member, box }) =>
      element('label', { className: 'check' }, box, element('code', {}, member)),
    ),
    field('Hours for collecting the signatures', hours),
    action('Next', prepare, 'primary'),
  );
}

/** What is in the copy and what of it is still in the pool. */
export async function showPrepare(copy: ExitCopy, network: ExitNetwork): Promise<void> {
  const { parts, isOutdated, isClosed } = await network.checkCopy(copy);
  const money = await describeMoney(
    network,
    parts.map(({ asset, amount }) => ({ asset, amount: BigInt(amount) })),
  );
  const notes = [
    ...(isOutdated ? [OUTDATED] : []),
    ...(isClosed ? [CLOSED] : []),
    ...(parts.length === 0 ? ['Everything in this copy was already spent.'] : []),
  ];
  show(
    element('h2', {}, 'Withdraw the money of the account'),
    facts([
      ['Account', copy.address],
      ['Money in this copy', money.length > 0 ? list(money) : 'nothing'],
    ]),
    ...(notes.length > 0 ? [list(notes, 'warnings')] : []),
    ...(parts.length > 0 && !isOutdated ? [form(copy, parts, network)] : []),
  );
}
