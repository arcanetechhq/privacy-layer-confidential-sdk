import { core } from './core.js';
import type { SharedMessage } from './messages.js';
import { isReceipt } from './receipts.js';

const isNumber = (value: unknown): value is bigint => typeof value === 'bigint';
const isPlace = (value: unknown): boolean =>
  Number.isSafeInteger(value) && (value as number) >= 0;
const areNumbers = (value: unknown, length?: number): boolean =>
  Array.isArray(value) &&
  value.every((item) => isNumber(item)) &&
  (length === undefined || value.length === length);
const areTexts = (value: unknown): boolean =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');
const isSignature = (value: { pub?: unknown; R8?: unknown; S?: unknown }): boolean =>
  areNumbers(value.pub, 2) && areNumbers(value.R8, 2) && isNumber(value.S);

type Of<Kind extends SharedMessage['kind']> = Extract<SharedMessage, { kind: Kind }>;

function isRequest(message: Of<'request'> | Of<'change'>): boolean {
  core.readRequest(message.request);
  return (
    isNumber(message.request.id) &&
    isNumber(message.nonce) &&
    isNumber(message.expiresAt)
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
    areTexts(message.members) &&
    message.members.length === newTeam.pubs.length &&
    message.sealed.every(
      ({ to, secrets }) => areNumbers(to, 2) && typeof secrets === 'string',
    )
  );
}

function isPublished(message: Of<'operation'> | Of<'incoming'>): boolean {
  if (message.receipt !== undefined && !isReceipt(message.receipt)) {
    return false;
  }
  if (message.kind === 'operation') {
    const { signals, at } = message.operation;
    return areNumbers(signals, core.SHARED_SIGNAL.count) && isPlace(at);
  }
  const { leaf, index, ephemeralKey, ciphertext, tag } = message.note;
  return (
    isNumber(leaf) &&
    isPlace(index) &&
    areNumbers(ephemeralKey, 2) &&
    areNumbers(ciphertext) &&
    isNumber(tag)
  );
}

type Checks = { [Kind in SharedMessage['kind']]: (message: Of<Kind>) => boolean };

const always = () => true;
const namesRequest = ({ request }: { request: bigint }) => isNumber(request);

const CHECKS: Checks = {
  request: (message) => isRequest(message) && !message.request.newTeam,
  change: isChange,
  approval: (message) => namesRequest(message) && isSignature(message.signature),
  confirmation: (message) =>
    namesRequest(message) &&
    isSignature(message.confirmation) &&
    isNumber(message.confirmation.leaf),
  decline: namesRequest,
  cancel: namesRequest,
  operation: isPublished,
  incoming: isPublished,
  closed: ({ nullifier }) => isNumber(nullifier),
  // The invitation is checked where it is opened.
  welcome: always,
  join: always,
  rename: always,
  people: always,
  opened: always,
};

/** A member with a broken or changed application must not stop the others. */
export function isWellFormed(message: SharedMessage): boolean {
  try {
    const check = new Map(Object.entries(CHECKS)).get(message.kind);
    return check !== undefined && (check as (given: SharedMessage) => boolean)(message);
  } catch {
    return false;
  }
}
