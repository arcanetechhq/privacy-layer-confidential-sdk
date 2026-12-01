---
'@arcanetech/privacy-sdk-blend': patch
'@arcanetech/privacy-sdk-xccy': patch
'@arcanetech/privacy-sdk-relay': patch
---

Return a signed placement account setup from `placementTransaction` so the relayer can create the one-off Interest Deposit account and its trustline before it simulates the placement. Add `placementEnvelope` and `placementSetup` to the relay package type. Encode the xccy LockYield pool id as the contract's single-field struct.
