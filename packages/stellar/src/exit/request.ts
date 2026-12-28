import { Buffer } from 'buffer';
import { authorizeInvocation, StrKey, xdr } from '@stellar/stellar-sdk';
import { exitCall, readExitCall, type ExitCallDetails } from './call.js';
import type { ExitCopy, ExitPart } from './copy.js';
import { ExitError } from './exit-error.js';

const REQUEST_VERSION = 1;

/** Passed between the signers as text. It contains the secrets of the account, so it must not become public. */
export type ExitRequest = {
  version: typeof REQUEST_VERSION;
  networkPassphrase: string;
  /** Signatures are worth nothing after this ledger. */
  validUntilLedger: number;
  /** One call for each part of the money. */
  calls: string[];
  /** For each signer, a signed permission for each call. */
  signatures: Record<string, string[]>;
};

export type ExitDetails = {
  pool: string;
  to: string;
  parts: { asset: string; amount: bigint }[];
  signers: string[];
  signedBy: string[];
  validUntilLedger: number;
  networkPassphrase: string;
};

/** What a wallet does with `signAuthEntry`: signs the hash of the given preimage, base64 in and out. */
export type SignAuthEntry = (
  preimageXdr: string,
  options: { networkPassphrase: string; address: string },
) => Promise<string>;

function checkDestination(copy: ExitCopy, to: string): void {
  if (!StrKey.isValidEd25519PublicKey(to) && !StrKey.isValidContract(to)) {
    throw new ExitError('bad_destination', 'This is not a Stellar address.');
  }
  const dead = [
    copy.address,
    copy.poolContract,
    copy.registryContract,
    ...copy.parts.map(({ asset }) => asset),
  ];
  if (dead.includes(to)) {
    throw new ExitError(
      'bad_destination',
      'Money sent to this address would be lost. Choose another one.',
    );
  }
}

function checkSigners(copy: ExitCopy, signers: readonly string[]): void {
  const isRight =
    new Set(signers).size === signers.length &&
    signers.length >= copy.threshold &&
    signers.every((signer) => copy.members.includes(signer));
  if (!isRight) {
    throw new ExitError(
      'wrong_signers',
      `Choose at least ${copy.threshold} different members.`,
    );
  }
}

/** Prepares the withdrawal of the given parts. Nothing is sent and nothing becomes public. */
export function prepareExit(input: {
  copy: ExitCopy;
  parts: readonly ExitPart[];
  to: string;
  /** Exactly these members have to sign. */
  signers: readonly string[];
  validUntilLedger: number;
}): ExitRequest {
  const { copy, parts, to, signers, validUntilLedger } = input;
  checkDestination(copy, to);
  checkSigners(copy, signers);
  if (parts.length === 0) {
    throw new ExitError('nothing_to_withdraw', 'There is no money to withdraw.');
  }
  return {
    version: REQUEST_VERSION,
    networkPassphrase: copy.networkPassphrase,
    validUntilLedger,
    calls: parts.map(({ opening }) =>
      exitCall({ pool: copy.poolContract, opening, signers, to }).toXdr('base64'),
    ),
    signatures: {},
  };
}

export const readCalls = ({ calls }: ExitRequest): xdr.InvokeContractArgs[] =>
  calls.map((call) => xdr.InvokeContractArgs.fromXdr(call, 'base64'));

/** Signed permissions of one member, if there is one for each call. */
export function readPermissions(
  request: ExitRequest,
  signer: string,
): xdr.SorobanAuthorizationEntry[] | undefined {
  const texts = Object.entries(request.signatures).find(([who]) => who === signer)?.[1];
  if (texts?.length !== request.calls.length) {
    return undefined;
  }
  const entries = texts.map((text) =>
    xdr.SorobanAuthorizationEntry.fromXdr(text, 'base64'),
  );
  const isRight = entries.every((entry, place) => {
    const called = entry.rootInvocation.function;
    return (
      called.type === 'sorobanAuthorizedFunctionTypeContractFn' &&
      called.contractFn.toXdr('base64') === request.calls[place]
    );
  });
  return isRight ? entries : undefined;
}

