import {
  Account,
  Address,
  Keypair,
  Operation,
  SorobanDataBuilder,
  Transaction,
  TransactionBuilder,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';
import { expect, it, vi } from 'vitest';
import type { PackedTransaction } from '../../src/stellar/step-transactions/prepare/index.js';
import {
  submitPreparedStep,
  type SubmitOutcome,
} from '../../src/stellar/step-transactions/submit/index.js';

const PASSPHRASE = 'Test SDF Network ; September 2015';

const clock = vi.hoisted(() => ({ now: 0 }));

vi.mock('../../src/stellar/shared/index.js', async () => {
  const actual = await vi.importActual<
    typeof import('../../src/stellar/shared/index.js')
  >('../../src/stellar/shared/index.js');
  return {
    ...actual,
    delay() {
      clock.now += 100_000;
      return Promise.resolve();
    },
  };
});

interface InclusionServer {
  readonly calls: string[];
  readonly server: rpc.Server;
}

function liveData(): SorobanDataBuilder {
  return new SorobanDataBuilder().setResourceFee(200);
}

function contractCodeKey(): xdr.LedgerKey {
  return xdr.LedgerKey.contractCode(
    new xdr.LedgerKeyContractCode({ hash: Buffer.alloc(32, 1) }),
  );
}

function packedTransaction(archived: boolean): PackedTransaction {
  const source = new Account(Keypair.random().publicKey(), '1');
  const data = new SorobanDataBuilder().setResourceFee(100);
  if (archived) {
    data.setReadWrite([contractCodeKey()]);
  }
  const transaction = new TransactionBuilder(source, {
    fee: '100',
    networkPassphrase: PASSPHRASE,
  })
    .addOperation(
      Operation.invokeHostFunction({
        func: xdr.HostFunction.hostFunctionTypeInvokeContract(
          new xdr.InvokeContractArgs({
            contractAddress: Address.contract(Buffer.alloc(32, 2)).toScAddress(),
            functionName: 'transact',
            args: [],
          }),
        ),
        auth: [],
      }),
    )
    .setSorobanData(data.build())
    .setTimeout(300)
    .build();
  return {
    txXdr: transaction.toXdr(),
    minResourceFee: '100',
    transactionData: data.build().toXdr('base64'),
    auth: [],
    signIndexes: [],
    retval: xdr.ScVal.scvVoid().toXdr('base64'),
    latestLedger: 10,
  };
}

function inclusionServer(
  finalStatus: 'SUCCESS' | 'FAILED' | 'NOT_FOUND' | 'ERROR',
): InclusionServer {
  const calls: string[] = [];
  let sends = 0;
  const server = {
    async getAccount(publicKey: string) {
      calls.push('getAccount');
      return new Account(publicKey, '5');
    },
    async prepareTransaction(transaction: Transaction) {
      calls.push('prepareTransaction');
      return transaction;
    },
    async simulateTransaction() {
      calls.push('simulateTransaction');
      return {
        id: 'sim',
        latestLedger: 10,
        events: [],
        _parsed: true,
        transactionData: liveData(),
        minResourceFee: '200',
        result: { auth: [], retval: xdr.ScVal.scvVoid() },
      };
    },
    async sendTransaction() {
      calls.push('sendTransaction');
      sends += 1;
      if (finalStatus === 'ERROR' && sends === 1) {
        return { status: 'ERROR', hash: '', latestLedger: 1, latestLedgerCloseTime: 0 };
      }
      return {
        status: 'PENDING',
        hash: sends === 1 && finalStatus === 'SUCCESS' ? 'restore' : 'pool',
        latestLedger: 1,
        latestLedgerCloseTime: 0,
      };
    },
    async getTransaction(hash: string) {
      calls.push('getTransaction');
      const status =
        hash === 'restore' ? rpc.Api.GetTransactionStatus.SUCCESS : finalStatus;
      return { status, txHash: hash };
    },
  };
  return { calls, server: server as unknown as rpc.Server };
}

async function include(
  finalStatus: 'SUCCESS' | 'FAILED' | 'NOT_FOUND' | 'ERROR',
  archived: boolean,
): Promise<{ outcome: SubmitOutcome; calls: string[] }> {
  const signer = Keypair.random();
  const rpcServer = inclusionServer(archived ? 'SUCCESS' : finalStatus);
  const outcome = await submitPreparedStep(
    { server: rpcServer.server, networkPassphrase: PASSPHRASE, signer },
    packedTransaction(archived),
    [],
  );
  return { outcome, calls: rpcServer.calls };
}

it('drops the step when the wallet signature count does not match', async () => {
  const rpcServer = inclusionServer('SUCCESS');
  const outcome = await submitPreparedStep(
    {
      server: rpcServer.server,
      networkPassphrase: PASSPHRASE,
      signer: Keypair.random(),
    },
    { ...packedTransaction(false), signIndexes: [0] },
    [],
  );
  expect(outcome).toEqual({ ok: false, drop: true });
  expect(rpcServer.calls).toEqual([]);
});

it('returns the transaction id after restoring archived contract code', async () => {
  const { outcome, calls } = await include('SUCCESS', true);
  expect(outcome).toEqual({ ok: true, transactionId: 'pool' });
  expect(calls).toContain('prepareTransaction');
});

it('drops the step when the transaction fails on chain', async () => {
  const { outcome, calls } = await include('FAILED', false);
  expect(outcome).toEqual({ ok: false, drop: true });
  expect(calls).not.toContain('prepareTransaction');
});

it('keeps the step when confirmation times out', async () => {
  clock.now = 0;
  vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
  try {
    const { outcome } = await include('NOT_FOUND', false);
    expect(outcome).toEqual({ ok: false, drop: false });
  } finally {
    vi.restoreAllMocks();
  }
});

it('throws when the network rejects the transaction', async () => {
  const signer = Keypair.random();
  const rpcServer = inclusionServer('ERROR');
  await expect(
    submitPreparedStep(
      { server: rpcServer.server, networkPassphrase: PASSPHRASE, signer },
      packedTransaction(false),
      [],
    ),
  ).rejects.toThrow('Pool transaction was rejected');
  expect(rpcServer.calls).not.toContain('getTransaction');
});
