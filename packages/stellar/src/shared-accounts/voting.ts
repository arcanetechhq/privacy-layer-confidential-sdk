import type { sharedAccount } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { Book } from './book.js';
import { isGoodSignature } from './checked-signatures.js';
import { itemsOf } from './intake.js';
import { core, type PublicTeam, type SharedRequest } from './core.js';
import type { RequestState } from './state.js';

const messages = new WeakMap<SharedRequest, Map<bigint, bigint>>();

/** What an approval of this request signs while this team is in force. */
function messageFor(book: Book, request: SharedRequest, team: PublicTeam): bigint {
  const known = messages.get(request) ?? new Map<bigint, bigint>();
  const message =
    known.get(team.hash) ?? core.approvalMessage(book.account, request, team);
  messages.set(request, known.set(team.hash, message));
  return message;
}

/** Valid approvals of different members of the team in force. */
export function goodApprovals(
  book: Book,
  state: RequestState,
  now: { team: PublicTeam },
): sharedAccount.Signature[] {
  let message: bigint;
  try {
    message = messageFor(book, state.message.request, now.team);
  } catch {
    return [];
  }
  const good = new Map<string, sharedAccount.Signature>();
  for (const approval of state.approvals) {
    if (
      isGoodSignature(approval, message) &&
      core.inTeam(now.team.pubs, approval.pub)
    ) {
      good.set(approval.pub.join(','), approval);
    }
  }
  return [...good.values()];
}

type Votes = Pick<RequestState, 'approvals' | 'declinedBy'> & {
  team: { team: PublicTeam } | undefined;
};

/** Somebody who declined and approved later counts as approving. */
export function canBeApproved({ team, approvals, declinedBy }: Votes): boolean {
  if (!team) {
    return true;
  }
  const signers = approvals.map(({ pub }) => pub);
  const left = team.team.pubs.filter(
    (pub) => core.inTeam(signers, pub) || !core.inTeam(declinedBy, pub),
  );
  return BigInt(left.length) >= team.team.threshold;
}

/**
 * What was refused once stays refused, also when a later team could approve it again. Every former team
 * is asked with the answers that were given until it was replaced. Only where the author has asked: others
 * could bring a new request to an old team to refuse it there.
 */
export function wasDeclined(
  book: Book,
  request: RequestState,
  past: readonly PublicTeam[],
): boolean {
  const { id } = request.message.request;
  return past.some((team, place) => {
    const given = past.slice(0, place + 1).map(({ hash }) => hash);
    if (!given.some((hash) => request.vouched.has(hash))) {
      return false;
    }
    const answers = given.flatMap((hash) => itemsOf(book, hash));
    const declinedBy = answers.flatMap(({ message, from }) =>
      message.kind === 'decline' && message.request === id ? [from] : [],
    );
    const signatures = answers.flatMap(({ message }) =>
      message.kind === 'approval' && message.request === id ? [message.signature] : [],
    );
    const approvals = goodApprovals(
      book,
      { ...request, approvals: signatures },
      { team },
    );
    return !canBeApproved({ team: { team }, approvals, declinedBy });
  });
}
