import type { sharedAccount } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { Book, TeamEntry } from './book.js';
import { itemsOf } from './channels.js';
import { core } from './core.js';
import type { RequestState } from './state.js';

const checkedApprovals = new WeakMap<object, Map<bigint, boolean>>();

function isGoodApproval(approval: sharedAccount.Signature, message: bigint): boolean {
  const known = checkedApprovals.get(approval) ?? new Map<bigint, boolean>();
  const good = known.get(message) ?? core.verifyFieldMessage(approval, message);
  known.set(message, good);
  checkedApprovals.set(approval, known);
  return good;
}

/** Valid approvals of different members of the team in force. */
export function goodApprovals(
  book: Book,
  state: RequestState,
  now: TeamEntry,
): sharedAccount.Signature[] {
  let message: bigint;
  try {
    message = core.approvalMessage(book.account, state.message.request, now.team);
  } catch {
    return [];
  }
  const good = new Map<string, sharedAccount.Signature>();
  for (const approval of state.approvals) {
    if (isGoodApproval(approval, message) && core.inTeam(now.team.pubs, approval.pub)) {
      good.set(approval.pub.join(','), approval);
    }
  }
  return [...good.values()];
}

/** Somebody who declined and approved later counts as approving. */
export function canBeApproved({ team, approvals, declinedBy }: RequestState): boolean {
  if (!team) {
    return true;
  }
  const signers = approvals.map(({ pub }) => pub);
  const left = team.team.pubs.filter(
    (pub) => core.inTeam(signers, pub) || !core.inTeam(declinedBy, pub),
  );
  return BigInt(left.length) >= team.team.threshold;
}

/** A new team does not reopen what an earlier one declined while it was in force. */
export function wasDeclined(book: Book, request: RequestState): boolean {
  const { id } = request.message.request;
  return book.teams.some((team) => {
    if (team === request.team || !request.teams.has(team.team.hash)) {
      return false;
    }
    const declinedBy = itemsOf(book, team.team.hash).flatMap(({ message, from }) =>
      message.kind === 'decline' && message.request === id ? [from] : [],
    );
    const approvals = goodApprovals(book, request, team);
    return !canBeApproved({ ...request, team, approvals, declinedBy });
  });
}
