import type { Runtime } from './book.js';
import { core, type Pair } from './core.js';
import { SharedAccountError } from './errors.js';
import type { RequestState, RequestStatus } from './state.js';

/** A proof and the answer of the network take less. A member who disappeared stops nobody for longer. */
export const SENDING_MS = 180_000;
/** Clocks of members differ, and nobody may stop the others for long by naming a far moment. */
const MOST_MS = 2 * SENDING_MS;
/** Whoever announces it again and again without sending stops the others no more. */
const MOST_ATTEMPTS = 3;

/** A "no" may come when the operation is already on its way, so its sender is shown until the end is known. */
const MAY_BE_ON_ITS_WAY = new Set<RequestStatus>(['open', 'cancelled', 'declined']);

/** Who sends this request right now, as they told the others. Only a member in force can send, and only what is approved. */
export function senderOf(
  { now }: Pick<Runtime, 'now'>,
  { status, sending, team, approvals }: RequestState,
): Pair | undefined {
  const isApproved = team && BigInt(approvals.length) >= team.team.threshold;
  if (!MAY_BE_ON_ITS_WAY.has(status) || !isApproved) {
    return undefined;
  }
  const time = now();
  return [...sending.values()].find(
    ({ from, until, attempts }) =>
      attempts <= MOST_ATTEMPTS &&
      until > time &&
      until <= time + MOST_MS &&
      core.inTeam(team.team.pubs, from),
  )?.from;
}

/** What is being sent can no longer be stopped, and a "no" would only mislead the others. */
export function requireNotSending(runtime: Runtime, request: RequestState): void {
  if (senderOf(runtime, request)) {
    throw new SharedAccountError(
      'request_sending',
      'The request is being sent, so it can no longer be stopped.',
    );
  }
}
