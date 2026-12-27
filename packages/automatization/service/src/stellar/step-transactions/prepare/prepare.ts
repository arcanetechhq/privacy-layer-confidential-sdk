import {
  resolveTransactionAuditParams,
  type DepositSlot,
  type WithdrawResult,
  type WithdrawSlot,
} from '@arcanetech/stellar-privacy-pool-zk-sdk';
import type { rpc } from '@stellar/stellar-sdk';
import type { ProofRequest } from '../../../ports/index.js';
import {
  inspectPassage,
  type StellarKytAccess,
  type StellarServiceNetwork,
} from '../../kyt/index.js';
import type { BoundStellarNotes } from '../../notes/index.js';
import type { SorobanPoolReader } from '../../pool/index.js';
import type { FieldPair } from '../../shared/index.js';
import { assertBalance, assertPinnedSignals, withdrawAddress } from './checks.js';
import { PoolRootChangedError } from './pool-root-changed-error.js';
import { simulateTransact, type PackedTransaction } from './simulate.js';
import {
  applicationIdHints,
  depositFrom,
  feeDeposit,
  pinnedInputWithdraws,
  pinnedOutputDeposits,
  type SlotContext,
} from './slots.js';

export interface NoteOwners {
  readonly service: FieldPair;
  readonly unspent?: { readonly publicKey: FieldPair; readonly scalar: string };
}

export interface PrepareContext extends SlotContext {
  readonly server: rpc.Server;
  readonly reader: SorobanPoolReader;
  readonly network: StellarServiceNetwork;
  readonly kyt: StellarKytAccess;
  readonly serviceAccount: string;
  readonly zkConfigNonce: bigint;
  readonly auditPublicKey: FieldPair;
  readonly ensureNoteOwners?: (owners: NoteOwners) => Promise<void>;
  readonly resolveFeeNk?: (collector: string) => Promise<string>;
}

export type PreparedStep =
  | {
      readonly refused: false;
      readonly authEntries: readonly string[];
      readonly packed: PackedTransaction;
    }
  | { readonly refused: true; readonly reason: string };

interface StepSlots {
  readonly root: string;
  readonly withdraws: WithdrawSlot[];
  readonly deposits: DepositSlot[];
}

function withdrawsFor(input: {
  context: PrepareContext;
  planNotes: BoundStellarNotes;
  request: ProofRequest;
  leaves: readonly string[];
  root: string;
  depth: number;
}): WithdrawSlot[] {
  const { pinnedInputs, pinnedOutputs } = input.request.step;
  return pinnedInputWithdraws(input.context, input.planNotes, {
    inputs: pinnedInputs,
    outputCount: pinnedOutputs.length,
    leaves: input.leaves,
    root: input.root,
    depth: input.depth,
  });
}

async function poolWitnessState(
  context: PrepareContext,
  request: ProofRequest,
): Promise<{
  readonly leaves: readonly string[];
  readonly root: string;
  readonly depth: number;
}> {
  const pinned = request.step.pinnedInputs.length > 0;
  const leaves = pinned ? await context.reader.readLeaves() : [];
  const root = await context.reader.readRoot();
  if (BigInt(root) !== BigInt(request.root)) {
    throw new PoolRootChangedError();
  }
  const depth = pinned ? await context.reader.readDepth() : 0;
  return { leaves, root, depth };
}

async function unspentDeposits(
  context: PrepareContext,
  unspent: ProofRequest['unspentNote'],
): Promise<DepositSlot[]> {
  const service = context.notes.servicePublicKey;
  if (unspent === undefined || unspent.amount <= 0n) {
    await context.ensureNoteOwners?.({ service });
    return [];
  }
  const opened = context.notes.openUnspent(unspent.amount, unspent.scalar);
  await context.ensureNoteOwners?.({
    service,
    unspent: { publicKey: opened.ownerPub, scalar: unspent.scalar },
  });
  return [depositFrom(context, opened, unspent.amount)];
}

