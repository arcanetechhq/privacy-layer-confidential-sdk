export class ConfirmValidationError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'ConfirmValidationError';
  }
}
