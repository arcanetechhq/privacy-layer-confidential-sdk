import { Buffer } from 'buffer';
import { buildPoseidon } from 'circomlibjs';
import {
  encryptNoteAuditSlot,
  secretFromDepositEphemeralScalarDecimal,
  sharedAccount,
  type DepositSlot,
  type EcdhSharedKeyFn,
} from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { describe, expect, it, vi } from 'vitest';
import { frDecimalToPaddedBytes32 } from '../src/transact/encoding/fr-decimal-to-bytes.js';
import {
  evidenceForPreparedDeposit,
  outputEvidenceNotes,
} from '../src/transact/pool/deposit-spend-binding.js';
import { requestKytPassageForPoolInteraction } from '../src/transact/kyt/passage/inspect.js';
import type { StellarTransactEnvironment } from '../src/transact/environment/types.js';

const DOM_COMMITMENT_V6 = 1_346_582_070n;
const CHUNK_LIMBS = 13;
const UTF8_CHUNK_BYTES = 31;
const EVIDENCE_SLOT = 64;
const NETWORK = 'stellar-testnet';
const POOL = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4';
const AUDIT_KEY = ['3', '5'] as const;
const EVIDENCE_SCALAR = '4';
const EVIDENCE_PUBLIC_KEY = ['01', '02'] as const;
const NOTE_SCALAR = '8';
const SPEND_MARKER = 'spend-scalar-must-stay-off-the-wire';

const ecdhShared: EcdhSharedKeyFn = () => ({
  x: '0'.repeat(63) + '1',
  y: '0'.repeat(63) + '2',
});

function packUtf8(text: string): bigint[] {
  const bytes = Buffer.from(text, 'utf8');
  const limbs = [BigInt(bytes.length)];
  for (let offset = 0; offset < bytes.length; offset += UTF8_CHUNK_BYTES) {
    limbs.push(
      BigInt(`0x${bytes.subarray(offset, offset + UTF8_CHUNK_BYTES).toString('hex')}`),
    );
  }
  return limbs;
}

let poseidonPromise: ReturnType<typeof buildPoseidon> | undefined;

function poseidonHasher(): ReturnType<typeof buildPoseidon> {
  poseidonPromise ??= buildPoseidon();
  return poseidonPromise;
}

async function poseidon3(left: bigint, middle: bigint, right: bigint): Promise<bigint> {
  const poseidon = await poseidonHasher();
  return BigInt(
    poseidon.F.toString(
      poseidon([poseidon.F.e(left), poseidon.F.e(middle), poseidon.F.e(right)]),
    ),
  );
}

/** The precommitment of a note of the owner key `[1, 2]`, as the circuit computes it. */
async function precommitment(secret: bigint): Promise<bigint> {
  const poseidon = await poseidonHasher();
  const owner = BigInt(
    poseidon.F.toString(poseidon([poseidon.F.e(1n), poseidon.F.e(2n)])),
  );
  return poseidon3(secret, 0n, owner);
}

async function independentEvidence(
  notes: Array<{ index: number; link0: bigint; nkCommit: bigint }>,
  root: bigint,
  outputCount: number,
): Promise<string> {
  const limbs = [
    1n,
    3n,
    BigInt(outputCount),
    root,
    ...packUtf8(NETWORK),
    ...packUtf8(POOL),
    BigInt(notes.length),
    ...notes.flatMap((note) => [BigInt(note.index), note.link0, note.nkCommit]),
  ];
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < limbs.length; offset += CHUNK_LIMBS) {
    const plaintext = limbs
      .slice(offset, offset + CHUNK_LIMBS)
      .map((limb) => limb.toString());
    const encrypted = await encryptNoteAuditSlot({
      auditPublicKey: AUDIT_KEY,
      auditEphemeralScalar: EVIDENCE_SCALAR,
      plaintext,
      slotIndex: EVIDENCE_SLOT + chunks.length,
      expectedLength: plaintext.length,
      ecdhShared,
    });
    const limbCount = Buffer.alloc(2);
    limbCount.writeUInt16BE(encrypted.ciphertext.length);
    chunks.push(
      Buffer.concat([
        frDecimalToPaddedBytes32(encrypted.tag),
        limbCount,
        ...encrypted.ciphertext.map((limb) => frDecimalToPaddedBytes32(limb)),
      ]),
    );
  }
  const chunkCount = Buffer.alloc(2);
  chunkCount.writeUInt16BE(chunks.length);
  return Buffer.concat([
    Buffer.from([1]),
    frDecimalToPaddedBytes32(BigInt(`0x${EVIDENCE_PUBLIC_KEY[0]}`).toString()),
    frDecimalToPaddedBytes32(BigInt(`0x${EVIDENCE_PUBLIC_KEY[1]}`).toString()),
    chunkCount,
    ...chunks,
  ]).toString('hex');
}

function note(value: string, nkCommit: string): Exclude<DepositSlot, 'dummy'> {
  return {
    value,
    nullifier: '5',
    ephemeralKeyScalar: NOTE_SCALAR,
    asset: ['7', '8'],
    applicationId: '101',
    recipientPublicKeys: ['1', '2'],
    nkCommit,
  };
}

function bindingSdk(outputCount: number) {
  return {
    getLayout: () => ({ nOuts: outputCount }),
    ecdhEphemeralPublicKeyFromScalarHex: () => ({
      x: EVIDENCE_PUBLIC_KEY[0],
      y: EVIDENCE_PUBLIC_KEY[1],
    }),
    ecdhSharedKey: ecdhShared,
  };
}

