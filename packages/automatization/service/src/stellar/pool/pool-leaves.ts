import { Address, xdr, type rpc } from '@stellar/stellar-sdk';

const LEAF_BATCH_SIZE = 100;
const BLS_SCALAR_FIELD =
  0x73_ed_a7_53_29_9d_7d_48_33_39_d8_08_09_a1_d8_05_53_bd_a4_02_ff_fe_5b_fe_ff_ff_ff_ff_00_00_00_01n;

function leafKey(contractId: string, leafIndex: number): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Leaf'), xdr.ScVal.scvU32(leafIndex)]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
}

function leafIndexFromKey(key: xdr.ScVal): number | undefined {
  if (key.type !== 'scvVec' || key.vec?.length !== 2) {
    return undefined;
  }
  const [tag, indexValue] = key.vec;
  if (
    tag?.type !== 'scvSymbol' ||
    String(tag.sym) !== 'Leaf' ||
    indexValue?.type !== 'scvU32'
  ) {
    return undefined;
  }
  return indexValue.u32;
}

function commitmentFromValue(value: xdr.ScVal): string | undefined {
  if (value.type !== 'scvBytes') {
    return undefined;
  }
  const hex = Buffer.from(value.bytes.toBytes()).toString('hex');
  return (BigInt(`0x${hex}`) % BLS_SCALAR_FIELD).toString();
}

function collect(
  entries: readonly rpc.Api.LedgerEntryResult[],
  byIndex: Map<number, string>,
): void {
  for (const entry of entries) {
    if (entry.val.type !== 'contractData') {
      continue;
    }
    const data = entry.val.contractData;
    const leafIndex = leafIndexFromKey(data.key);
    const commitment = commitmentFromValue(data.val);
    if (leafIndex === undefined || commitment === undefined) {
      continue;
    }
    byIndex.set(leafIndex, commitment);
  }
}

export async function readPoolLeafCommitments(
  server: rpc.Server,
  contractId: string,
  endIndex: number,
): Promise<string[]> {
  const byIndex = new Map<number, string>();
  for (let offset = 0; offset < endIndex; offset += LEAF_BATCH_SIZE) {
    const keys = Array.from(
      { length: Math.min(LEAF_BATCH_SIZE, endIndex - offset) },
      (_, index) => leafKey(contractId, offset + index),
    );
    const response = await server.getLedgerEntries(...keys);
    collect(response.entries, byIndex);
  }
  return Array.from({ length: endIndex }, (_, leafIndex) => {
    const commitment = byIndex.get(leafIndex);
    if (commitment === undefined) {
      throw new Error(`Missing Merkle leaf ${String(leafIndex)} in pool storage.`);
    }
    return commitment;
  });
}
