declare module 'circomlibjs' {
  type PoseidonField = {
    e: (value: bigint) => unknown;
    toString: (value: unknown) => string;
  };
  type Poseidon = {
    F: PoseidonField;
    (inputs: unknown[]): unknown;
  };
  export function buildPoseidon(): Promise<Poseidon>;
}
