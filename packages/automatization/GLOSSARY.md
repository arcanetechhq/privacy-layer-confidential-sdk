# Automatization

Scheduling private-pool payments: who is paid, how much, and when, and the notes those payments create.

## Language

**Plan**:
A payment schedule for one asset. It lists the deposits and payouts, and it has one Plan Note Identity.
_Avoid_: batch, campaign

**Plan Note Identity**:
The one random a Plan carries. It is part of every note that Plan creates, so another Plan with the same recipients and amounts creates different notes. A note that already exists in the pool is not part of this identity.
_Avoid_: note salt, derivation scope

**Deposit Signing**:
The invocation a depositor signs for one Deposit of a Plan. On a draft Plan that invocation is required. On a saved Plan it is absent when no Deposit is due.
_Avoid_: signing job, proof job
