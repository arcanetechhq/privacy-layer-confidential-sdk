import { beforeEach, describe, expect, it, vi } from 'vitest';
import { submitSorobanConfidentialTransfer } from '../src/transact/submit/soroban-confidential-transfer.js';
import type { StellarTransactEnvironment } from '../src/transact/environment/types.js';

const POOL = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const OWNER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const EVIDENCE = 'ab'.repeat(16);

function unusedPoolClient(): Record<string, never> {
  return {};
}

function unusedPoolClientFactory(): typeof unusedPoolClient {
  return unusedPoolClient;
}

vi.mock('../src/contracts/contract-context.js', () => ({
  readPoolClientFactory: unusedPoolClientFactory,
}));

vi.mock('../src/transact/submit/pool-transact.js', () => ({
  submitPoolTransact: vi.fn(async () => 'tx-claim'),
}));

function environment(): StellarTransactEnvironment {
  return {
    network: {
      id: 'stellar-testnet-default',
      rpcUrl: 'http://rpc.test',
      networkPassphrase: 'Test SDF Network ; September 2015',
      poolContract: POOL,
      registryContract: 'C',
      applicationId: '101',
    },
    kyt: { apiBaseUrl: 'http://kyt.test', kytPassageRegistryContract: 'C' },
    zkConfigNonce: 7n,
  };
}

describe('direct confidential transfer spend evidence', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it('posts escrow-claim spend evidence on the direct inspect', async () => {
    const bodies: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        bodies.push(String(init?.body ?? ''));
        if (bodies.length === 1) {
          return { ok: true, json: async () => ({ result: { sequence: 9 } }) };
        }
        return {
          ok: true,
          json: async () => ({
            status: 'approved',
            passageId: 'passage',
            signature: '00',
            expiresAtLedger: 10,
          }),
        };
      }),
    );

    await submitSorobanConfidentialTransfer({
      contractId: POOL,
      walletPublicKey: OWNER,
      proofHex: 'aa',
      publicHex: '00'.repeat(58 * 32),
      zkConfigNonce: 7n,
      spendBindingEvidence: EVIDENCE,
      networkPassphrase: 'Test SDF Network ; September 2015',
      sorobanRpcUrl: 'http://rpc.test',
      transactEnvironment: environment(),
    });

    const inspect = bodies[1] ?? '';
    expect(inspect).toContain(`"spendBindingEvidence":"${EVIDENCE}"`);
  });
});