async function seal(slots: DepositSlot[], outputCount: number, root = '1') {
  const evidence = await evidenceForPreparedDeposit({
    sdk: bindingSdk(outputCount),
    auditPublicKey: AUDIT_KEY,
    network: NETWORK,
    poolAddress: POOL,
    zkConfigNonce: 3n,
    outputCount,
    stateRootDecimal: root,
    slots,
    fixedEphemeral: {
      scalarDecimal: EVIDENCE_SCALAR,
      publicKeyHex: EVIDENCE_PUBLIC_KEY,
      ecdhShared,
    },
  });
  return evidence.spendBindingEvidenceHex;
}

describe('deposit spend-binding evidence', () => {
  it('rebuilds the leaf the pool stores, for an ordinary note and for an escrow', async () => {
    await sharedAccount.loadSharedAccounts();
    const ephemeral = 8n;
    const secret = BigInt(await secretFromDepositEphemeralScalarDecimal('8'));
    for (const escrow of [undefined, { nonce: 42n, to: [5n, 6n] as const }]) {
      const owner = escrow
        ? sharedAccount.escrowOwner(escrow)
        : { pub: sharedAccount.publicKey(9n), nkCommit: 17n };
      const stored = sharedAccount.noteLeaf({
        value: 10n,
        secret,
        nullifier: 5n,
        ...owner,
        asset: [7n, 8n],
        app: 101n,
        ...(escrow ? { escrow } : {}),
      });
      const [evidence] = await outputEvidenceNotes([
        {
          ...note('10', owner.nkCommit.toString()),
          ephemeralKeyScalar: ephemeral.toString(),
          recipientPublicKeys: [owner.pub[0].toString(), owner.pub[1].toString()],
          ...(escrow ? { escrowNonce: escrow.nonce.toString() } : {}),
        },
      ]);
      const link1 = await poseidon3(evidence!.link0, 5n, owner.pub[0]);
      const link2 = await poseidon3(link1, owner.pub[1], evidence!.nkCommit);
      const link3 = await poseidon3(link2, 7n, 8n);
      expect(await poseidon3(link3, 101n, 0n)).toBe(stored);
    }
  }, 20_000);

  it('seals the fee note and omits padding', async () => {
    const secret = BigInt(await secretFromDepositEphemeralScalarDecimal(NOTE_SCALAR));
    const recipientLink0 = await poseidon3(
      DOM_COMMITMENT_V6 * 2n,
      10n,
      await precommitment(secret),
    );
    const feeLink0 = await poseidon3(
      DOM_COMMITMENT_V6 * 2n,
      2n,
      await precommitment(secret),
    );
    const expected = await independentEvidence(
      [
        { index: 0, link0: recipientLink0, nkCommit: 17n },
        { index: 1, link0: feeLink0, nkCommit: 19n },
      ],
      1n,
      2,
    );
    const sealed = await seal([note('10', '17'), note('2', '19')], 2);
    expect(sealed).toBe(expected);
    const padded = await seal([note('10', '17'), 'dummy'], 2);
    const paddingExpected = await independentEvidence(
      [{ index: 0, link0: recipientLink0, nkCommit: 17n }],
      1n,
      2,
    );
    expect(padded).toBe(paddingExpected);
    expect(sealed).not.toContain(SPEND_MARKER);
  }, 20_000);

  it('seals a later output slot and changes when the root changes', async () => {
    const secret = BigInt(await secretFromDepositEphemeralScalarDecimal(NOTE_SCALAR));
    const link0 = await poseidon3(
      DOM_COMMITMENT_V6 * 2n,
      25n,
      await precommitment(secret),
    );
    const slots: DepositSlot[] = [
      'dummy',
      'dummy',
      'dummy',
      'dummy',
      note('25', '23'),
      'dummy',
    ];
    const sealed = await seal(slots, 6);
    expect(sealed).toBe(
      await independentEvidence([{ index: 4, link0, nkCommit: 23n }], 1n, 6),
    );
    expect(await seal(slots, 6, '2')).not.toBe(sealed);
  }, 20_000);

  it('omits evidence when the audit key or pool context is missing', async () => {
    await expect(
      evidenceForPreparedDeposit({
        sdk: bindingSdk(2),
        network: '',
        poolAddress: POOL,
        zkConfigNonce: 3n,
        outputCount: 2,
        stateRootDecimal: '1',
        slots: [note('10', '17')],
      }),
    ).resolves.toEqual({});
  });

  it('posts the evidence on inspect and keeps it out of the passage body secrets', async () => {
    const evidence = 'ab'.repeat(8);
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
    await requestKytPassageForPoolInteraction({
      owner: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
      poolContract: POOL,
      proofHex: 'aa',
      publicHex: '00'.repeat(30 * 32),
      spendBindingEvidence: evidence,
      networkPassphrase: 'Test SDF Network ; September 2015',
      sorobanRpcUrl: 'http://rpc.test',
      transactEnvironment: {
        network: {
          id: NETWORK,
          rpcUrl: 'http://rpc.test',
          networkPassphrase: 'Test SDF Network ; September 2015',
          poolContract: POOL,
          registryContract: 'C',
          applicationId: '101',
        },
        kyt: { apiBaseUrl: 'http://kyt.test', kytPassageRegistryContract: 'C' },
      } as StellarTransactEnvironment,
    });
    const inspect = bodies[1] ?? '';
    expect(inspect).toContain(`"spendBindingEvidence":"${evidence}"`);
    expect(inspect).not.toContain(SPEND_MARKER);
    expect(inspect).not.toContain('nullifierKey');
    vi.unstubAllGlobals();
  });
});
