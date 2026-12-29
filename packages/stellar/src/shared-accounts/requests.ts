import { StrKey } from '@stellar/stellar-sdk';
import type { sharedAccount } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { Runtime } from './book.js';
import {
  accountFromPair,
  addressPair,
  contractFromPair,
  core,
  samePoint,
  type Pair,
  type SharedRequest,
} from './core.js';
import { SharedAccountError } from './errors.js';
import { requestId, type PaymentMessage, type RequestTimes } from './messages.js';

export const newDeadline = (
  { now, me }: Pick<Runtime, 'now' | 'me'>,
  expiresAt: number,
): Required<RequestTimes> => ({
  nonce: core.randomScalar(),
  expiresAt: BigInt(Math.floor(expiresAt)),
  author: me,
  at: BigInt(now()),
});

type Payout = sharedAccount.Payout;

/** A registered address is paid directly. Any other waits in escrow until its owner claims the money. */
async function payTo(
  runtime: Runtime,
  recipient: string,
  value: bigint,
  asset: Pair,
): Promise<Payout> {
  const entry = await runtime.config.pool.lookup(recipient);
  const money = { value, asset, app: runtime.app };
  if (entry) {
    return { ...money, to: { pub: entry.pub, nkCommit: entry.nkCommit } };
  }
  const escrow = { nonce: core.randomScalar(), to: addressPair(recipient) };
  return { ...money, to: core.escrowOwner(escrow), escrow };
}

async function feePayout(
  runtime: Runtime,
  asset: string,
  amount: bigint,
  kind: 'payment' | 'withdrawal',
): Promise<Payout | undefined> {
  const fee = await runtime.config.quoteFee?.({ asset, amount, kind });
  if (!fee || fee.amount <= 0n) {
    return undefined;
  }
  const entry = await runtime.config.pool.lookup(fee.collector);
  if (!entry) {
    throw new SharedAccountError('fee_changed', 'The fee collector is not registered.');
  }
  return {
    to: { pub: entry.pub, nkCommit: entry.nkCommit },
    value: fee.amount,
    asset: addressPair(asset),
    app: runtime.app,
  };
}

export type PaymentIntent = {
  kind: 'payment' | 'withdrawal';
  /** Stellar address. */
  recipient: string;
  /** Token contract. */
  asset: string;
  amount: bigint;
  /** Unix time in milliseconds. Honest applications neither sign nor send after it. */
  expiresAt: number;
};

export async function buildPayment(
  runtime: Runtime,
  intent: PaymentIntent,
): Promise<PaymentMessage> {
  const { kind, recipient, asset, amount } = intent;
  if (amount <= 0n) {
    throw new SharedAccountError('bad_amount', 'The amount must be positive.');
  }
  const fee = await feePayout(runtime, asset, amount, kind);
  const token = addressPair(asset);
  const empty = core.createRequest().payouts[0];
  const parts =
    kind === 'payment'
      ? {
          payouts: [
            await payTo(runtime, recipient, amount, token),
            ...(fee ? [fee] : []),
          ],
        }
      : {
          payouts: [empty, ...(fee ? [fee] : [])],
          withdrawal: { value: amount, asset: token, to: addressPair(recipient) },
        };
  const deadline = newDeadline(runtime, intent.expiresAt);
  const request = core.readRequest({
    ...core.createRequest(parts),
    id: requestId(deadline),
  });
  return {
    kind: 'request',
    purpose: kind,
    request,
    recipient,
    ...deadline,
  };
}

export function buildMerge(
  runtime: Pick<Runtime, 'now' | 'me'>,
  asset: string,
  expiresAt: number,
): PaymentMessage {
  const deadline = newDeadline(runtime, expiresAt);
  return {
    kind: 'request',
    purpose: 'merge',
    request: { ...core.createRequest(), id: requestId(deadline) },
    asset,
    ...deadline,
  };
}

/** Read from what is signed. The author writes the purpose, and nobody signs it. */
export function kindOf({
  payouts,
  withdrawal,
}: SharedRequest): 'payment' | 'withdrawal' | 'merge' {
  if (withdrawal.value > 0n) {
    return 'withdrawal';
  }
  return payouts.some(({ value }) => value > 0n) ? 'payment' : 'merge';
}

