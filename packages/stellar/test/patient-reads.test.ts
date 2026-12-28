import { describe, expect, it } from 'vitest';
import { createPatientReads, isNodeBehind } from '../src/rpc/patient-reads.js';

const BUSY = { code: -32_004, message: 'preflight queue full; retry later' };

describe('reads from a public node', () => {
  it('asks again when the node is busy', async () => {
    let asked = 0;
    const read = createPatientReads([0, 0]);
    const answer = await read(async () => {
      asked += 1;
      if (asked < 3) {
        throw BUSY;
      }
      return 'answer';
    });
    expect([answer, asked]).toEqual(['answer', 3]);
  });

  it('gives up in the end and lets the next read through', async () => {
    const read = createPatientReads([0]);
    const failed = Array.from({ length: 6 }, () => read(() => Promise.reject(BUSY)));
    const results = await Promise.allSettled(failed);
    expect(results.map(({ status }) => status)).toEqual(failed.map(() => 'rejected'));
    expect(await read(async () => 'answer')).toBe('answer');
  });

  it('does not repeat a refusal', async () => {
    let asked = 0;
    const refused = createPatientReads([0, 0])(async () => {
      asked += 1;
      throw new Error('HostError: Error(Contract, #5)');
    });
    await expect(refused).rejects.toThrow('HostError');
    expect(asked).toBe(1);
  });

  it('asks again about a known account only when told so', async () => {
    const missing = new Error('Account not found: GABC');
    const answers = async (read: ReturnType<typeof createPatientReads>) => {
      let asked = 0;
      return read(async () => {
        asked += 1;
        if (asked === 1) {
          throw missing;
        }
        return 'answer';
      });
    };
    await expect(answers(createPatientReads([0]))).rejects.toBe(missing);
    expect(await answers(createPatientReads([0], isNodeBehind))).toBe('answer');
  });

  it('never asks more than four things at once', async () => {
    let open = 0;
    let most = 0;
    const read = createPatientReads();
    const answers = Array.from({ length: 30 }, (_, place) =>
      read(async () => {
        open += 1;
        most = Math.max(most, open);
        await new Promise((resolve) => setTimeout(resolve, 1));
        open -= 1;
        return place;
      }),
    );
    expect(await Promise.all(answers)).toEqual(answers.map((_, place) => place));
    expect(most).toBe(4);
  });

  it.each([
    [{ isAxiosError: true, response: { status: 503 } }, true],
    [{ isAxiosError: true, response: { status: 429 } }, true],
    [{ isAxiosError: true }, true],
    [{ isAxiosError: true, response: { status: 400 } }, false],
    [{ code: -32_602, message: 'invalid parameters' }, false],
    ['text', false],
  ])('tells a busy node from a refusal: %j', async (error, busy) => {
    let asked = 0;
    const read = createPatientReads([0])(() => {
      asked += 1;
      return Promise.reject(error);
    });
    await expect(read).rejects.toBe(error);
    expect(asked).toBe(busy ? 2 : 1);
  });
});
