import { Buffer } from 'buffer';
import { Address, xdr } from '@stellar/stellar-sdk';

export type PoolTransactEvidence = {
  poolContractId: string;
  owner: string;
  zkConfigNonce: bigint;
  publicSignals: string;
  ciphertextHex?: string;
};

function operationsFromEnvelope(envelope: xdr.TransactionEnvelope): xdr.Operation[] {
  if (envelope.type === 'envelopeTypeTx') {
    return [...envelope.v1.tx.operations];
  }
  if (envelope.type === 'envelopeTypeTxV0') {
    return [...envelope.v0.tx.operations];
  }
  if (envelope.type === 'envelopeTypeTxFeeBump') {
    const inner = envelope.feeBump.tx.innerTx;
    if (inner.type !== 'envelopeTypeTx') {
      return [];
    }
    return [...inner.v1.tx.operations];
  }
  return [];
}

function invokeContractArgs(
  operation: xdr.Operation,
): xdr.InvokeContractArgs | undefined {
  const body = operation.body;
  if (body.type !== 'invokeHostFunction') {
    return undefined;
  }
  const hostFunction = body.invokeHostFunctionOp.hostFunction;
  if (hostFunction.type !== 'hostFunctionTypeInvokeContract') {
    return undefined;
  }
  return hostFunction.invokeContract;
}

function functionName(invoke: xdr.InvokeContractArgs): string {
  return invoke.functionName.toString();
}

function scValueBytesHex(value: xdr.ScVal | undefined): string | undefined {
  if (!value || value.type !== 'scvBytes') {
    return undefined;
  }
  return Buffer.from(value.bytes.toBytes()).toString('hex');
}

function scValueU64(value: xdr.ScVal | undefined): bigint | undefined {
  if (!value) {
    return undefined;
  }
  if (value.type === 'scvU64') {
    return BigInt(value.u64.toString());
  }
  if (value.type === 'scvU32') {
    return BigInt(value.u32);
  }
  return undefined;
}

function scValueAddress(value: xdr.ScVal | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  try {
    return Address.fromScVal(value).toString();
  } catch {
    return undefined;
  }
}

function evidenceFromTransact(
  invoke: xdr.InvokeContractArgs,
  poolContractId: string,
): PoolTransactEvidence | undefined {
  const owner = scValueAddress(invoke.args[0]);
  const zkConfigNonce = scValueU64(invoke.args[1]);
  const publicSignals = scValueBytesHex(invoke.args[3]);
  if (!owner || zkConfigNonce === undefined || !publicSignals) {
    return undefined;
  }
  const ciphertextHex = scValueBytesHex(invoke.args[4]);
  return {
    poolContractId,
    owner,
    zkConfigNonce,
    publicSignals,
    ...(ciphertextHex ? { ciphertextHex } : {}),
  };
}

function evidenceFromHelper(
  invoke: xdr.InvokeContractArgs,
): PoolTransactEvidence | undefined {
  const owner = scValueAddress(invoke.args[0]);
  const zkConfigNonce = scValueU64(invoke.args[1]);
  const publicSignals = scValueBytesHex(invoke.args[3]);
  if (!owner || zkConfigNonce === undefined || !publicSignals) {
    return undefined;
  }
  return {
    poolContractId: '',
    owner,
    zkConfigNonce,
    publicSignals,
  };
}

export function extractPoolTransactEvidenceFromEnvelope(
  envelope: xdr.TransactionEnvelope,
  invokedPoolContractId?: string,
): PoolTransactEvidence | undefined {
  for (const operation of operationsFromEnvelope(envelope)) {
    const invoke = invokeContractArgs(operation);
    if (!invoke) {
      continue;
    }
    const name = functionName(invoke);
    if (name === 'transact') {
      const poolContractId =
        invokedPoolContractId ??
        Address.fromScAddress(invoke.contractAddress).toString();
      return evidenceFromTransact(invoke, poolContractId);
    }
    if (name === 'submit_with_passage') {
      const evidence = evidenceFromHelper(invoke);
      if (!evidence) {
        return undefined;
      }
      return {
        ...evidence,
        poolContractId: invokedPoolContractId ?? evidence.poolContractId,
      };
    }
  }
  return undefined;
}
