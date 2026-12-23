# @arcanetech/privacy-sdk-automatization-plan

## 0.2.0

### Minor Changes

- ce5fb02: Confirm derives a stable Plan ID from the initial Deposit's pinned output commitments, and a second Confirm of that Plan ID returns the same Plan.

## 0.1.0

### Minor Changes

- 3aa88ee: Give every drafted Plan its own note random so identical recipients and amounts do not share pinned commitments. Deposit signing waits on the service job, and pool submission still restores archived contract code.

## 0.0.1

### Patch Changes

- 585ce3e: Share the Deposit invocation shape, bigint Plan JSON, and the pinned-output amount so the client and the automation service describe the same values.
- 6e69254: Share a Plan document a caller can read to see whether it is funded, which Step is underfunded, and whether a Step is executed or blocked. A Payout's transfer Step is present only when an intermediate Transfer is required.
