import { Keypair, Networks } from '@stellar/stellar-sdk';
import { buildBabyjub } from 'circomlibjs';
import { sharedAccount as core } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type {
  SharedAccountProver,
  SharedAccountsConfig,
} from '../../src/shared-accounts/ports.js';
import {
  createSharedAccounts,
  type SharedAccountsService,
} from '../../src/shared-accounts/service.js';
import {
  APP,
  EURC,
  POOL,
  REGISTRY,
  USDC,
  type Entry,
  type Network,
  type Pair,
} from './network.js';

const HOUR = 3_600_000;
export const soon = () => Date.now() + HOUR;

const curve = await buildBabyjub();
const point = ([x, y]: Pair) => [curve.F.e(x), curve.F.e(y)];
const sharedKey = (secret: bigint, to: Pair): Pair => {
  if (!curve.inCurve(point(to))) {
    throw new Error('The point is not on the curve.');
  }
  const [x, y] = curve.mulPointEscalar(point(to), secret);
  return [BigInt(curve.F.toString(x)), BigInt(curve.F.toString(y))];
};

/** Publishes what the circuit publishes, without a proof. */
const prove: SharedAccountProver['prove'] = async ({ expected, witness }) => {
  const signals = Array.from({ length: core.SHARED_SIGNAL.count }, () => 0n);
  for (const [place, value] of [
    ...expected.nullifiers,
    ...expected.commitments,
  ].entries()) {
    signals[place] = value;
  }
  const [masked] = witness.publicDepositedAssets as string[][];
  signals[core.SHARED_SIGNAL.maskedChange] = BigInt(masked![0]!);
  signals[core.SHARED_SIGNAL.maskedChange + 1] = BigInt(masked![1]!);
  return {
    proofHex: 'aa',
    ciphertextHex: 'bb',
    publicSignalsHex: core.toMessage({ signals }),
  };
};

/** Somebody with a wallet and a device. A registered person has a private address. */
export class Person {
  readonly wallet = Keypair.random();
  readonly address: string;
  readonly secret = core.randomScalar();
  stored = new Map<string, string>();
  /** Texts the wallet has shown. */
  readonly shown: string[] = [];
  overrides: Partial<SharedAccountsConfig> = {};

  constructor(
    readonly network: Network,
    readonly name: string,
  ) {
    this.address = this.wallet.publicKey();
  }

  config(): SharedAccountsConfig {
    const { network } = this;
    return {
      member: { address: this.address, secretHex: this.secret.toString(16) },
      pool: {
        address: POOL,
        read: async () => network.snapshot(),
        isSpent: async (nullifier) => network.spent.has(nullifier),
        lookup: async (address) => network.registry.get(address),
      },
      registryContract: REGISTRY,
      networkPassphrase: Networks.TESTNET,
      exchange: network.exchange(),
      relay: {
        submit: async (submission) => network.submit(submission),
        registerAddress: async (authorization) => {
          const { owner, ...entry } = core.fromMessage<Entry & { owner: string }>(
            authorization,
          );
          network.registry.set(owner, entry);
        },
      },
      prover: { sharedKey, prove },
      storage: {
        read: async (key) => this.stored.get(key),
        write: async (key, value) => {
          this.stored.set(key, value);
        },
      },
      signMessage: async (message) => {
        this.shown.push(message);
        return Buffer.from(this.wallet.signMessage(message)).toString('base64');
      },
      describeAsset: (asset) =>
        asset === USDC ? { code: 'USDC', decimals: 7 } : undefined,
      assets: [USDC, EURC],
      applicationId: APP.toString(),
      auditPublicKey: core.publicKey(4242n).map(String) as [string, string],
      signRegistration: async ({ owner, publicKey, nkCommit }) =>
        core.toMessage({ owner, pub: publicKey, nkCommit }),
      ...this.overrides,
    };
  }

  register(): this {
    this.network.registry.set(this.address, core.ownerOf(this.secret));
    return this;
  }

  /** The application starts: only the encrypted storage is left from before. */
  start(): Promise<SharedAccountsService> {
    return createSharedAccounts(this.config());
  }
}
