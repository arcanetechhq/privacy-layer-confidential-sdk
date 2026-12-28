/** What a public node answers when it already computes too much for others. */
const QUEUE_FULL = -32_004;
const TEMPORARY_HTTP = new Set([429, 502, 503, 504]);
const READS_AT_ONCE = 4;
const PAUSES_MS = [1000, 2000, 4000, 8000];

type NodeError = {
  code?: unknown;
  isAxiosError?: boolean;
  response?: { status?: number };
};

/** The node could not answer now. A refusal of the contract is an answer. */
function isNodeBusy(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const { code, isAxiosError, response } = error as NodeError;
  if (response?.status !== undefined) {
    return TEMPORARY_HTTP.has(response.status);
  }
  return code === QUEUE_FULL || isAxiosError === true;
}

export type PatientReads = <T>(read: () => Promise<T>) => Promise<T>;

/** Reads a few things at once and asks again when the node is busy. Never use it for sending. */
export function createPatientReads(
  pausesMs: readonly number[] = PAUSES_MS,
): PatientReads {
  let running = 0;
  const waiting: (() => void)[] = [];
  const enter = async (): Promise<void> => {
    if (running < READS_AT_ONCE) {
      running += 1;
      return;
    }
    await new Promise<void>((resolve) => waiting.push(resolve));
  };
  const leave = (): void => {
    const next = waiting.shift();
    if (next) {
      next();
    } else {
      running -= 1;
    }
  };
  return async (read) => {
    await enter();
    try {
      for (const pause of pausesMs) {
        try {
          return await read();
        } catch (error) {
          if (!isNodeBusy(error)) {
            throw error;
          }
          await new Promise((resolve) => setTimeout(resolve, pause));
        }
      }
      return await read();
    } finally {
      leave();
    }
  };
}
