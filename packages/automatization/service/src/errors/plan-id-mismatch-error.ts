export class PlanIdMismatchError extends Error {
  constructor() {
    super('Plan ID does not match the initial Deposit');
    this.name = 'PlanIdMismatchError';
  }
}
