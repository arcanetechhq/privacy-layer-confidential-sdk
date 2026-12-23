# @arcanetech/privacy-sdk-automatization-client

## 0.2.1

### Patch Changes

- 3683c2c: Decode Protocol 30 ledger XDR with a single Stellar SDK 17.5.0.

## 0.2.0

### Minor Changes

- 493a1d6: Confirm recomputes the Plan ID and recovers a lost Confirm response by reading that Plan. Read reports a missing Plan as `PlanNotFoundError`. Unrecovered Confirm HTTP 400 reports `ConfirmValidationError` with the service reason.

### Patch Changes

- Updated dependencies [ce5fb02]
  - @arcanetech/privacy-sdk-automatization-plan@0.2.0

## 0.1.0

### Minor Changes

- 3aa88ee: Give every drafted Plan its own note random so identical recipients and amounts do not share pinned commitments. Deposit signing waits on the service job, and pool submission still restores archived contract code.

### Patch Changes

- Updated dependencies [3aa88ee]
  - @arcanetech/privacy-sdk-automatization-plan@0.1.0

## 0.0.1

### Patch Changes

- 585ce3e: Compose and confirm a Plan through an automation service, sign a Deposit, and read pool presence.
- 585ce3e: Raise a Step's Free tokens to its Fee quote before a Deposit authorization is signed, so the depositor signs a Soroban authorization instead of a decimal message.
- 298dacf: Show a saved Plan and mark each Step executed or blocked from a presence report. Omit a Payout's transfer when that Step is absent.
- Updated dependencies [585ce3e]
- Updated dependencies [6e69254]
  - @arcanetech/privacy-sdk-automatization-plan@0.0.1
