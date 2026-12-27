export class PoolRootChangedError extends Error {
  constructor() {
    super('Pool root changed before the proof');
    this.name = 'PoolRootChangedError';
  }
}
