# LockYield Interest Deposit

Place private notes into a market, and return the underlying to a private address when the exit time has passed.

## Register the records

Pass `xccyInterestDepositDefinitions` when you create the client. Save the chain index, the G address, the market, and the token. Read the position from the Adapter when you show the amount.

```ts
import {
  saveInterestDeposit,
  xccyInterestDepositDefinitions,
} from '@arcanetech/privacy-sdk-xccy';

await saveInterestDeposit(client.state.bridge, {
  chainIndex: 0,
  account: 'G...',
  marketId: 'aa',
  token: 'C...',
  principal: '1000',
  lockedRate: '0.05',
  exitTime: '1735689600',
});
```

`listInterestDeposits` reads those records back.

## Read the market

Read the fee buffer and the current book quote from LockYield. Offer a market only when its term has started, its closing window has not started, the Adapter lists both the token and the market, and LockYield has approved it. Compare those windows with the ledger close time.

```ts
import { readPlacementMarket } from '@arcanetech/privacy-sdk-xccy';

const offer = await readPlacementMarket({
  sorobanRpcUrl,
  networkPassphrase,
  sourceAccount,
  adapterContractId,
  lockYieldContractId,
  token,
  marketId,
  principal,
  ledgerTime,
});
```

`offer` is absent when the market is not open. `placementMarket` applies the same rule to a read you already have.

## Place one deposit

Derive the next free account for the spend scalar, the market, and the token. Prepare the pool withdrawal first. Pass its artifacts to `placementTransaction`. The relay creates the Interest Deposit account and pays the fee. One placement is one transaction. Pass `trustline` when the open needs a trustline. The relay pays that trustline in the same transaction.

```ts
import {
  nextInterestDeposit,
  placementTransaction,
} from '@arcanetech/privacy-sdk-xccy';

const next = await nextInterestDeposit({
  spendScalar,
  marketId,
  tokenContractId,
  recorded,
});

const placement = await placementTransaction({
  spendScalar,
  marketId,
  tokenContractId,
  chainIndex: next.chainIndex,
  amount,
  sqrtPriceLimit,
  publicSignals,
  ciphertext,
  proof,
  adapterContractId,
  token,
  poolContractId,
  relayAccount,
  networkPassphrase,
  sourceSequence,
  signatureExpirationLedger,
  kytExpirationLedger,
  kytSignature,
  applicationIdHints,
  trustline: { assetCode: 'USDC', issuer },
});
```

`placementAccountSetup` is the account-and-trustline transaction the relay submits before the open. `interestDepositAccount` is the G address for a seed. `deriveInterestDepositSeed` derives that seed.

## Exit

Read the open position, then pass the ledger close time to `runExitClick`. Settle a position whose exit time has passed. Deposit the credited payout with `depositTransaction`, or settle and deposit a group with `settleBatchTransaction` and `depositBatchTransaction`.

```ts
import {
  depositTransaction,
  runExitClick,
  settleTransaction,
} from '@arcanetech/privacy-sdk-xccy';

await runExitClick({
  read,
  ledgerTime,
  settle,
  deposit,
});

const settled = await settleTransaction({
  spendScalar,
  marketId,
  tokenContractId,
  chainIndex,
  adapterContractId,
  relayAccount,
  networkPassphrase,
  sourceSequence,
  signatureExpirationLedger,
});
```

## Restore

Walk every spend scalar and market. Keep a position the Adapter has recorded. Stop a chain at the first index with no record.

```ts
import { restoreInterestDeposits } from '@arcanetech/privacy-sdk-xccy';

const deposits = await restoreInterestDeposits({
  spendScalars,
  markets: [{ marketId, tokenContractId }],
  read,
});
```

`readInterestDeposit` and `readInterestDepositRecorded` read one position. `openedInterestDeposit` and `interestDepositChainRecord` turn that read into the stored row. `interestDepositRow` formats the principal, the locked rate, and the exit time.
