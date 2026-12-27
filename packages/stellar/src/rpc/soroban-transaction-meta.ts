import { Address, StrKey, xdr } from '@stellar/stellar-sdk';

const BIGINT_SHIFT_64 = 64n;
const MIN_TRANSFER_EVENT_TOPIC_COUNT = 3;

function extractSymbolFromScValue(value: xdr.ScVal): string | undefined {
  if (value.type === 'scvSymbol') {
    return value.sym.toString();
  }
  if (value.type === 'scvString') {
    return value.str.toString();
  }
  return undefined;
}

function extractAmountFromScValue(value: xdr.ScVal): string | undefined {
  if (value.type === 'scvString') {
    return value.str.toString();
  }
  if (value.type === 'scvI128') {
    const parts = value.i128;
    return ((parts.hi << BIGINT_SHIFT_64) + parts.lo).toString();
  }
  if (value.type === 'scvI64') {
    return value.i64.toString();
  }
  if (value.type === 'scvU64') {
    return value.u64.toString();
  }
  return undefined;
}

function contractIdToString(contractId: Buffer | Uint8Array): string {
  return StrKey.encodeContract(Buffer.from(contractId));
}

function scAddressToContractString(address: xdr.ScAddress): string | undefined {
  if (address.type !== 'scAddressTypeContract') {
    return undefined;
  }
  try {
    return contractIdToString(Buffer.from(address.contractId.toBytes()));
  } catch {
    return undefined;
  }
}

function pushSorobanV3ContractEvents(
  out: xdr.ContractEvent[],
  meta: xdr.TransactionMeta,
): void {
  if (meta.type !== 'v3') {
    return;
  }
  const soroban = meta.v3.sorobanMeta;
  if (!soroban) {
    return;
  }
  for (const event of soroban.events) {
    out.push(event);
  }
}

function pushSorobanV4ContractEvents(
  out: xdr.ContractEvent[],
  meta: xdr.TransactionMeta,
): void {
  if (meta.type !== 'v4') {
    return;
  }
  const v4 = meta.v4;
  for (const txEvent of v4.events) {
    out.push(txEvent.event);
  }
  for (const op of v4.operations) {
    for (const event of op.events) {
      out.push(event);
    }
  }
}

export function collectContractEventsFromMeta(
  meta: xdr.TransactionMeta,
): xdr.ContractEvent[] {
  const out: xdr.ContractEvent[] = [];
  if (meta.type === 'v3') {
    pushSorobanV3ContractEvents(out, meta);
  }
  if (meta.type === 'v4') {
    pushSorobanV4ContractEvents(out, meta);
  }
  return out;
}

function transferPartyAddressesFromTopics(
  topics: xdr.ScVal[],
): { from: string; to: string } | undefined {
  if (topics.length < MIN_TRANSFER_EVENT_TOPIC_COUNT) {
    return undefined;
  }
  try {
    const fromTopic = topics[1];
    const toTopic = topics[2];
    if (!fromTopic || !toTopic) {
      return undefined;
    }
    return {
      from: Address.fromScVal(fromTopic).toString(),
      to: Address.fromScVal(toTopic).toString(),
    };
  } catch {
    return undefined;
  }
}

function tryParseTransferFromEvent(
  event: xdr.ContractEvent,
  poolContractId: string,
): string | undefined {
  if (event.type.name !== 'contract') {
    return undefined;
  }
  const body = event.body;
  if (body.type !== 'v0') {
    return undefined;
  }
  const v0 = body.v0;
  const topics = v0.topics;
  if (!Array.isArray(topics) || topics.length < MIN_TRANSFER_EVENT_TOPIC_COUNT) {
    return undefined;
  }
  const eventName = extractSymbolFromScValue(topics[0]!);
  if (!eventName || eventName.toLowerCase() !== 'transfer') {
    return undefined;
  }
  const parties = transferPartyAddressesFromTopics(topics);
  if (!parties) {
    return undefined;
  }
  if (parties.from !== poolContractId && parties.to !== poolContractId) {
    return undefined;
  }
  return extractAmountFromScValue(v0.data);
}

export function tryExtractTransferAmountRawFromMeta(
  meta: xdr.TransactionMeta | undefined,
  poolContractId: string,
): string | undefined {
  if (!meta) {
    return undefined;
  }
  const normalizedPool = poolContractId.trim();
  if (!normalizedPool) {
    return undefined;
  }
  for (const event of collectContractEventsFromMeta(meta)) {
    const amount = tryParseTransferFromEvent(event, normalizedPool);
    if (amount !== undefined) {
      return amount;
    }
  }
  return undefined;
}

function firstInvokeContractFromHostFunction(
  hostFunction: xdr.HostFunction,
): xdr.InvokeContractArgs | undefined {
  if (hostFunction.type !== 'hostFunctionTypeInvokeContract') {
    return undefined;
  }
  return hostFunction.invokeContract;
}

function contractIdFromInvokeHostOperation(op: xdr.Operation): string | undefined {
  const body = op.body;
  if (body.type !== 'invokeHostFunction') {
    return undefined;
  }
  const invoke = body.invokeHostFunctionOp;
  const hostFunction = invoke.hostFunction;
  const invokeContract = firstInvokeContractFromHostFunction(hostFunction);
  if (!invokeContract) {
    return undefined;
  }
  return scAddressToContractString(invokeContract.contractAddress);
}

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

export function extractInvokedPoolContractFromEnvelope(
  envelope: xdr.TransactionEnvelope,
): string | undefined {
  for (const op of operationsFromEnvelope(envelope)) {
    const id = contractIdFromInvokeHostOperation(op);
    if (id) {
      return id;
    }
  }
  return undefined;
}
