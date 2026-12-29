import {
  attachContractContext,
  type ResolvedStellarTransactEnvironment,
} from '../../contracts/contract-context.js';
import type { StellarTransactEnvironment } from '../../transact/environment/types.js';
import { getPrivacyPoolService } from '../../transact/pool/singleton.js';
import { createSharedAccountExchange } from '../exchange.js';
import type {
  SharedAccountRelay,
  SharedAccountsConfig,
  SharedAccountStorage,
} from '../ports.js';
import { createSharedAccounts, type SharedAccountsService } from '../service.js';
import { createHistoryFile } from './history-file.js';
import { createStellarSharedAccountPool } from './pool-reader.js';
import { createStellarSharedAccountProver } from './prover.js';
import { createRegistrationSigner } from './registration-signer.js';

export type StellarSharedAccountsConfig = {
  environment: StellarTransactEnvironment;
  member: SharedAccountsConfig['member'];
  /** Where the exchange of requests runs. */
  exchangeOrigin: string;
  relay: SharedAccountRelay;
  storage: SharedAccountStorage;
  signMessage: SharedAccountsConfig['signMessage'];
  describeAsset?: SharedAccountsConfig['describeAsset'];
  /** Token contracts an account may hold. */
  assets: readonly string[];
  findNotes?: SharedAccountsConfig['findNotes'];
  quoteFee?: SharedAccountsConfig['quoteFee'];
};

function withContracts(
  environment: StellarTransactEnvironment,
): ResolvedStellarTransactEnvironment {
  return attachContractContext({
    signTransaction: () =>
      Promise.reject(new Error('Shared accounts never sign transactions.')),
    ...environment,
  });
}

/** Shared accounts on Stellar. Create the privacy client first: it configures the circuits and the audit key. */
export async function createStellarSharedAccounts(
  config: StellarSharedAccountsConfig,
): Promise<SharedAccountsService> {
  const environment = withContracts(config.environment);
  const { network, contractContext } = environment;
  const auditPublicKey =
    environment.auditPublicKey ?? getPrivacyPoolService().getAuditPublicKey();
  if (!auditPublicKey) {
    throw new Error('Shared accounts need the audit key of the pool.');
  }
  return createSharedAccounts({
    member: config.member,
    pool: createStellarSharedAccountPool({
      environment,
      walletPublicKey: config.member.address,
      history: createHistoryFile(config.storage, network.poolContract),
    }),
    registryContract: network.registryContract,
    networkPassphrase: network.networkPassphrase,
    exchange: createSharedAccountExchange({ origin: config.exchangeOrigin }),
    relay: config.relay,
    prover: await createStellarSharedAccountProver(),
    storage: config.storage,
    signMessage: config.signMessage,
    assets: config.assets,
    applicationId: network.applicationId,
    auditPublicKey,
    signRegistration: createRegistrationSigner({
      rpcServer: contractContext.rpcServer,
      networkPassphrase: network.networkPassphrase,
    }),
    ...(config.describeAsset ? { describeAsset: config.describeAsset } : {}),
    ...(config.findNotes ? { findNotes: config.findNotes } : {}),
    ...(config.quoteFee ? { quoteFee: config.quoteFee } : {}),
  });
}
