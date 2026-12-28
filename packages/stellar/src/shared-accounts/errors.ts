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
      | 'payee_changed'
      | 'fee_changed'
      | 'not_enough_approvals'
      | 'member_not_registered'
      | 'bad_team'
      | 'bad_amount'
      | 'needs_attention'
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
