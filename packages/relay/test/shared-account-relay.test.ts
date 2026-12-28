import { describe, expect, it, vi } from 'vitest';
import { createSharedAccountRelay } from '../src/shared-account-relay.js';

type Answer = { status?: number; lost?: boolean; body: unknown };

function relayWith(answers: Answer[], maxAttempts = 5) {
  const calls: { url: string; body: unknown }[] = [];
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(url),
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    const { status = 200, lost, body } = answers.shift()!;
    if (lost) {
      throw new TypeError('fetch failed');
    }
    return Response.json(body, { status });
  });
  const relay = createSharedAccountRelay({
    origin: 'https://relay.test/',
    fetch: fetchMock,
    pollIntervalMs: 0,
    maxAttempts,
  });
  return { relay, calls };
}

const submission = {
  poolContract: 'CPOOL',
  zkConfigNonce: 11n,
  proofHex: 'aa',
  publicSignalsHex: 'bb',
  ciphertextHex: 'cc',
  outputNoteEphemeralScalars: ['1', '2', '3', '4'],
  applicationIdHints: ['0', '0', '0', '0', '5', '0', '0', '0'],
};
const accepted = { status: 202, body: { relayRequestId: 'r1', status: 'accepted' } };

describe('shared account relay', () => {
  it('submits an operation and waits for the network', async () => {
    const { relay, calls } = relayWith([
      accepted,
      { body: { relayRequestId: 'r1', status: 'submitted' } },
      { body: { relayRequestId: 'r1', status: 'succeeded', transactionHash: 'tx' } },
    ]);
    await expect(relay.submit(submission)).resolves.toEqual({ txHash: 'tx' });
    expect(calls[0]!.body).toEqual({
      version: 1,
      poolSelector: 'CPOOL',
      zkConfigNonce: '11',
      proofBytes: 'aa',
      publicSignals: 'bb',
      ciphertextBytes: 'cc',
      outputNoteEphemeralScalars: submission.outputNoteEphemeralScalars,
      applicationIdHints: submission.applicationIdHints,
    });
  });

  it('throws the public reason of a refusal', async () => {
    const { relay } = relayWith([
      accepted,
      {
        body: {
          relayRequestId: 'r1',
          status: 'rejected',
          publicReason: 'policy_rejected',
        },
      },
    ]);
    await expect(relay.submit(submission)).rejects.toMatchObject({
      reason: 'policy_rejected',
    });
  });

  it('gives up when the network does not answer', async () => {
    const waiting = { body: { relayRequestId: 'r1', status: 'queued' } };
    const { relay } = relayWith([accepted, waiting, waiting], 2);
    await expect(relay.submit(submission)).rejects.toMatchObject({
      reason: 'settlement_timed_out',
    });
  });

  it('looks again when an answer about the state was lost', async () => {
    const { relay } = relayWith([
      accepted,
      { status: 502, body: {} },
      { lost: true, body: {} },
      { body: { relayRequestId: 'r1', status: 'succeeded', transactionHash: 'tx' } },
    ]);
    await expect(relay.submit(submission)).resolves.toEqual({ txHash: 'tx' });
  });

  it('does not repeat the submission itself', async () => {
    const { relay, calls } = relayWith([{ lost: true, body: {} }]);
    await expect(relay.submit(submission)).rejects.toThrow('fetch failed');
    expect(calls).toHaveLength(1);
  });

  it('registers an address and waits until the registry has it', async () => {
    const { relay, calls } = relayWith([
      { status: 202, body: { address: 'GABC', status: 'accepted' } },
      { body: { address: 'GABC', status: 'accepted' } },
      { body: { address: 'GABC', status: 'registered' } },
    ]);
    await relay.registerAddress('AAAA');
    expect(calls.map(({ body }) => body)).toEqual(
      Array.from({ length: 3 }, () => ({ authorization: 'AAAA' })),
    );
    expect(calls.at(-1)!.url).toBe('https://relay.test/shared-account-addresses/state');
  });

  it('reports an address that was refused', async () => {
    const limited = relayWith([{ status: 429, body: { reason: 'too_many_requests' } }]);
    await expect(limited.relay.registerAddress('AAAA')).rejects.toMatchObject({
      reason: 'too_many_requests',
      httpStatus: 429,
    });
    const failed = relayWith([
      { status: 202, body: { address: 'GABC', status: 'accepted' } },
      { body: { address: 'GABC', status: 'failed' } },
    ]);
    await expect(failed.relay.registerAddress('AAAA')).rejects.toMatchObject({
      reason: 'address_not_registered',
    });
  });
});
