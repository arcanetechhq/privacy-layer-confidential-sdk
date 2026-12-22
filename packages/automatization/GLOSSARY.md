# Automatization

Scheduling private-pool payments: who is paid, how much, and when, and the notes those payments create.

## Language

**Plan**:
A payment schedule for one asset. It lists the deposits and payouts, and it has one Plan Note Identity. A confirmed Plan also has one Plan ID.
_Avoid_: batch, campaign

**Plan Note Identity**:
The one random a Plan carries. It is part of every note that Plan creates, so another Plan with the same recipients and amounts creates different notes. A note that already exists in the pool is not part of this identity.
_Avoid_: note salt, derivation scope

**Plan ID**:
The stable identifier of a confirmed Plan. It comes from the pinned output commitments of the initial Deposit Signing and stays the same for the life of the Plan. The pool root and the signature bytes are not part of it. Later Deposit Signings do not change it.
_Avoid_: plan number, sequence id, disbursement id

**Confirm**:
The moment a draft Plan becomes a confirmed Plan with a Plan ID. The service derives that Plan ID. A second Confirm of the same Plan ID is the same Plan and yields the same Plan ID. A Plan ID that can be read means Confirm already happened, even if the initial Deposit is still waiting to execute. The same draft still yields that Plan ID if the Confirm response is lost.
_Avoid_: save, submit, create plan

**Deposit Signing**:
The invocation a depositor signs for one Deposit of a Plan. On a draft Plan that invocation is required. On a saved Plan it is absent when no Deposit is due.
_Avoid_: signing job, proof job
