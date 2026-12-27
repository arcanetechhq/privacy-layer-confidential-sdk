declare module 'circomlibjs' {
  export function buildBabyjub(): Promise<{
    F: { e: (value: bigint) => unknown; toString: (value: unknown) => string };
    inCurve: (point: unknown[]) => boolean;
    mulPointEscalar: (point: unknown[], by: bigint) => [unknown, unknown];
  }>;
}
