import { Buffer } from 'buffer';
import { buildPoseidon } from 'circomlibjs';
import {
  encryptNoteAuditSlot,
  secretFromDepositEphemeralScalarDecimal,
  type DepositSlot,
  type EcdhSharedKeyFn,
} from '@arcanetech/stellar-privacy-pool-zk-sdk';
import { describe, expect, it } from 'vitest';
import { frDecimalToPaddedBytes32 } from '../src/transact/encoding/fr-decimal-to-bytes.js';
import { spendEvidenceForWithdraw } from '../src/transact/pool/spend-input-binding.js';

const DOM_COMMITMENT_V6 = 1_346_582_070n;
const CHUNK_LIMBS = 13;
const UTF8_CHUNK_BYTES = 31;
const EVIDENCE_SLOT = 64;
const PATH_DEPTH = 31;
const NETWORK = 'stellar-testnet';
const POOL = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4';
const AUDIT_KEY = ['3', '5'] as const;
const EVIDENCE_SCALAR = '4';
const EVIDENCE_PUBLIC_KEY = ['01', '02'] as const;
const NOTE_SECRET = '8675309';
const SPEND_SCALAR = '424242424242424242';
const NULLIFIER_KEY = '111111111111111111';
const CREATOR_NULLIFIER = 5n;
const NK_COMMIT = 17n;
const LINK_VALUE = 10n;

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

async function independentEvidence(input: {
  outputs: Array<{ index: number; link0: bigint; nkCommit: bigint }>;
  inputs: Array<{
    index: number;
    link0: bigint;
    nkCommit: bigint;
    nullifier: bigint;
    siblings: readonly bigint[];
  }>;
  root: bigint;
  outputCount: number;
  nonce: bigint;
}): Promise<string> {
  const limbs = [
    1n,
    input.nonce,
    BigInt(input.outputCount),
    input.root,
    ...packUtf8(NETWORK),
    ...packUtf8(POOL),
    BigInt(input.outputs.length),
    ...input.outputs.flatMap((note) => [BigInt(note.index), note.link0, note.nkCommit]),
    BigInt(input.inputs.length),
    ...input.inputs.flatMap((note) => [
      BigInt(note.index),
      note.link0,
      note.nkCommit,
      note.nullifier,
      BigInt(PATH_DEPTH),
      ...note.siblings,
    ]),
  ];
  expect(limbs).not.toContain(BigInt(NOTE_SECRET));
  expect(limbs).not.toContain(BigInt(SPEND_SCALAR));
  expect(limbs).not.toContain(BigInt(NULLIFIER_KEY));
  return sealLimbs(limbs);
}

