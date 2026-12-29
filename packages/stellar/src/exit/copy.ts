import { StrKey } from '@stellar/stellar-sdk';
import { ExitError } from './exit-error.js';
import { unsealCopy } from './sealed-copy.js';

export const EXIT_COPY_VERSION = 1;

type KeyHex = { x: string; y: string };

/** Arguments of the open exit for one part of the money. 32-byte numbers are hex. */
export type ExitOpening = {
  note: Record<string, string>;
  leafIndex: number;
  account: {
    nullifier_key: string;
    genesis_policy: string;
    genesis_view: KeyHex;
    members: KeyHex[];
    threshold: number;
    epoch_commit: string;
    view: KeyHex;
    /** Absent until the first operation of the account. */
    state_leaf?: number | undefined;
    state_blind: string;
  };
};

export type ExitPart = {
  /** Token contract. */
  asset: string;
  /** In the smallest units of the token. */
  amount: string;
  /** Hex. The pool knows it once the part is spent. */
  nullifier: string;
  opening: ExitOpening;
};

/** What `exportCopy()` seals. Whoever has it sees the account, but cannot move the money without the wallets. */
export type ExitCopy = {
  version: typeof EXIT_COPY_VERSION;
  networkPassphrase: string;
  poolContract: string;
  registryContract: string;
  /** Stellar address of the account. */
  address: string;
  /** Wallets of the team in force. */
  members: string[];
  /** Names the team gave to its members, by wallet address. Only to read. */
  names?: Record<string, string>;
  threshold: number;
  /** Hex. The pool knows it once the account made another operation. Then the copy has to be brought up to date. */
  recordNullifier: string;
  /** Money had already left without the services when this copy was made. */
  isClosed?: boolean;
  /** How many places of the pool were known. Whatever came later has to be looked for. */
  poolSize?: number;
  parts: ExitPart[];
  /** The account, its teams and its money, to bring the copy up to date. */
  secrets: string;
};

const HEX_NUMBER = /^[\da-f]{64}$/u;

const isPart = (part: ExitPart): boolean =>
  StrKey.isValidContract(part.asset) &&
  /^[1-9]\d*$/u.test(part.amount) &&
  HEX_NUMBER.test(part.nullifier) &&
  Number.isSafeInteger(part.opening.leafIndex) &&
  Object.values(part.opening.note).every((value) => HEX_NUMBER.test(value)) &&
  part.opening.account.members.length > 0;

const areNames = (names: unknown): boolean =>
  names === undefined ||
  (typeof names === 'object' &&
    names !== null &&
    Object.values(names).every((name) => typeof name === 'string'));

const isCopy = (copy: ExitCopy): boolean =>
  copy.version === EXIT_COPY_VERSION &&
  copy.networkPassphrase.length > 0 &&
  StrKey.isValidContract(copy.poolContract) &&
  StrKey.isValidContract(copy.registryContract) &&
  StrKey.isValidEd25519PublicKey(copy.address) &&
  copy.members.every((member) => StrKey.isValidEd25519PublicKey(member)) &&
  areNames(copy.names) &&
  copy.threshold >= 2 &&
  copy.threshold <= copy.members.length &&
  HEX_NUMBER.test(copy.recordNullifier) &&
  copy.parts.every((part) => isPart(part));

/** Opens the file that `exportCopy()` made with this password. */
export async function readExitCopy(text: string, password: string): Promise<ExitCopy> {
  const plain = await unsealCopy(text, password);
  try {
    const copy = JSON.parse(plain) as ExitCopy;
    if (isCopy(copy)) {
      return copy;
    }
  } catch {
    // The same answer for text that is not a copy at all.
  }
  throw new ExitError('bad_copy', 'This is not a copy of a shared account.');
}
