# @arcanetech/privacy-sdk-blend

## 0.1.7

### Patch Changes

- Updated dependencies [50a61af]
  - @arcanetech/privacy-sdk-stellar@0.10.1

## 0.1.6

### Patch Changes

- Updated dependencies [e2030c0]
  - @arcanetech/privacy-sdk-stellar@0.10.0

## 0.1.5

### Patch Changes

- 3683c2c: Decode Protocol 30 ledger XDR with a single Stellar SDK 17.5.0.
- Updated dependencies [3683c2c]
  - @arcanetech/privacy-sdk-stellar@0.9.1

## 0.1.4

### Patch Changes

- Updated dependencies [1c761dc]
  - @arcanetech/privacy-sdk-stellar@0.9.0

## 0.1.3

### Patch Changes

- Updated dependencies [d6370f8]
  - @arcanetech/privacy-sdk-stellar@0.8.6

## 0.1.2

### Patch Changes

- 87aef99: Return a signed placement account setup from `placementTransaction` so the relayer can create the one-off Interest Deposit account and its trustline before it simulates the placement. Add `placementEnvelope` and `placementSetup` to the relay package type. Encode the xccy LockYield pool id as the contract's single-field struct.

## 0.1.1

### Patch Changes

- 4875d86: Republish the Interest Deposit packages. The registry already has 0.1.0 staged, so that version cannot be published.

## 0.1.0

### Minor Changes

- 8c1474c: Add Blend Interest Deposit placement. A public deposit that returns a Blend payout uses the public-withdrawal fee.

### Patch Changes

- Updated dependencies [8c1474c]
  - @arcanetech/privacy-sdk-stellar@0.8.5
