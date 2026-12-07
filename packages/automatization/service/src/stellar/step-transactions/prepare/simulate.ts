import { kytAuthorizationScValue } from '@arcanetech/privacy-sdk-stellar/transact';
import {
  Account,
  Address,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';
import { stripHexPrefix, type StellarPoolNetwork } from '../../shared/index.js';
import { signerOf, walletPreimage } from '../auth/index.js';

const TRANSACTION_FEE = '10000000';
const AUTH_EXPIRATION_LEDGERS = 100;

export interface PackedTransaction {
  readonly txXdr: string;
  readonly minResourceFee: string;
  readonly transactionData: string;
  readonly auth: readonly string[];
  readonly signIndexes: readonly number[];
  readonly retval: string;
  readonly latestLedger: number;
}

export interface ProvedTransact {
  readonly from: string;
  readonly proofHex: string;
  readonly publicHex: string;
  readonly ciphertextHex: string;
  readonly kytExpirationLedger: number;
  readonly kytSignature: string;
}

export interface SimulateContext {
  readonly server: rpc.Server;
  readonly network: StellarPoolNetwork;
  readonly serviceAccount: string;
  readonly zkConfigNonce: bigint;
}

function hexBuffer(hex: string): Buffer {
  return Buffer.from(stripHexPrefix(hex), 'hex');
}

function signatureBytes(signature: string): Buffer {
  const clean = signature.trim();
  if (/^(0x)?[\da-f]{128}$/iu.test(clean)) {
    return hexBuffer(clean);
  }
  return Buffer.from(clean, 'base64');
}

async function transactTransaction(context: SimulateContext, proved: ProvedTransact) {
  let source: Account;
  try {
    const loaded = await context.server.getAccount(context.serviceAccount);
    source = new Account(context.serviceAccount, loaded.sequenceNumber());
  } catch {
    throw new Error('Service account is not funded');
  }
  return new TransactionBuilder(source, {
    fee: TRANSACTION_FEE,
    networkPassphrase: context.network.networkPassphrase,
  })
    .addOperation(
      new Contract(context.network.poolContract).call(
        'transact',
        new Address(proved.from).toScVal(),
        nativeToScVal(context.zkConfigNonce, { type: 'u64' }),
        xdr.ScVal.scvBytes(hexBuffer(proved.proofHex)),
        xdr.ScVal.scvBytes(hexBuffer(proved.publicHex)),
        xdr.ScVal.scvBytes(hexBuffer(proved.ciphertextHex)),
        xdr.ScVal.fromXdr(
          kytAuthorizationScValue({
            expirationLedger: proved.kytExpirationLedger,
            signature: signatureBytes(proved.kytSignature),
          }).toXDR(),
        ),
      ),
    )
    .setTimeout(300)
    .build();
}

function externalSigner(from: string, context: SimulateContext): boolean {
  return from !== context.serviceAccount;
}

function stampedAddress(
  address: xdr.SorobanAddressCredentials,
  from: string,
  ledger: number,
): xdr.SorobanAddressCredentials {
  if (
    Address.fromScAddress(address.address).toString() !== from ||
    address.signatureExpirationLedger !== 0
  ) {
    return address;
  }
  return new xdr.SorobanAddressCredentials({
    address: address.address,
    nonce: address.nonce,
    signatureExpirationLedger: ledger,
    signature: address.signature,
  });
}

function stampExpiration(
  entry: xdr.SorobanAuthorizationEntry,
  from: string,
  ledger: number,
): xdr.SorobanAuthorizationEntry {
  const credentials = entry.credentials;
  if (credentials.type === 'sorobanCredentialsAddress') {
    return new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        stampedAddress(credentials.address, from, ledger),
      ),
      rootInvocation: entry.rootInvocation,
    });
  }
  if (credentials.type === 'sorobanCredentialsAddressV2') {
    return new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
        stampedAddress(credentials.addressV2, from, ledger),
      ),
      rootInvocation: entry.rootInvocation,
    });
  }
  return entry;
}

export async function simulateTransact(
  context: SimulateContext,
  proved: ProvedTransact,
): Promise<{
  readonly authEntries: readonly string[];
  readonly packed: PackedTransaction;
}> {
  const transaction = await transactTransaction(context, proved);
  const simulated = await context.server.simulateTransaction(transaction);
  if (rpc.Api.isSimulationError(simulated)) {
    throw new Error(simulated.error);
  }
  if (!simulated.result) {
    throw new Error('Pool transact simulation returned no result');
  }
  const external = externalSigner(proved.from, context);
  const auth = simulated.result.auth.map((entry) => {
    const stamped = external
      ? stampExpiration(
          entry,
          proved.from,
          simulated.latestLedger + AUTH_EXPIRATION_LEDGERS,
        )
      : entry;
    return stamped.toXdr('base64');
  });
  const signIndexes = auth.flatMap((entry, index) =>
    external && signerOf(entry) === proved.from ? [index] : [],
  );
  return {
    authEntries: signIndexes.map((index) =>
      walletPreimage(auth[index] ?? '', context.network.networkPassphrase),
    ),
    packed: {
      txXdr: transaction.toXdr(),
      minResourceFee: simulated.minResourceFee,
      transactionData: simulated.transactionData.build().toXdr('base64'),
      auth,
      signIndexes,
      retval: simulated.result.retval.toXdr('base64'),
      latestLedger: simulated.latestLedger,
    },
  };
}