export type RequestSummary = {
  asset?: string;
  amount: bigint;
  recipient?: string;
  /** The money waits until the owner of the address claims it. */
  waitsForClaim: boolean;
  fee: bigint;
};

/** What the request really does, computed from what is signed and not from what its author wrote next to it. */
export function summarize(request: SharedRequest): RequestSummary {
  const { payouts, withdrawal } = request;
  const [payout, fee] = payouts;
  if (withdrawal.value > 0n) {
    return {
      asset: contractFromPair(withdrawal.asset),
      amount: withdrawal.value,
      recipient: accountFromPair(withdrawal.to),
      waitsForClaim: false,
      fee: fee.value,
    };
  }
  return {
    ...(payout.value > 0n ? { asset: contractFromPair(payout.asset) } : {}),
    amount: payout.value,
    waitsForClaim: payout.escrow !== undefined,
    ...(payout.escrow ? { recipient: accountFromPair(payout.escrow.to) } : {}),
    fee: fee.value,
  };
}

/**
 * Whom the request pays, for people to read. A private payment to a registered address carries only
 * its key, so there it is the address the author named. Approving and sending compare it with the registry.
 */
export function payeeOf(message: PaymentMessage): string | undefined {
  const named = message.recipient ?? '';
  const signed = summarize(message.request).recipient;
  return signed ?? (StrKey.isValidEd25519PublicKey(named) ? named : undefined);
}

export const refusePayee = (): never => {
  throw new SharedAccountError(
    'payee_changed',
    'The request does not pay the address it names.',
  );
};

async function checkPayout(runtime: Runtime, message: PaymentMessage): Promise<void> {
  const [payout] = message.request.payouts;
  const recipient = message.recipient ?? refusePayee();
  const entry = await runtime.config.pool.lookup(recipient);
  const isRight = entry
    ? !payout.escrow &&
      samePoint(entry.pub, payout.to.pub) &&
      entry.nkCommit === payout.to.nkCommit
    : payout.escrow !== undefined &&
      samePoint(payout.escrow.to, addressPair(recipient));
  if (!isRight || payout.app !== runtime.app) {
    refusePayee();
  }
}

async function checkPayee(runtime: Runtime, message: PaymentMessage): Promise<void> {
  const { payouts, withdrawal } = message.request;
  if (payouts[0].value > 0n && withdrawal.value > 0n) {
    refusePayee();
  }
  if (payouts[0].value > 0n) {
    await checkPayout(runtime, message);
  }
  const named = message.recipient;
  if (
    withdrawal.value > 0n &&
    (!named || !samePoint(withdrawal.to, addressPair(named)))
  ) {
    refusePayee();
  }
}

const sameFee = (expected: Payout, fee: Payout): boolean =>
  expected.value === fee.value &&
  expected.app === fee.app &&
  expected.to.nkCommit === fee.to.nkCommit &&
  samePoint(expected.to.pub, fee.to.pub) &&
  samePoint(expected.asset, fee.asset);

async function expectedFee(
  runtime: Runtime,
  { payouts, withdrawal }: SharedRequest,
): Promise<Payout | undefined> {
  const isWithdrawal = withdrawal.value > 0n;
  const { value, asset } = isWithdrawal ? withdrawal : payouts[0];
  if (value === 0n) {
    return undefined;
  }
  const kind = isWithdrawal ? 'withdrawal' : 'payment';
  return feePayout(runtime, contractFromPair(asset), value, kind);
}

/** The second payout is the fee and nothing else, so it cannot hide a second payee. */
async function checkFee(runtime: Runtime, { request }: PaymentMessage): Promise<void> {
  const fee = request.payouts[1];
  const expected = await expectedFee(runtime, request);
  if (expected ? !sameFee(expected, fee) : fee.value !== 0n) {
    throw new SharedAccountError(
      'fee_changed',
      'The fee in the request is not the fee charged now. Prepare the request again.',
    );
  }
}

/** Done by the application of everybody who signs or sends. Nobody trusts the author of a request. */
export async function checkPayment(
  runtime: Runtime,
  message: PaymentMessage,
): Promise<void> {
  if (message.purpose !== kindOf(message.request)) {
    refusePayee();
  }
  await checkPayee(runtime, message);
  await checkFee(runtime, message);
}
