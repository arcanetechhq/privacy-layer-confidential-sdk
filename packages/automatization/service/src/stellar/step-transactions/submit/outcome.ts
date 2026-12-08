import type { Keypair, rpc } from '@stellar/stellar-sdk';

export const INCLUSION_FEE = '10000000';

export type SubmitOutcome =
  | { readonly ok: true; readonly transactionId: string }
  | { readonly ok: false; readonly drop: boolean };

export interface SubmitContext {
  readonly server: rpc.Server;
  readonly networkPassphrase: string;
  readonly signer: Keypair;
}
