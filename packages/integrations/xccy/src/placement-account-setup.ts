import {
  Account,
  Asset,
  Keypair,
  Operation,
  TransactionBuilder,
  xdr,
} from '@stellar/stellar-sdk';
import { Buffer } from 'buffer';

const SETUP_BASE_FEE = '100';
const SETUP_STARTING_BALANCE = '2';

export interface PlacementAccountSetupInput {
  relayAccount: string;
  sourceSequence: string;
  account: string;
  assetCode: string;
  issuer: string;
  networkPassphrase: string;
}

export function placementAccountSetup(input: PlacementAccountSetupInput): string {
  return setupBuilder(input).build().toXDR();
}

export function signPlacementAccountSetup(
  input: PlacementAccountSetupInput & { seed: Uint8Array },
): xdr.DecoratedSignature {
  const transaction = setupBuilder(input).build();
  transaction.sign(Keypair.fromRawEd25519Seed(Buffer.from(input.seed)));
  const signature = transaction.signatures[0];
  if (!signature) {
    throw new Error('Interest Deposit trustline was not signed.');
  }
  return signature;
}

export function placementTrustlineOperation(input: {
  account: string;
  assetCode: string;
  issuer: string;
}): xdr.Operation {
  return Operation.changeTrust({
    asset: new Asset(input.assetCode, input.issuer),
    source: input.account,
  });
}

function setupBuilder(input: PlacementAccountSetupInput): TransactionBuilder {
  return new TransactionBuilder(new Account(input.relayAccount, input.sourceSequence), {
    fee: SETUP_BASE_FEE,
    networkPassphrase: input.networkPassphrase,
  })
    .addOperation(
      Operation.createAccount({
        destination: input.account,
        startingBalance: SETUP_STARTING_BALANCE,
      }),
    )
    .addOperation(placementTrustlineOperation(input))
    .setTimeout(0);
}
