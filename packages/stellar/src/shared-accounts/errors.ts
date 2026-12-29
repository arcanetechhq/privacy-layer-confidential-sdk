/** A plain-language refusal. `code` is stable, applications show their own text. */
export class SharedAccountError extends Error {
  constructor(
    readonly code:
      | 'not_enough_money'
      | 'merge_first'
      | 'nothing_to_merge'
      | 'not_in_team'
      | 'account_is_behind'
      | 'account_closed'
      | 'request_not_open'
      /** Somebody sends the request right now, so it can no longer be stopped. */
      | 'request_sending'
      | 'payee_changed'
      | 'fee_changed'
      | 'not_enough_approvals'
      | 'member_not_registered'
      | 'bad_team'
      | 'bad_amount'
      | 'needs_attention'
      /** The person refused in the wallet, or the wallet could not sign. */
      | 'wallet_declined'
      /** Another address than the one of the member is chosen in the wallet. */
      | 'wrong_wallet'
      /** Not a file or a link of a shared account, or it is damaged. */
      | 'bad_file'
      /** The file is for other people. */
      | 'not_for_you'
      | 'nothing_to_pass'
      | 'unknown_account'
      | 'unknown_request',
    message: string,
    /** For `needs_attention`: what a person has to read before signing. */
    readonly warnings: readonly string[] = [],
  ) {
    super(message);
    this.name = 'SharedAccountError';
  }
}
