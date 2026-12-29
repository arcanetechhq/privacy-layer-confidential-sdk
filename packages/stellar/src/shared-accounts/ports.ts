import type { PublishedNote, PublishedOperation, RegistryEntry } from './core.js';
import type { SharedAccountExchange } from './exchange.js';
import type { Receipt } from './receipts.js';
import type { SharedKey } from './secrets.js';
import type { sharedAccount } from '@arcanetech/stellar-privacy-pool-zk-sdk';

export type PublishedExit = { account: string; nullifier: bigint };

/** The public state of the pool at one moment. */
export type PoolSnapshot = {
  leaves: readonly bigint[];
  root: bigint;
  siblings: (index: number) => readonly bigint[];
  /** Operations of shared accounts, of all accounts, that the network still remembers. */
  operations: readonly PublishedOperation[];
  /** Notes published by any operation that the network still remembers. */
  notes: readonly PublishedNote[];
  /** Withdrawals without the services that the network still remembers: the Stellar address of the account and the nullifier of the note. */
  exits: readonly PublishedExit[];
  /** Dates and transactions of the operations and notes, by place in the pool. */
  receipts: ReadonlyMap<number, Receipt>;
};

export interface SharedAccountPool {
  /** Contract address. */
  address: string;
  read(): Promise<PoolSnapshot>;
  isSpent(nullifier: bigint): Promise<boolean>;
  /** The private address registered for a Stellar address. */
  lookup(address: string): Promise<RegistryEntry | undefined>;
}

export type SharedOperationProof = {
  proofHex: string;
  publicSignalsHex: string;
  ciphertextHex: string;
};

export interface SharedAccountProver {
  sharedKey: SharedKey;
  prove(operation: sharedAccount.SharedOperation): Promise<SharedOperationProof>;
}

/** What the relayer needs to submit an operation. No member account shows up on the network. */
export type SharedAccountSubmission = SharedOperationProof & {
  poolContract: string;
  zkConfigNonce: bigint;
  outputNoteEphemeralScalars: string[];
  /** Two notes, the account, the request and four outputs. */
  applicationIdHints: string[];
};

export interface SharedAccountRelay {
  /**
   * Resolves when the network has accepted the operation. An error with a `reason` says that it was refused,
   * except `settlement_timed_out`: then, and after an error without a reason, it may still be accepted.
   */
  submit(submission: SharedAccountSubmission): Promise<{ txHash?: string }>;
  /** Submits a signed registration of a shared account address and waits for the network. */
  registerAddress(signedAuthorizationXdr: string): Promise<void>;
}

/** A payment as a private-data service keeps it. Numbers are hex. */
export type KeptNote = {
  encryptedData: string;
  ephemeralX: string;
  ephemeralY: string;
  commitment?: string | undefined;
};

export type SharedAccountFee = { amount: bigint; collector: string };

/** Keeps text between visits. The SDK encrypts everything before it gets here, except public events of the pool. */
export interface SharedAccountStorage {
  read(key: string): Promise<string | undefined>;
  write(key: string, value: string): Promise<void>;
}

/**
 * Shows a text in the wallet of the member and returns its SEP-53 signature in base64. Rejects when the person refuses.
 * Called before every approval, team confirmation, and cancellation.
 */
export type SignMessage = (message: string) => Promise<string>;

/** How the wallet text shows amounts of a token. Without it the text has the smallest units. */
export type DescribeAsset = (
  asset: string,
) => { code: string; decimals: number } | undefined;

export type SharedAccountsConfig = {
  member: {
    /** The wallet of this person. */
    address: string;
    /** Private-address spend scalar of the wallet, hex. */
    secretHex: string;
  };
  pool: SharedAccountPool;
  registryContract: string;
  networkPassphrase: string;
  exchange: SharedAccountExchange;
  relay: SharedAccountRelay;
  prover: SharedAccountProver;
  storage: SharedAccountStorage;
  signMessage: SignMessage;
  describeAsset?: DescribeAsset;
  /** Token contracts an account may hold. */
  assets: readonly string[];
  /** `association.audit_id`, a decimal field element. */
  applicationId: string;
  auditPublicKey: readonly [string, string];
  /** Signs the registration of a new address. See `createRegistrationSigner`. */
  signRegistration: SignRegistration;
  /** Payments kept by a private-data service. Public nodes forget a payment after some days: without this, somebody has to open the account before that. */
  findNotes?: (input: {
    privateAddress: string;
    asset: string;
  }) => Promise<readonly KeptNote[]>;
  /** Omit when the pool charges nothing. */
  quoteFee?: (input: {
    asset: string;
    amount: bigint;
    kind: 'payment' | 'withdrawal';
  }) => Promise<SharedAccountFee | undefined>;
  now?: () => number;
};

export type SignRegistration = (input: {
  signerSeed: Uint8Array;
  registryContract: string;
  owner: string;
  publicKey: readonly [bigint, bigint];
  nkCommit: bigint;
  proof: sharedAccount.Signature;
}) => Promise<string>;