async function sealLimbs(limbs: bigint[]): Promise<string> {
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

function siblings(first: bigint): bigint[] {
  return [first, ...Array.from({ length: PATH_DEPTH - 1 }, () => 0n)];
}

function bindingSdk() {
  return {
    getLayout: () => ({ nOuts: 2 }),
    nullifierKeyCommitmentFromSpendScalarDecimal: (scalar: string) => {
      expect(scalar).toBe(SPEND_SCALAR);
      return NK_COMMIT.toString();
    },
    ecdhEphemeralPublicKeyFromScalarHex: () => ({
      x: EVIDENCE_PUBLIC_KEY[0],
      y: EVIDENCE_PUBLIC_KEY[1],
    }),
    ecdhSharedKey: ecdhShared,
  };
}

function outputSlot(): Exclude<DepositSlot, 'dummy'> {
  return {
    value: '10',
    nullifier: '5',
    ephemeralKeyScalar: '8',
    asset: ['7', '8'],
    applicationId: '101',
    recipientPublicKeys: ['1', '2'],
    nkCommit: '19',
  };
}

const fixedEphemeral = {
  scalarDecimal: EVIDENCE_SCALAR,
  publicKeyHex: EVIDENCE_PUBLIC_KEY,
  ecdhShared,
};

describe('transfer and withdrawal spend evidence', () => {
  it('seals link0, the creator nullifier, and the path for a 2x2 withdrawal', async () => {
    const link0 = await poseidon3(
      DOM_COMMITMENT_V6 * 2n,
      LINK_VALUE,
      await precommitment(BigInt(NOTE_SECRET)),
    );
    const path = siblings(2n);
    const sealed = await spendEvidenceForWithdraw({
      sdk: bindingSdk(),
      auditPublicKey: AUDIT_KEY,
      network: NETWORK,
      poolAddress: POOL,
      zkConfigNonce: 3n,
      outputCount: 2,
      stateRootDecimal: '1',
      slots: ['dummy', 'dummy'],
      withdraws: [
        {
          value: LINK_VALUE.toString(),
          secret: NOTE_SECRET,
          nullifier: CREATOR_NULLIFIER.toString(),
          privKeyScalar: SPEND_SCALAR,
          ownerPub: ['1', '2'],
          escrowNonce: '0',
          stateSiblings: path.map((limb) => limb.toString()),
        },
      ],
      fixedEphemeral,
    });
    expect(sealed).toEqual({
      spendBindingEvidenceHex: await independentEvidence({
        outputs: [],
        inputs: [
          {
            index: 0,
            link0,
            nkCommit: NK_COMMIT,
            nullifier: CREATOR_NULLIFIER,
            siblings: path,
          },
        ],
        root: 1n,
        outputCount: 2,
        nonce: 3n,
      }),
    });
    expect(Object.keys(sealed)).toEqual(['spendBindingEvidenceHex']);
  }, 20_000);

  it('keeps a later 6x6 input and a real output in their original slots', async () => {
    const link0 = await poseidon3(
      DOM_COMMITMENT_V6 * 2n,
      LINK_VALUE,
      await precommitment(BigInt(NOTE_SECRET)),
    );
    const path = siblings(9n);
    const sealed = await spendEvidenceForWithdraw({
      sdk: bindingSdk(),
      auditPublicKey: AUDIT_KEY,
      network: NETWORK,
      poolAddress: POOL,
      zkConfigNonce: 7n,
      outputCount: 6,
      stateRootDecimal: '1',
      slots: ['dummy', 'dummy', 'dummy', 'dummy', outputSlot(), 'dummy'],
      withdraws: [
        'dummy',
        'dummy',
        'dummy',
        'dummy',
        {
          value: LINK_VALUE.toString(),
          secret: NOTE_SECRET,
          nullifier: CREATOR_NULLIFIER.toString(),
          privKeyScalar: SPEND_SCALAR,
          ownerPub: ['1', '2'],
          escrowNonce: '0',
          stateSiblings: path.map((limb) => limb.toString()),
        },
      ],
      fixedEphemeral,
    });
    const outputSecret = BigInt(await secretFromDepositEphemeralScalarDecimal('8'));
    const outputLink0 = await poseidon3(
      DOM_COMMITMENT_V6 * 2n,
      LINK_VALUE,
      await precommitment(outputSecret),
    );
    expect(sealed.spendBindingEvidenceHex).toBe(
      await independentEvidence({
        outputs: [{ index: 4, link0: outputLink0, nkCommit: 19n }],
        inputs: [
          {
            index: 4,
            link0,
            nkCommit: NK_COMMIT,
            nullifier: CREATOR_NULLIFIER,
            siblings: path,
          },
        ],
        root: 1n,
        outputCount: 6,
        nonce: 7n,
      }),
    );
  }, 20_000);

  it('omits evidence when pool context is missing and does not accept a nullifier key', async () => {
    await expect(
      spendEvidenceForWithdraw({
        sdk: bindingSdk(),
        network: NETWORK,
        poolAddress: ' ',
        zkConfigNonce: 3n,
        outputCount: 2,
        stateRootDecimal: '1',
        slots: ['dummy'],
        withdraws: [],
        fixedEphemeral,
      }),
    ).resolves.toEqual({});
  });
});
