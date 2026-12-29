import type { ExitCopy, ExitPart } from '../copy.js';
import { ExitError } from '../exit-error.js';
import type { ExitNetwork } from '../network.js';
import { refreshCopy } from '../refresh.js';
import { prepareExit } from '../request.js';
import {
  action,
  element,
  facts,
  field,
  list,
  person,
  show,
  tell,
  wayBack,
} from './dom.js';
import { describeMoney } from './money.js';
import { showReview } from './review.js';

const HOURS = 24;
const OUTDATED =
  'The account was used after this copy was made, so the pool does not accept this copy any more. Try another node, or use a copy made after the last operation.';
const UPDATED =
  'The account was used after this copy was made. The page has brought the copy up to date from the network. Check the amounts and the members.';
const NOT_READ =
  'This node did not tell what happened after the copy was made. Later payments to the account are missing here.';
const MAY_LACK =
  'This node no longer keeps everything that happened after the copy was made. Some money may be missing here, and the account may already be closed: send nothing to its address until you know. Try a node with a longer history, or a newer copy, to withdraw all of it.';
const FROM_NODE =
  'The amounts and the members are what one node tells. If they do not look right, open the copy again with another node before anybody signs: a withdrawal the network refuses still shows the account to everybody.';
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
    await showReview(request, { network, back: wayBack(), names: copy.names ?? {} });
    tell('Nothing is sent yet. Sign it, then pass the file to the other signers.');
  };
  return element(
    'section',
    {},
    field('Send everything to this Stellar address', to),
    element('h3', {}, `Who signs, at least ${copy.threshold}`),
    ...boxes.map(({ member, box }) =>
      element('label', { className: 'check' }, box, person(member, copy.names)),
    ),
    field('Hours for collecting the signatures', hours),
    action('Next', prepare, 'primary'),
  );
}

/** An older copy is as good as a new one while the node remembers what happened since. */
async function latest(
  copy: ExitCopy,
  network: ExitNetwork,
): Promise<{ copy: ExitCopy; notes: string[] }> {
  try {
    const { copy: fresh, mayLackMoney } = await refreshCopy(copy, network);
    const isUpdated = fresh.recordNullifier !== copy.recordNullifier;
    return {
      copy: fresh,
      notes: [...(isUpdated ? [UPDATED] : []), ...(mayLackMoney ? [MAY_LACK] : [])],
    };
  } catch (error) {
    if (error instanceof ExitError) {
      throw error;
    }
    const reason = error instanceof Error ? ` (${error.message})` : '';
    return { copy, notes: [`${NOT_READ}${reason}`] };
  }
}

/** What the account has now and what of it is still in the pool. */
export async function showPrepare(
  given: ExitCopy,
  network: ExitNetwork,
  back: () => HTMLElement,
): Promise<void> {
  const { copy, notes: found } = await latest(given, network);
  const { parts, isOutdated, isClosed } = await network.checkCopy(copy);
  const money = await describeMoney(
    network,
    parts.map(({ asset, amount }) => ({ asset, amount: BigInt(amount) })),
  );
  const notes = [
    ...(isOutdated ? [OUTDATED] : []),
    ...found,
    ...(isClosed ? [CLOSED] : []),
    ...(parts.length > 0 && !isOutdated ? [FROM_NODE] : []),
    ...(parts.length === 0 ? ['No money is left that this copy can withdraw.'] : []),
  ];
  show(
    back(),
    element('h2', {}, 'Withdraw the money of the account'),
    facts([
      ['Account', copy.address],
      ['Money of the account', money.length > 0 ? list(money) : 'nothing'],
    ]),
    ...(notes.length > 0 ? [list(notes, 'warnings')] : []),
    ...(parts.length > 0 && !isOutdated ? [form(copy, parts, network)] : []),
  );
}
