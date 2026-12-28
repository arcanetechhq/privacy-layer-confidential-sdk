/** A plain-language refusal. `code` is stable, applications show their own text. */
export class ExitError extends Error {
  constructor(
    readonly code:
      | 'bad_copy'
      | 'weak_password'
      | 'wrong_password'
      | 'bad_request'
      | 'bad_destination'
      | 'wrong_signers'
      | 'nothing_to_withdraw'
      | 'different_requests'
      | 'not_a_signer'
      | 'signatures_missing'
      | 'expired'
      | 'refused',
    message: string,
  ) {
    super(message);
    this.name = 'ExitError';
  }
}