function oneAnswer<T>(values: readonly T[], what: string): T {
  const [first] = values;
  if (first === undefined || new Set(values.map(String)).size !== 1) {
    throw new Error(`The calls do not agree about ${what}.`);
  }
  return first;
}

/** What the request really does. Everybody reads this before signing. */
export function readExitDetails(request: ExitRequest): ExitDetails {
  try {
    const calls: ExitCallDetails[] = readCalls(request).map((call) =>
      readExitCall(call),
    );
    const signers = calls[0]?.signers ?? [];
    oneAnswer(
      calls.map((call) => call.signers),
      'the signers',
    );
    return {
      pool: oneAnswer(
        calls.map(({ pool }) => pool),
        'the pool',
      ),
      to: oneAnswer(
        calls.map(({ to }) => to),
        'the destination',
      ),
      parts: calls.map(({ asset, amount }) => ({ asset, amount })),
      signers,
      signedBy: signers.filter((signer) => readPermissions(request, signer)),
      validUntilLedger: request.validUntilLedger,
      networkPassphrase: request.networkPassphrase,
    };
  } catch {
    throw new ExitError('bad_request', 'This is not a request to withdraw.');
  }
}

export function readExitRequest(text: string): ExitRequest {
  let request: ExitRequest | undefined;
  try {
    request = JSON.parse(text) as ExitRequest;
  } catch {
    request = undefined;
  }
  if (
    request?.version !== REQUEST_VERSION ||
    !Array.isArray(request.calls) ||
    !Number.isSafeInteger(request.validUntilLedger) ||
    typeof request.networkPassphrase !== 'string' ||
    typeof request.signatures !== 'object'
  ) {
    throw new ExitError('bad_request', 'This is not a request to withdraw.');
  }
  readExitDetails(request);
  return request;
}

/** One member signs every call with the wallet. The signature covers the amount and the destination. */
export async function signExit(
  request: ExitRequest,
  wallet: { address: string; signAuthEntry: SignAuthEntry },
): Promise<ExitRequest> {
  const { address, signAuthEntry } = wallet;
  if (!readExitDetails(request).signers.includes(address)) {
    throw new ExitError('not_a_signer', 'This wallet is not among the signers.');
  }
  const { networkPassphrase, validUntilLedger } = request;
  const signed: string[] = [];
  for (const call of readCalls(request)) {
    const entry = await authorizeInvocation({
      publicKey: address,
      signer: async (preimage) => {
        const signature = await signAuthEntry(preimage.toXdr('base64'), {
          networkPassphrase,
          address,
        });
        return { signature: Buffer.from(signature, 'base64'), publicKey: address };
      },
      validUntilLedgerSeq: validUntilLedger,
      networkPassphrase,
      invocation: new xdr.SorobanAuthorizedInvocation({
        function:
          xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(call),
        subInvocations: [],
      }),
    });
    signed.push(entry.toXdr('base64'));
  }
  return { ...request, signatures: { ...request.signatures, [address]: signed } };
}

/** Puts together the answers of the signers. They must answer the same request. */
export function joinExits(requests: readonly ExitRequest[]): ExitRequest {
  const [first] = requests;
  if (!first) {
    throw new ExitError('bad_request', 'There is no request.');
  }
  const bodyOf = ({ calls, validUntilLedger, networkPassphrase }: ExitRequest) =>
    JSON.stringify([calls, validUntilLedger, networkPassphrase]);
  if (requests.some((request) => bodyOf(request) !== bodyOf(first))) {
    throw new ExitError(
      'different_requests',
      'These files answer different requests. Ask everybody to sign the same one.',
    );
  }
  return {
    ...first,
    signatures: Object.assign(
      {},
      ...requests.map(({ signatures }) => signatures),
    ) as ExitRequest['signatures'],
  };
}
