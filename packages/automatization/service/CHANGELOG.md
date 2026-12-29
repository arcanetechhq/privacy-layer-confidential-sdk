# @arcanetech/privacy-sdk-automatization-service

## 0.2.3

### Patch Changes

- Updated dependencies [50a61af]
  - @arcanetech/privacy-sdk-stellar@0.10.1

## 0.2.2

### Patch Changes

- Updated dependencies [e2030c0]
  - @arcanetech/privacy-sdk-stellar@0.10.0

## 0.2.1

### Patch Changes

- 3683c2c: Decode Protocol 30 ledger XDR with a single Stellar SDK 17.5.0.
- Updated dependencies [3683c2c]
  - @arcanetech/privacy-sdk-stellar@0.9.1

## 0.2.0

### Minor Changes

- ce5fb02: Confirm derives a stable Plan ID from the initial Deposit's pinned output commitments, and a second Confirm of that Plan ID returns the same Plan.

### Patch Changes

- 3d6795b: Rebuild pinned withdraw Merkle witnesses at the pool tree depth so a payout can prove against the live pool.
- Updated dependencies [ce5fb02]
- Updated dependencies [1c761dc]
  - @arcanetech/privacy-sdk-automatization-plan@0.2.0
  - @arcanetech/privacy-sdk-stellar@0.9.0

## 0.1.0

### Minor Changes

- 3aa88ee: Give every drafted Plan its own note random so identical recipients and amounts do not share pinned commitments. Deposit signing waits on the service job, and pool submission still restores archived contract code.

### Patch Changes

- Updated dependencies [3aa88ee]
  - @arcanetech/privacy-sdk-automatization-plan@0.1.0

## 0.0.4

### Patch Changes

- 8d3ed85: Build pool transactions with stellar-sdk 17 and restore archived contract code before submission.

## 0.0.3

### Patch Changes

- e4bb218: Require privacy pool client 0.16.0 so plan execution uses the same contracts as the Stellar preset.
- Updated dependencies [d6370f8]
  - @arcanetech/privacy-sdk-stellar@0.8.6

## 0.0.2

### Patch Changes

- Updated dependencies [8c1474c]
  - @arcanetech/privacy-sdk-stellar@0.8.5

## 0.0.1

### Patch Changes

- 585ce3e: Compose a Plan and run its Steps behind quote, proof, inspect, and submit ports. Create mode 010 notes on the Initial Deposit, and add an intermediate Transfer only when those notes do not fit.
- 585ce3e: Raise a Step's Free tokens to its Fee quote before a Deposit authorization is signed, so the depositor signs a Soroban authorization instead of a decimal message.
- Updated dependencies [585ce3e]
- Updated dependencies [6e69254]
- Updated dependencies [585ce3e]
  - @arcanetech/privacy-sdk-automatization-plan@0.0.1
  - @arcanetech/privacy-sdk-stellar@0.8.4
