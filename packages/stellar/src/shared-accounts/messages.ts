import { Buffer } from 'buffer';
import type { sharedAccount } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import {
  core,
  type Pair,
  type PublishedNote,
  type PublishedOperation,
  type SharedRequest,
  type Signature,
} from './core.js';
import { isTooLong, isWellFormed } from './message-shape.js';
import type { People } from './names.js';
import type { Receipt } from './receipts.js';
import { sha256, type Channel } from './secrets.js';

/**
 * The number of a request is a hash of these, so nobody can move the deadline of a signed request or
 * become its author by repeating it.
 */
export type Deadline = {
  nonce: bigint;
  expiresAt: bigint;
  /** Missing in requests of earlier versions, which can no longer be approved. */
  author?: Pair;
};

/** `at`: when the author of the request made it, for people to read. */
export type RequestTimes = Deadline & { at?: bigint };

export type PaymentMessage = RequestTimes & {
  kind: 'request';
  purpose: 'payment' | 'withdrawal' | 'merge';
  request: SharedRequest;
  /** Stellar address of the payee, compared with the registry by everybody who signs. */
  recipient?: string;
  /** Token of the notes to merge. */
  asset?: string;
};
export type ChangeMessage = RequestTimes & {
  kind: 'change';
  request: SharedRequest;
  /** Wallets of the next team, in the order of its keys. */
  members: readonly string[];
  /** Secrets of the next team, for each member who stays. */
  sealed: readonly { to: Pair; secrets: string }[];
};
export type WelcomeMessage = {
  kind: 'welcome';
  /** Stellar address of the account. */
  address: string;
  invitation: sharedAccount.Invitation;
  members: readonly string[];
  name: string;
  people: People;
};
export type JoinMessage = {
  kind: 'join';
  /** Stellar address of the account. */
  address: string;
  invitation: sharedAccount.JoinInvitation;
  name: string;
  people: People;
  change: ChangeMessage;
};
export type SharedMessage =
  | WelcomeMessage
  | JoinMessage
  | PaymentMessage
  | ChangeMessage
  | { kind: 'approval'; request: bigint; signature: Signature }
  | {
      kind: 'confirmation';
      request: bigint;
      confirmation: sharedAccount.Confirmation;
    }
  /** `at`: when the author of the message said it, for people to read. */
  | { kind: 'decline'; request: bigint; at?: bigint }
  /** `isRefused`: the author passes on that the members of an earlier team have refused it. */
  | { kind: 'cancel'; request: bigint; at?: bigint; isRefused?: boolean }
  /** The author of the message sends the request now, at most until this moment. Zero: it did not work. */
  | { kind: 'sending'; request: bigint; until: bigint }
  | { kind: 'rename'; name: string }
  | { kind: 'people'; people: People }
  | { kind: 'operation'; operation: PublishedOperation; receipt?: Receipt }
  | { kind: 'payments'; payments: readonly PublishedPayment[] }
  /** Money left without the services: the nullifier of one such note. */
  | { kind: 'closed'; nullifier: bigint }
  | { kind: 'opened' };

/** A payment to the account, as the pool published it. */
export type PublishedPayment = { note: PublishedNote; receipt?: Receipt };

/** Says what the account is to somebody who does not know it. */
export const isIntroduction = ({ kind }: SharedMessage): boolean =>
  kind === 'welcome' || kind === 'join';

const REQUEST_DOMAIN = 0x53_41_52_51n;

export const requestId = ({ nonce, expiresAt, author }: Required<Deadline>): bigint =>
  core.poseidon(REQUEST_DOMAIN, nonce, expiresAt, ...author);

/** Whether the number of the request is the right one. */
export const hasRightId = ({
  request,
  nonce,
  expiresAt,
  author,
}: PaymentMessage | ChangeMessage): boolean =>
  author !== undefined && request.id === requestId({ nonce, expiresAt, author });

async function statement(channel: Channel, text: string): Promise<bigint> {
  const digest = await sha256(`arcane-shared-account-message\n${channel.id}\n${text}`);
  return core.poseidon(...core.halves(digest));
}

/** A message as its author signed it for one channel. It proves the same wherever it comes from. */
export type Signed = { text: string; signature: Signature };

export async function signMessage(
  channel: Channel,
  secret: bigint,
  message: SharedMessage,
): Promise<Signed> {
  const text = core.toMessage(message);
  const signature = core.signFieldMessage(secret, await statement(channel, text));
  return { text, signature };
}

export const sealSigned = (channel: Channel, signed: Signed): Promise<Buffer> =>
  channel.seal(core.toMessage(signed));

export type ReadMessage = { from: Pair; message: SharedMessage; signed: Signed };

/** A message somebody signed for this channel, or `undefined`. Who may say what is decided by the caller. */
export async function readSigned(
  channel: Channel,
  signed: Signed,
): Promise<ReadMessage | undefined> {
  try {
    const { text, signature } = signed;
    if (isTooLong(text)) {
      return undefined;
    }
    if (!core.verifyFieldMessage(signature, await statement(channel, text))) {
      return undefined;
    }
    const message = core.fromMessage<SharedMessage>(text);
    return isWellFormed(message) && !isTooLong(text, message.kind)
      ? { from: signature.pub, message, signed: { text, signature } }
      : undefined;
  } catch {
    return undefined;
  }
}

export async function openMessage(
  channel: Channel,
  body: Uint8Array,
): Promise<ReadMessage | undefined> {
  const sealed = await channel.open(body);
  if (sealed === undefined) {
    return undefined;
  }
  try {
    return await readSigned(channel, core.fromMessage<Signed>(sealed));
  } catch {
    return undefined;
  }
}

const ENVELOPE_LENGTH = 512;

export type Envelope = { pool: string; seed: string };

/** All invitations have one length. */
export const envelopeText = (envelope: Envelope): string =>
  JSON.stringify(envelope).padEnd(ENVELOPE_LENGTH);

export function readEnvelope(text: string): Envelope | undefined {
  try {
    const envelope = JSON.parse(text) as Partial<Envelope>;
    if (typeof envelope.pool !== 'string' || typeof envelope.seed !== 'string') {
      return undefined;
    }
    return Buffer.from(envelope.seed, 'hex').length === 32
      ? { pool: envelope.pool, seed: envelope.seed }
      : undefined;
  } catch {
    return undefined;
  }
}
