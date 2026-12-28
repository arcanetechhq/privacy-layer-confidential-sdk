import {
  Account,
  Address,
  Asset,
  Keypair,
  nativeToScVal,
  Operation,
  rpc,
  scValToNative,
  StrKey,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import { createPatientReads } from '../rpc/patient-reads.js';
import type { ExitCopy, ExitPart } from './copy.js';
import { ExitError } from './exit-error.js';
import { isGone, refusal } from './refusal.js';
import { readPoolSince, type PoolSince } from './pool-history.js';
import {
  readCalls,
  readExitDetails,
  readPermissions,
  type ExitRequest,
} from './request.js';

const FEE = '100000';
const TIMEOUT_SECONDS = 180;
const POLL_MS = 1000;
const LEDGERS_PER_HOUR = 720;

export type ExitToken = { symbol: string; decimals: number };

/** Why a destination may be a mistake. A person decides. */
export type DestinationWarning = 'no_such_account' | 'contract' | 'issuer';

export type ExitPayer = {
  address: string;
  signTransaction: (
    transactionXdr: string,
    options: { networkPassphrase: string; address: string },
  ) => Promise<string>;
};

/** The only thing the exit needs from outside: any public node of the network. */
export class ExitNetwork {
  private readonly server: rpc.Server;
  private readonly patiently = createPatientReads();

  constructor(
    rpcUrl: string,
    private readonly networkPassphrase: string,
  ) {
    this.server = new rpc.Server(rpcUrl, { allowHttp: true });
  }

  /** The ledger that comes in about so many hours. */
  async ledgerIn(hours: number): Promise<number> {
    const { sequence } = await this.patiently(() => this.server.getLatestLedger());
    return sequence + Math.ceil(hours * LEDGERS_PER_HOUR);
  }

  /** About how long the signatures are still good. Zero when they are not. */
  async hoursLeft({ validUntilLedger }: ExitRequest): Promise<number> {
    const { sequence } = await this.patiently(() => this.server.getLatestLedger());
    return Math.max(0, validUntilLedger - sequence) / LEDGERS_PER_HOUR;
  }

  /**
   * Which parts are still there. `isOutdated`: the account did something after the copy was made.
   * `isClosed`: money left without the services, which closes the account. An operation uses up the
   * record too, so an outdated copy cannot tell the two apart.
   */
  async checkCopy(
    copy: ExitCopy,
  ): Promise<{ parts: ExitPart[]; isOutdated: boolean; isClosed: boolean }> {
    const isUsed = (nullifier: string) => this.isUsed(copy.poolContract, nullifier);
    const [isOutdated, ...used] = await Promise.all([
      isUsed(copy.recordNullifier),
      ...copy.parts.map(({ nullifier }) => isUsed(nullifier)),
    ]);
    return {
      parts: copy.parts.filter((_, place) => !used[place]),
      isOutdated,
      isClosed: copy.isClosed === true || (!isOutdated && used.includes(true)),
    };
  }

  isUsed(pool: string, nullifier: string): Promise<boolean> {
    return this.read<boolean>(pool, 'is_nulifier_hash_consumed', [
      nativeToScVal(Buffer.from(nullifier, 'hex'), { type: 'bytes' }),
    ]);
  }

  /** What the node still knows about the pool, from one place on. */
  poolSince(pool: string, from: number): Promise<PoolSince> {
    const readSize = () => this.read<number>(pool, 'get_commitment_count', []);
    return this.patiently(() => readPoolSince(this.server, { pool, from, readSize }));
  }

  async token(asset: string): Promise<ExitToken> {
    const [symbol, decimals] = await Promise.all([
      this.read<string>(asset, 'symbol', []),
      this.read<number>(asset, 'decimals', []),
    ]);
    const isNative = asset === Asset.native().contractId(this.networkPassphrase);
    return { symbol: isNative ? 'XLM' : symbol, decimals };
  }

  async checkDestination(
    to: string,
    assets: readonly string[],
  ): Promise<DestinationWarning[]> {
    if (StrKey.isValidContract(to)) {
      return ['contract'];
    }
    const names = await Promise.all(
      assets.map((asset) => this.read<string>(asset, 'name', [])),
    );
    const isIssuer = names.some((name) => name.endsWith(`:${to}`));
    const exists = await this.exists(to);
    return [
      ...(exists ? [] : (['no_such_account'] as const)),
      ...(isIssuer ? (['issuer'] as const) : []),
    ];
  }

  /** Sends one transaction for each part and returns their hashes. `onSent` tells which were accepted, also when a
   *  later one fails. Then the same request can be sent again: parts that have left are passed over. */
  async submit(
    request: ExitRequest,
    payer: ExitPayer,
    onSent: (txHash: string) => void = () => {},
  ): Promise<string[]> {
    const { signers, signedBy } = readExitDetails(request);
    if (signedBy.length < signers.length) {
      throw new ExitError(
        'signatures_missing',
        `${signedBy.length} of ${signers.length} members have signed.`,
      );
    }
    if ((await this.hoursLeft(request)) === 0) {
      throw new ExitError('expired', 'The signatures have expired. Prepare it again.');
    }
    const permissions = signers.map((signer) => readPermissions(request, signer) ?? []);
    const sent: string[] = [];
    for (const [place, call] of readCalls(request).entries()) {
      const auth = permissions.flatMap((entries) => entries.slice(place, place + 1));
      const txHash = await this.send(call, auth, payer);
      if (txHash !== undefined) {
        onSent(txHash);
        sent.push(txHash);
      }
    }
    if (sent.length === 0) {
      throw new ExitError(
        'nothing_to_withdraw',
        'This money was already withdrawn, or the team was changed after the copy was made.',
      );
    }
    return sent;
  }

  private async send(
    call: xdr.InvokeContractArgs,
    auth: xdr.SorobanAuthorizationEntry[],
    payer: ExitPayer,
  ): Promise<string | undefined> {
    const operation = Operation.invokeHostFunction({
      func: xdr.HostFunction.hostFunctionTypeInvokeContract(call),
      auth,
    });
    const account = await this.patiently(() => this.server.getAccount(payer.address));
    const prepared = await this.simulated(account, operation);
    if (!prepared) {
      return undefined;
    }
    const { networkPassphrase } = this;
    const signed = await payer.signTransaction(prepared.toXdr(), {
      networkPassphrase,
      address: payer.address,
    });
    const answer = await this.server.sendTransaction(
      TransactionBuilder.fromXdr(signed, networkPassphrase),
    );
    if (answer.status === 'ERROR') {
      throw new ExitError('refused', 'The network did not accept the transaction.');
    }
    return this.settled(answer.hash);
  }

  /** Simulated first: a transaction that fails on the network would open the account for nothing. */
  private async simulated(account: Account, operation: xdr.Operation) {
    const draft = new TransactionBuilder(account, {
      fee: FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(operation)
      .setTimeout(TIMEOUT_SECONDS)
      .build();
    const simulation = await this.patiently(() =>
      this.server.simulateTransaction(draft),
    );
    if (rpc.Api.isSimulationError(simulation)) {
      if (isGone(simulation.error)) {
        return;
      }
      throw refusal(simulation.error);
    }
    return rpc.assembleTransaction(draft, simulation).build();
  }

  private async settled(txHash: string): Promise<string> {
    for (let attempt = 0; attempt < TIMEOUT_SECONDS; attempt += 1) {
      const found = await this.patiently(() => this.server.getTransaction(txHash));
      if (found.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return txHash;
      }
      if (found.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new ExitError('refused', `The transaction ${txHash} failed.`);
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    throw new ExitError('refused', `The network has not confirmed ${txHash} yet.`);
  }

  private async exists(address: string): Promise<boolean> {
    try {
      await this.patiently(() => this.server.getAccount(address));
      return true;
    } catch {
      return false;
    }
  }

  private async read<T>(
    contract: string,
    method: string,
    args: xdr.ScVal[],
  ): Promise<T> {
    const nobody = new Account(Keypair.random().publicKey(), '0');
    const call = new xdr.InvokeContractArgs({
      contractAddress: new Address(contract).toScAddress(),
      functionName: method,
      args,
    });
    const draft = new TransactionBuilder(nobody, {
      fee: FEE,
      networkPassphrase: this.networkPassphrase,
    })
      .addOperation(
        Operation.invokeHostFunction({
          func: xdr.HostFunction.hostFunctionTypeInvokeContract(call),
          auth: [],
        }),
      )
      .setTimeout(TIMEOUT_SECONDS)
      .build();
    const simulation = await this.patiently(() =>
      this.server.simulateTransaction(draft),
    );
    if (rpc.Api.isSimulationError(simulation) || !simulation.result) {
      throw new Error(`The node cannot read ${method}.`);
    }
    return scValToNative(simulation.result.retval) as T;
  }
}
