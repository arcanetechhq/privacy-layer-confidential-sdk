# @arcanetech/privacy-sdk-automatization-plan

Read whether a Plan is funded, which Step is underfunded, and whether a Step is executed or blocked.

## Install

```bash
npm install @arcanetech/privacy-sdk-automatization-plan
```

## Check a Plan

Build one Deposit and one Payout. Read each pinned note's plaintext, commitment, and nullifier hash. Read Free tokens and the interval from each Step. Read the account and public amount from the Payout. Set `transactionId` only after that Step is submitted.

```ts
import type { Plan } from '@arcanetech/privacy-sdk-automatization-plan';

const remainder = {
  plaintext: { amount: 8n, accumulator: 'pin-transfer' },
  commitment: 'commitment-remainder',
  nullifierHash: 'nullifier-remainder',
};

const afterTransfer = {
  plaintext: { amount: 7n, accumulator: 'pin-withdrawal' },
  commitment: 'commitment-after-transfer',
  nullifierHash: 'nullifier-after-transfer',
};

const plan: Plan = {
  noteRandom: 'draft-random',
  rows: [
    {
      kind: 'deposit',
      amount: 10n,
      step: {
        freeTokens: 2n,
        interval: 0n,
        pinnedInputs: [],
        pinnedOutputs: [remainder],
        transactionId: 'tx-deposit',
      },
    },
    {
      kind: 'payout',
      account: 'bob-account',
      amount: 6n,
      transfer: {
        freeTokens: 1n,
        interval: 0n,
        pinnedInputs: [remainder],
        pinnedOutputs: [afterTransfer],
      },
      withdrawal: {
        freeTokens: 1n,
        interval: 0n,
        pinnedInputs: [afterTransfer],
        pinnedOutputs: [],
      },
    },
  ],
};
```

Call `isFundedPlan` and `underfundedSteps` on that Plan. Call `isExecutedStep` and `isBlockedStep` with a report of which pinned nullifiers are consumed and which pinned commitments are in the pool tree.

```ts
import {
  isBlockedStep,
  isExecutedStep,
  isFundedPlan,
  underfundedSteps,
  type PinnedNotePresence,
} from '@arcanetech/privacy-sdk-automatization-plan';

const payout = plan.rows[1];
if (payout?.kind !== 'payout') {
  throw new Error('expected a Payout');
}

const presence: PinnedNotePresence = {
  consumedNullifierHashes: ['nullifier-remainder'],
  outputCommitmentsInPoolTree: ['commitment-after-transfer'],
};

const funded = isFundedPlan(plan);
const shortfalls = underfundedSteps(plan);
const executed = isExecutedStep(payout.transfer, presence);
const blocked = isBlockedStep(payout.transfer, presence);
```

`funded` is true because the Deposit of 10 equals the Payout of 6 plus Free tokens 2, 1, and 1. `shortfalls` is empty: the transfer spends the Remainder the Deposit left, and the withdrawal spends the note that transfer left. `executed` is true because that transfer's pinned input nullifier is consumed and its pinned output commitment is in the pool tree. `blocked` is false.

## Compute the Plan ID

Call `planId` on the same draft you confirm. The Plan ID stays the same for the life of that Plan. Recompute it when you need to read the Plan after Confirm.

```ts
import { planId } from '@arcanetech/privacy-sdk-automatization-plan';

const id = await planId(plan);
```

`planId` uses the pinned output commitments of the Initial Deposit, in Plan order. The pool root and the signature bytes are not inputs. Later Deposit Signings do not change the Plan ID. A Plan whose Initial Deposit has no pinned output commitments is refused.

## What the document stores

Each pinned note stores its plaintext, commitment, and nullifier hash. The plaintext stores the amount and the accumulator. It does not store an owner scalar. A Plan stores `noteRandom`. The service mixes that value into every note the Plan creates, so another Plan with the same recipients and amounts gets different commitments. A Plan without `noteRandom` is refused when it is read.

Each Step stores its Free tokens and its interval. Each Payout stores its account and its public amount. A Step stores `transactionId` after it is submitted. Omit `transactionId` until then.

Fee notes and Unspent notes are not stored on the Plan. They are not part of the executed check. This package does not query a chain.

## Related docs

- [Root README](../../../README.md)
- [Packages](../../../docs/overview/packages.mdx)
- [Offchain automatization](../../../docs/automatization/overview.mdx)
