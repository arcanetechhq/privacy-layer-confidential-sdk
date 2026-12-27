export class ServiceRequestError extends Error {
  readonly status: number;

  constructor(status: number, body: string) {
    super(body);
    this.name = 'ServiceRequestError';
    this.status = status;
  }
}
