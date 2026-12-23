---
"@arcanetech/privacy-sdk-automatization-client": minor
---

Confirm recomputes the Plan ID and recovers a lost Confirm response by reading that Plan. Read reports a missing Plan as `PlanNotFoundError`. Unrecovered Confirm HTTP 400 reports `ConfirmValidationError` with the service reason.
