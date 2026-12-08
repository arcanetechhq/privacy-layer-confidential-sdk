import {
  Account,
  Operation,
  SorobanDataBuilder,
  Transaction,
  TransactionBuilder,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';
import { delay } from '../../shared/index.js';
import type { PackedTransaction } from '../prepare/index.js';
import { rejectionDetail } from './inclusion-report.js';
import { INCLUSION_FEE, type SubmitContext, type SubmitOutcome } from './outcome.js';

const CONFIRMATION_TIMEOUT_MS = 90_000;
const CONFIRMATION_POLL_MS = 1000;

export async function waitForOutcome(
  server: rpc.Server,
  hash: string,
): Promise<SubmitOutcome> {
  const deadline = Date.now() + CONFIRMATION_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const status = await server.getTransaction(hash);
    if (status.status === rpc.Api.GetTransactionStatus.SUCCESS) {
      return { ok: true, transactionId: hash };
    }
    if (status.status === rpc.Api.GetTransactionStatus.FAILED) {
      return { ok: false, drop: true };
    }
    await delay(CONFIRMATION_POLL_MS);
  }
  return { ok: false, drop: false };
}

function archivedCodeKeys(data: xdr.SorobanTransactionData): xdr.LedgerKey[] {
  return data.resources.footprint.readWrite.filter(
    (key) => key.type === 'contractCode',
  );
}

function xdrOperations(transaction: Transaction): xdr.Operation[] {
  const envelope = transaction.toEnvelope();
  if (envelope.type !== 'envelopeTypeTx') {
    throw new Error('Pool transaction is missing its invoke operation');
  }
  return envelope.value.tx.operations;
}

async function restoreContractCode(
  context: SubmitContext,
  key: xdr.LedgerKey,
): Promise<void> {
  const loaded = await context.server.getAccount(context.signer.publicKey());
  const source = new Account(context.signer.publicKey(), loaded.sequenceNumber());
  const draft = new TransactionBuilder(source, {
    fee: INCLUSION_FEE,
    networkPassphrase: context.networkPassphrase,
  })
    .addOperation(Operation.restoreFootprint({}))
    .setSorobanData(new SorobanDataBuilder().setReadWrite([key]).build())
    .setTimeout(300)
    .build();
  let prepared: Transaction;
  try {
    prepared = await context.server.prepareTransaction(draft);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/not archived|already live|is live/iu.test(message)) {
      return;
    }
    throw error;
  }
  prepared.sign(context.signer);
  const sent = await context.server.sendTransaction(prepared);
  if (sent.status === 'ERROR' || sent.hash.length === 0) {
    throw new Error(`Contract code restore was rejected: ${rejectionDetail(sent)}`);
  }
  const outcome = await waitForOutcome(context.server, sent.hash);
  if (!outcome.ok) {
    throw new Error('Contract code restore did not confirm');
  }
}

export async function withoutArchivedCode(
  context: SubmitContext,
  packed: PackedTransaction,
  transaction: Transaction,
): Promise<{
  readonly transaction: Transaction;
  readonly transactionData: string;
  readonly minResourceFee: string;
}> {
  const codeKeys = archivedCodeKeys(
    xdr.SorobanTransactionData.fromXdr(packed.transactionData, 'base64'),
  );
  if (codeKeys.length === 0) {
    return {
      transaction,
      transactionData: packed.transactionData,
      minResourceFee: packed.minResourceFee,
    };
  }
  for (const key of codeKeys) {
    await restoreContractCode(context, key);
  }
  const loaded = await context.server.getAccount(context.signer.publicKey());
  const rebuilt = new TransactionBuilder(
    new Account(context.signer.publicKey(), loaded.sequenceNumber()),
    { fee: INCLUSION_FEE, networkPassphrase: context.networkPassphrase },
  ).setTimeout(300);
  for (const operation of xdrOperations(transaction)) {
    rebuilt.addOperation(operation);
  }
  const refreshed = rebuilt.build();
  const simulated = await context.server.simulateTransaction(refreshed);
  if (rpc.Api.isSimulationError(simulated)) {
    throw new Error(simulated.error);
  }
  if (!simulated.result) {
    throw new Error('Pool transact simulation returned no result');
  }
  return {
    transaction: refreshed,
    transactionData: simulated.transactionData.build().toXdr('base64'),
    minResourceFee: simulated.minResourceFee,
  };
}
