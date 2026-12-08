import {
  Address,
  SorobanDataBuilder,
  Transaction,
  TransactionBuilder,
  authorizeEntry,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';
import type { PackedTransaction } from '../prepare/index.js';
import { footprintReport, rejectionDetail } from './inclusion-report.js';
import { INCLUSION_FEE, type SubmitContext, type SubmitOutcome } from './outcome.js';
import { waitForOutcome, withoutArchivedCode } from './restore-contract-code.js';
import { withWalletSignature } from './wallet-signature.js';

const AUTH_EXPIRATION_LEDGERS = 100;
const AUTH_RESOURCE_FEE_PAD = 20_000_000n;

function assertCodeRestored(transactionData: string): void {
  const data = xdr.SorobanTransactionData.fromXdr(transactionData, 'base64');
  const remainingCode = data.resources.footprint.readWrite.filter(
    (key) => key.type === 'contractCode',
  ).length;
  if (remainingCode > 0) {
    throw new Error(
      `Contract code is still archived in the pool transaction (writeBytes=${String(data.resources.writeBytes)})`,
    );
  }
}

function sorobanDataOf(transaction: Transaction): xdr.SorobanTransactionData {
  const envelope = transaction.toEnvelope();
  if (envelope.type !== 'envelopeTypeTx') {
    throw new Error('Pool transaction is missing Soroban resource data');
  }
  const extension = envelope.value.tx.ext;
  if (extension.type !== 'sorobanData') {
    throw new Error('Pool transaction is missing Soroban resource data');
  }
  return extension.value;
}

async function withAuthResourceFee(
  context: SubmitContext,
  assembled: Transaction,
): Promise<Transaction> {
  const current = sorobanDataOf(assembled);
  const resimulated = await context.server.simulateTransaction(
    assembled,
    undefined,
    undefined,
    false,
  );
  const quoted = rpc.Api.isSimulationSuccess(resimulated)
    ? BigInt(resimulated.minResourceFee)
    : 0n;
  const resourceFee =
    BigInt(Math.max(Number(quoted), Number(current.resourceFee))) +
    AUTH_RESOURCE_FEE_PAD;
  const data = new SorobanDataBuilder(current).setResourceFee(resourceFee).build();
  return TransactionBuilder.cloneFrom(assembled, {
    fee: INCLUSION_FEE,
    sorobanData: data,
    networkPassphrase: context.networkPassphrase,
  }).build();
}

async function serviceSigned(
  context: SubmitContext,
  packed: PackedTransaction,
  entryXdr: string,
): Promise<string> {
  const parsed = xdr.SorobanAuthorizationEntry.fromXdr(entryXdr, 'base64');
  const credentials = parsed.credentials;
  if (credentials.type !== 'sorobanCredentialsAddress') {
    return entryXdr;
  }
  const signer = Address.fromScAddress(credentials.address.address).toString();
  if (signer !== context.signer.publicKey()) {
    return entryXdr;
  }
  const expiration = credentials.address.signatureExpirationLedger;
  const signed = await authorizeEntry(
    parsed,
    context.signer,
    expiration > 0 ? expiration : packed.latestLedger + AUTH_EXPIRATION_LEDGERS,
    context.networkPassphrase,
  );
  return signed.toXdr('base64');
}

function signedAuth(
  context: SubmitContext,
  packed: PackedTransaction,
  walletSigned: readonly string[],
): Promise<string[]> {
  return Promise.all(
    packed.auth.map(async (entry, index) => {
      const signedAt = packed.signIndexes.indexOf(index);
      if (signedAt !== -1) {
        return withWalletSignature(entry, walletSigned.at(signedAt) ?? '');
      }
      return serviceSigned(context, packed, entry);
    }),
  );
}

export async function submitPreparedStep(
  context: SubmitContext,
  packed: PackedTransaction,
  walletSigned: readonly string[],
): Promise<SubmitOutcome> {
  if (walletSigned.length !== packed.signIndexes.length) {
    return { ok: false, drop: true };
  }
  const signed = await signedAuth(context, packed, walletSigned);
  const decoded = TransactionBuilder.fromXdr(packed.txXdr, context.networkPassphrase);
  if (!(decoded instanceof Transaction)) {
    throw new TypeError('Pool transaction is missing its invoke operation');
  }
  const refreshed = await withoutArchivedCode(context, packed, decoded);
  assertCodeRestored(refreshed.transactionData);
  const simulation: rpc.Api.RawSimulateTransactionResponse = {
    id: 'prepared',
    latestLedger: packed.latestLedger,
    events: [],
    transactionData: refreshed.transactionData,
    minResourceFee: refreshed.minResourceFee,
    results: [{ auth: signed, xdr: packed.retval }],
  };
  const assembled = rpc.assembleTransaction(refreshed.transaction, simulation).build();
  const prepared = await withAuthResourceFee(context, assembled);
  prepared.sign(context.signer);
  const sent = await context.server.sendTransaction(prepared);
  if (sent.status === 'ERROR' || sent.hash.length === 0) {
    const footprint = await footprintReport(context.server, sorobanDataOf(prepared));
    throw new Error(
      `Pool transaction was rejected: fee=${prepared.fee} ${footprint} ${rejectionDetail(sent)}`,
    );
  }
  return waitForOutcome(context.server, sent.hash);
}
