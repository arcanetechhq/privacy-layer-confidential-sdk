# Plan ID comes from the initial Deposit

Confirm used to assign a sequential Plan ID and return it only in the Confirm response. If that response never reached the client, the client could not recompute the Plan ID or look the Plan up. A retry created a second Plan and could submit the Initial Deposit again.

The Plan ID is now derived from the pinned output commitments of the Initial Deposit, in Plan order. Those commitment strings are joined by newline, with no trailing newline, and encoded as UTF-8. The Plan ID is the lowercase hex SHA-256 of that input. The Plan package owns that function. Confirm stores the Plan under that id and returns it. A second Confirm of the same Plan ID returns the same Plan and does not submit the Initial Deposit again.

The Plan ID stays the same for the life of the Plan because those commitments are pinned when the Plan is drafted. Later Steps write `transactionId` onto the Plan. Later Deposit Signings add signatures. The pool root and the signature bytes change. Plan Note Identity is not an input. None of those later changes rewrite the Initial Deposit commitments. A cancelled Plan keeps its Plan ID. A Plan whose Initial Deposit has no pinned output commitments is refused, so two empty Plans cannot share one Plan ID.

## Considered Options

- Sequential counter. Rejected: the client cannot recompute the id after a lost Confirm response, and a retry creates a second Plan.
- Client-supplied id. Rejected: Confirm would need a new field, and two clients could pick the same id for different Plans.
- Lookup by signature. Rejected: a Deposit signature covers the current pool root and can be replaced. A cancelled Plan keeps no Deposit signatures. Finding a Plan would need a search API.
- Hash the whole Plan. Rejected: the stored Plan changes when a Step is submitted. The Plan ID would change after Confirm.
