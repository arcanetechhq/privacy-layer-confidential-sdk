---
'@arcanetech/privacy-sdk-stellar': minor
'@arcanetech/privacy-sdk-relay': minor
---

Add accounts that several people hold together. `createStellarSharedAccounts()` creates accounts, prepares and checks requests, and sends them when M of N members have approved. `signMessage` shows every approval, team confirmation, and cancellation in the member's wallet first. `createSharedAccountRelay()` submits their operations. The new entry `@arcanetech/privacy-sdk-stellar/exit` and its page withdraw the money of such an account with a copy, the members' wallets, and a public node only. The first such withdrawal closes the account: `isClosed` becomes true, and the account neither pays nor changes any more. Members can pass requests, approvals, and invitations to each other as a file or a link with `exportRequest()`, `exportInvitation()`, and `openFile()` when the exchange does not work. `refreshCopy()` and the page bring an older copy up to date from a public node.
