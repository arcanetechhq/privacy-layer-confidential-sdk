import { StrKey } from '@stellar/stellar-sdk';
import { core } from './core.js';
import type { PublishedPayment, SharedMessage } from './messages.js';
import { isReceipt } from './receipts.js';

const isNumber = (value: unknown): value is bigint => typeof value === 'bigint';
const isNumberOrNothing = (value: unknown): boolean =>
  value === undefined || isNumber(value);
const isPlace = (value: unknown): boolean =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const areNumbers = (value: unknown, length?: number): boolean =>
  Array.isArray(value) &&
  value.every((item) => isNumber(item)) &&
  (length === undefined || value.length === length);
const areWallets = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.every(
    (item) => typeof item === 'string' && StrKey.isValidEd25519PublicKey(item),
  );
const isSignature = (value: { pub?: unknown; R8?: unknown; S?: unknown }): boolean =>
  areNumbers(value.pub, 2) && areNumbers(value.R8, 2) && isNumber(value.S);

type Of<Kind extends SharedMessage['kind']> = Extract<SharedMessage, { kind: Kind }>;

function isRequest(message: Of<'request'> | Of<'change'>): boolean {
  core.readRequest(message.request);
  return (
    isNumber(message.request.id) &&
    isNumber(message.nonce) &&
    isNumber(message.expiresAt) &&
    (message.author === undefined || areNumbers(message.author, 2)) &&
    isNumberOrNothing(message.at)
  );
}

function isChange(message: Of<'change'>): boolean {
  const { newTeam, money } = message.request;
  if (!newTeam || !Array.isArray(money)) {
    return false;
  }
  core.readTeam(core.publicTeam(newTeam));
  return (
    isRequest(message) &&
    areWallets(message.members) &&
    message.members.length === newTeam.pubs.length &&
    message.sealed.every(
      ({ to, secrets }) => areNumbers(to, 2) && typeof secrets === 'string',
    )
  );
}

const isReceiptOrNothing = (receipt: unknown): boolean =>
  receipt === undefined || isReceipt(receipt as never);

const isOperation = ({ operation, receipt }: Of<'operation'>): boolean =>
  isReceiptOrNothing(receipt) &&
  areNumbers(operation.signals, core.SHARED_SIGNAL.count) &&
  isPlace(operation.at);

const isPayment = ({ note, receipt }: PublishedPayment): boolean =>
  isReceiptOrNothing(receipt) &&
  isNumber(note.leaf) &&
  isPlace(note.index) &&
  areNumbers(note.ephemeralKey, 2) &&
  areNumbers(note.ciphertext) &&
  isNumber(note.tag);

type Checks = { [Kind in SharedMessage['kind']]: (message: Of<Kind>) => boolean };

/** Shown in the wallet for a merge, so it can be nothing but an address. */
const isAssetOrNothing = (asset: unknown): boolean =>
  asset === undefined || (typeof asset === 'string' && StrKey.isValidContract(asset));

const always = () => true;
const namesRequest = ({ request }: { request: bigint }) => isNumber(request);

const saysNo = (message: { request: bigint; at?: bigint }) =>
  namesRequest(message) && isNumberOrNothing(message.at);

const CHECKS: Checks = {
  request: (message) =>
    isRequest(message) && !message.request.newTeam && isAssetOrNothing(message.asset),
  change: isChange,
  approval: (message) => namesRequest(message) && isSignature(message.signature),
  confirmation: (message) =>
    namesRequest(message) &&
    isSignature(message.confirmation) &&
    isNumber(message.confirmation.leaf),
  decline: saysNo,
  cancel: saysNo,
  sending: (message) => namesRequest(message) && isNumber(message.until),
  operation: isOperation,
  payments: ({ payments }) => payments.every((payment) => isPayment(payment)),
  closed: ({ nullifier }) => isNumber(nullifier),
  // The invitation is checked where it is opened.
  welcome: always,
  join: always,
  rename: always,
  people: always,
  opened: always,
};

/** The exchange takes no more in one message, so a file does not either. */
const MOST_CHARACTERS = 262_144;
const MOST_IN_SHORT = 4000;
const SHORT: ReadonlySet<string> = new Set([
  'approval',
  'confirmation',
  'decline',
  'cancel',
  'sending',
  'closed',
  'rename',
  'opened',
]);

/** Members keep what they read, so nobody may make them keep more than a message needs. */
export const isTooLong = (text: string, kind?: SharedMessage['kind']): boolean =>
  text.length > (kind && SHORT.has(kind) ? MOST_IN_SHORT : MOST_CHARACTERS);

/** A member with a broken or changed application must not stop the others. */
export function isWellFormed(message: SharedMessage): boolean {
  try {
    const check = new Map(Object.entries(CHECKS)).get(message.kind);
    return check !== undefined && (check as (given: SharedMessage) => boolean)(message);
  } catch {
    return false;
  }
}