async function stepSlots(
  context: PrepareContext,
  request: ProofRequest,
  planNotes: BoundStellarNotes,
): Promise<StepSlots> {
  const { pinnedOutputs } = request.step;
  const { leaves, root, depth } = await poolWitnessState(context, request);
  const withdraws = withdrawsFor({
    context,
    planNotes,
    request,
    leaves,
    root,
    depth,
  });
  const recipient =
    request.publicWithdrawal === 0n && request.recipient.startsWith('stpl1')
      ? request.recipient
      : undefined;
  const deposits: DepositSlot[] = pinnedOutputDeposits(
    context,
    planNotes,
    pinnedOutputs,
    recipient,
  );
  if (request.feeNote.amount > 0n) {
    deposits.push(
      feeDeposit(context, {
        collector: request.feeNote.collector,
        amount: request.feeNote.amount,
        nkCommit: await requiredFeeNk(context, request.feeNote.collector),
      }),
    );
  }
  deposits.push(...(await unspentDeposits(context, request.unspentNote)));
  if (
    deposits.length > context.layout.nOuts ||
    withdraws.length > context.layout.nIns
  ) {
    throw new Error('The step does not fit the pool circuit');
  }
  return { root, withdraws, deposits };
}

async function requiredFeeNk(
  context: PrepareContext,
  collector: string,
): Promise<string> {
  if (context.resolveFeeNk === undefined) {
    throw new Error('Fee note is missing its nullifier-key commitment');
  }
  return context.resolveFeeNk(collector);
}

function prove(
  context: PrepareContext,
  request: ProofRequest,
  slots: StepSlots,
): Promise<WithdrawResult> {
  const address = withdrawAddress(request.publicWithdrawal, request.recipient);
  const asset = context.notes.asset;
  return context.sdk.proveTransaction(
    {
      stateRoot: slots.root,
      withdrawAddressHi: address.hi,
      withdrawAddressLo: address.lo,
      privKeyScalar: context.notes.serviceScalar,
    },
    {
      publicDeposits: [request.publicDeposit.toString()],
      publicWithdrawals: [request.publicWithdrawal.toString()],
      publicDepositedAssets: [request.publicDeposit > 0n ? asset : ['0', '0']],
      publicWithdrawnAssets: [request.publicWithdrawal > 0n ? asset : ['0', '0']],
    },
    slots.withdraws,
    slots.deposits,
    resolveTransactionAuditParams(
      context.notes.applicationId,
      context.auditPublicKey,
      context.layout.nAuditSlots,
    ),
  );
}

function inspect(
  context: PrepareContext,
  input: {
    readonly from: string;
    readonly slots: StepSlots;
    readonly proved: WithdrawResult;
  },
) {
  return inspectPassage({
    server: context.server,
    kyt: context.kyt,
    poolContract: context.network.poolContract,
    zkConfigNonce: context.zkConfigNonce,
    owner: input.from,
    proofHex: input.proved.proof_hex,
    publicHex: input.proved.public_hex,
    ciphertextHex: input.proved.ciphertext_hex,
    outputNoteEphemeralScalars: input.proved.output_note_ephemeral_scalars,
    applicationIdHints: applicationIdHints(
      context,
      input.slots.withdraws.length,
      input.slots.deposits.length,
    ),
  });
}

export async function prepareStep(
  context: PrepareContext,
  request: ProofRequest,
  from: string,
  planNotes: BoundStellarNotes,
): Promise<PreparedStep> {
  const slots = await stepSlots(context, request, planNotes);
  assertBalance({
    publicDeposit: request.publicDeposit,
    publicWithdrawal: request.publicWithdrawal,
    feeAmount: request.feeNote.amount,
    unspentAmount: request.unspentNote?.amount ?? 0n,
    inputs: request.step.pinnedInputs,
    outputs: request.step.pinnedOutputs,
  });
  const proved = await prove(context, request, slots);
  assertPinnedSignals(
    proved.public_hex,
    context.layout.nIns,
    request.step.pinnedOutputs,
  );
  const approval = await inspect(context, { from, slots, proved });
  if (!approval.approved) {
    return { refused: true, reason: approval.reason };
  }
  const simulated = await simulateTransact(context, {
    from,
    proofHex: proved.proof_hex,
    publicHex: proved.public_hex,
    ciphertextHex: proved.ciphertext_hex,
    kytExpirationLedger: approval.expiresAtLedger,
    kytSignature: approval.signature,
  });
  return {
    refused: false,
    authEntries: simulated.authEntries,
    packed: simulated.packed,
  };
}
