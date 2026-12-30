import { Buffer } from 'buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { scalarHexToFrDecimal } from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { PrivacyPoolService } from '../src/transact/index.js';
import { prepareDepositOperation } from '../src/transact/engine/prepare/deposit.js';
import { evidenceForPreparedDeposit } from '../src/transact/pool/deposit-spend-binding.js';
import { spendEvidenceForWithdraw } from '../src/transact/pool/spend-input-binding.js';
import { encodePrivateAddress } from '../src/transact/private-address/codec.js';
import type { StellarTransactEnvironment } from '../src/transact/environment/types.js';
import type { ProofResult } from '../src/transact/pool/proof-types.js';
import type { StellarPreparedOperation } from '../src/types.js';

const TOKEN = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const WALLET = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const HEX_WIDTH = 64;
const SPEND_SCALAR_HEX = '5'.padStart(HEX_WIDTH, '0');
const NK_COMMIT = '77';
const AMOUNT = 1_000_000_000n;
const OUTPUT_COMMITMENT = '9'.padStart(HEX_WIDTH, '0');
const PUBLIC_HEX = `00000000${'0'.repeat(HEX_WIDTH * 2)}${OUTPUT_COMMITMENT}`;
const OWNER = encodePrivateAddress({
  x: '1'.padStart(HEX_WIDTH, '0'),
  y: '2'.padStart(HEX_WIDTH, '0'),
});

/** The methods read `this`, as the methods of the real SDK do. */
class FakeSdk {
  readonly coinOwners: unknown[] = [];
  private readonly sharedPoint = { x: OUTPUT_COMMITMENT, y: OUTPUT_COMMITMENT };

  getLayout() {
    return { nIns: 2, nOuts: 2 };
  }

  nullifierKeyCommitmentFromSpendScalarDecimal(scalar: string): string {
    expect(scalar).toBe(scalarHexToFrDecimal(SPEND_SCALAR_HEX));
    return NK_COMMIT;
  }

  generateCoinForDepositWithOwnerPubHex(
    _scalarHex: string,
    owner: { nkCommit: string },
    amount: bigint,
  ) {
    this.coinOwners.push(owner.nkCommit);
    return {
      coin: { value: amount.toString(), nullifier: '1', asset_hi: '0', asset_lo: '0' },
      commitment_hex: OUTPUT_COMMITMENT,
      precommitementHex: OUTPUT_COMMITMENT,
    };
  }

  ecdhEphemeralPublicKeyFromScalarHex() {
    return this.sharedPoint;
  }

  ecdhSharedKey() {
    return this.sharedPoint;
  }
}

function environment(): StellarTransactEnvironment {
  const parts = {
    network: { id: 'stellar-testnet', poolContract: TOKEN },
    kyt: { apiBaseUrl: 'http://transfers.test/api', kytPassageRegistryContract: TOKEN },
    resolveTokenContractId: async () => TOKEN,
    resolveWalletPublicKey: async () => WALLET,
    ensureSenderPrivKeyScalarHex: async () => SPEND_SCALAR_HEX,
    contractContext: {
      createPoolClient: () => ({
        get_merkle_root: async () => ({ result: Buffer.alloc(HEX_WIDTH / 2) }),
      }),
    },
  };
  return parts as unknown as StellarTransactEnvironment;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ordinary deposit', () => {
  it('commits the note to the key of its owner', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({
        requiredFee: '0',
        feeAsset: TOKEN,
        feeCollectorPrivateAddress: OWNER,
        feeRate: '0',
      }),
    );
    const sdk = new FakeSdk();
    const service = new PrivacyPoolService(undefined, '101');
    vi.spyOn(service, 'getInitializedSdk').mockResolvedValue(sdk as never);
    const prove = vi
      .spyOn(service, 'prepareDepositTransactProof')
      .mockResolvedValue({ public_hex: PUBLIC_HEX, proof_hex: '00' } as ProofResult);

    const prepared = await prepareDepositOperation(
      {
        kind: 'deposit',
        intent: { from: WALLET, to: OWNER, asset: 'XLM', amount: AMOUNT },
      } as unknown as StellarPreparedOperation,
      environment(),
      service,
    );

    expect(sdk.coinOwners).toEqual([NK_COMMIT]);
    expect(prove).toHaveBeenCalledWith(
      expect.objectContaining({ ownerSpendScalarHex: SPEND_SCALAR_HEX }),
    );
    expect(prepared.outputRecords[0]?.id).toBe(OUTPUT_COMMITMENT);
  });
});

describe('spend-binding evidence with a random key', () => {
  const binding = {
    auditPublicKey: ['3', '5'] as const,
    network: 'stellar-testnet',
    poolAddress: TOKEN,
    zkConfigNonce: 3n,
    stateRootDecimal: '1',
    slots: ['dummy', 'dummy'] as const,
  };

  it('is sealed for a deposit', async () => {
    const evidence = await evidenceForPreparedDeposit({
      sdk: new FakeSdk(),
      ...binding,
    });
    expect(evidence).toHaveProperty('spendBindingEvidenceHex');
  });

  it('is sealed for a transfer and a withdrawal', async () => {
    const evidence = await spendEvidenceForWithdraw({
      sdk: new FakeSdk(),
      ...binding,
      withdraws: [],
    });
    expect(evidence).toHaveProperty('spendBindingEvidenceHex');
  });
});
