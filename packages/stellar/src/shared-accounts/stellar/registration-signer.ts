import {
  Address,
  authorizeInvocation,
  Keypair,
  nativeToScVal,
  xdr,
} from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';
import type { StellarRpcServer } from '../../rpc/server.js';
import { fieldBytes } from '../core.js';
import type { SignRegistration } from '../ports.js';

/** About one hour. */
const VALID_LEDGERS = 700;

const bytes = (value: bigint) => nativeToScVal(fieldBytes(value), { type: 'bytes' });

type Registration = Parameters<SignRegistration>[0];

const proofValue = ({ R8, S }: Registration['proof']) =>
  nativeToScVal(
    { r8_x: fieldBytes(R8[0]), r8_y: fieldBytes(R8[1]), s: fieldBytes(S) },
    {
      type: {
        r8_x: ['symbol', 'bytes'],
        r8_y: ['symbol', 'bytes'],
        s: ['symbol', 'bytes'],
      },
    },
  );

function registrationCall(input: Registration): xdr.SorobanAuthorizedInvocation {
  const call = new xdr.InvokeContractArgs({
    contractAddress: new Address(input.registryContract).toScAddress(),
    functionName: 'register_private_address',
    args: [
      new Address(input.owner).toScVal(),
      bytes(input.publicKey[0]),
      bytes(input.publicKey[1]),
      bytes(input.nkCommit),
      proofValue(input.proof),
    ],
  });
  return new xdr.SorobanAuthorizedInvocation({
    function:
      xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call),
    subInvocations: [],
  });
}

/** Signs "register this address" with the account's own key. The relayer pays and submits. */
export function createRegistrationSigner(input: {
  rpcServer: StellarRpcServer;
  networkPassphrase: string;
}): SignRegistration {
  return async (registration) => {
    const { sequence } = await input.rpcServer.getLatestLedger();
    const entry = await authorizeInvocation({
      signer: Keypair.fromRawEd25519Seed(Buffer.from(registration.signerSeed)),
      validUntilLedgerSeq: sequence + VALID_LEDGERS,
      networkPassphrase: input.networkPassphrase,
      authV2: true,
      invocation: registrationCall(registration),
    });
    return entry.toXdr('base64');
  };
}
