import { Buffer } from 'buffer';
import {
  Address,
  nativeToScVal,
  scValToNative,
  StrKey,
  xdr,
} from '@stellar/stellar-sdk';
import type { ExitOpening } from './copy.js';

const METHOD = 'public_output_shared';
const HALF = 16;
/** The place of the signers among the arguments. The destination is next. */
const SIGNERS = 3;

const bytes = (hex: string) =>
  nativeToScVal(Buffer.from(hex, 'hex'), { type: 'bytes' });
const u32 = (value: number) => nativeToScVal(value, { type: 'u32' });
const list = (items: xdr.ScVal[]) => xdr.ScVal.scvVec(items);

/** A structure of a contract is a map with its fields in alphabetical order. */
const struct = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(
    Object.entries(fields)
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
      .map(
        ([name, value]) =>
          new xdr.ScMapEntry({
            key: nativeToScVal(name, { type: 'symbol' }),
            val: value,
          }),
      ),
  );
const key = ({ x, y }: { x: string; y: string }) =>
  struct({ x: bytes(x), y: bytes(y) });

function accountValue({ account }: ExitOpening): xdr.ScVal {
  return struct({
    nullifier_key: bytes(account.nullifier_key),
    genesis_policy: bytes(account.genesis_policy),
    genesis_view: key(account.genesis_view),
    members: list(account.members.map((member) => key(member))),
    threshold: u32(account.threshold),
    epoch_commit: bytes(account.epoch_commit),
    view: key(account.view),
    state_leaf:
      account.state_leaf === undefined ? xdr.ScVal.scvVoid() : u32(account.state_leaf),
    state_blind: bytes(account.state_blind),
  });
}

/** One call withdraws one part of the money. */
export function exitCall(input: {
  pool: string;
  opening: ExitOpening;
  signers: readonly string[];
  to: string;
}): xdr.InvokeContractArgs {
  const { opening, signers, to } = input;
  return new xdr.InvokeContractArgs({
    contractAddress: new Address(input.pool).toScAddress(),
    functionName: METHOD,
    args: [
      struct(
        Object.fromEntries(
          Object.entries(opening.note).map(([name, value]) => [name, bytes(value)]),
        ),
      ),
      u32(opening.leafIndex),
      accountValue(opening),
      list(signers.map((signer) => new Address(signer).toScVal())),
      new Address(to).toScVal(),
    ],
  });
}

export type ExitCallDetails = {
  pool: string;
  asset: string;
  amount: bigint;
  signers: string[];
  to: string;
};

const numberOf = (value: Uint8Array): bigint =>
  BigInt(`0x${Buffer.from(value).toString('hex')}`);

/** Reads from the call itself what it does. Whatever stands next to it in a file is not trusted. */
export function readExitCall(call: xdr.InvokeContractArgs): ExitCallDetails {
  const [note] = call.args;
  const [signers, to] = call.args.slice(SIGNERS);
  if (String(call.functionName) !== METHOD || !note || !signers || !to) {
    throw new Error('This call is not an exit.');
  }
  const { value, asset_hi, asset_lo } = scValToNative(note) as Record<
    'value' | 'asset_hi' | 'asset_lo',
    Uint8Array
  >;
  const asset = Buffer.concat([asset_hi.subarray(HALF), asset_lo.subarray(HALF)]);
  return {
    pool: Address.fromScAddress(call.contractAddress).toString(),
    asset: StrKey.encodeContract(asset),
    amount: numberOf(value),
    signers: scValToNative(signers) as string[],
    to: scValToNative(to) as string,
  };
}
