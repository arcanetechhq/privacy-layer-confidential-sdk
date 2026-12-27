import { expect, it } from 'vitest';
import type { PinnedNote } from '@arcanetech/privacy-sdk-automatization-plan';
import type { BoundStellarNotes, NoteOpening } from '../../src/stellar/index.js';
import { pinnedOutputDeposits } from '../../src/stellar/step-transactions/prepare/slots.js';
import type { SlotContext } from '../../src/stellar/step-transactions/prepare/slots.js';

const recipientNote: PinnedNote = {
  plaintext: { amount: 30n, accumulator: '' },
  commitment: 'commitment-30',
  nullifierHash: '0',
};

function opening(ownerPub: [string, string], commitment: string): NoteOpening {
  return {
    commitment,
    nullifierHash: '0',
    nullifier: '7',
    secret: '8',
    ephemeralScalar: '9',
    ownerScalar: '0',
    ownerPub,
    ownerPubHex: { x: 'aa', y: 'bb' },
    accumulator: '0',
    nkCommit: '6',
    spentNullifierHash: () => '0',
  };
}

it('addresses a private delivery note to the recipient and not the service', () => {
  const openedFor: string[] = [];
  const notes = {
    asset: ['1', '2'],
    applicationId: '101',
    serviceScalar: '4',
    servicePublicKey: ['5', '6'],
  };
  const planNotes = {
    openPinned() {
      return opening(['5', '6'], recipientNote.commitment);
    },
    openForRecipient(address: string) {
      openedFor.push(address);
      return opening(['11', '22'], recipientNote.commitment);
    },
  } as unknown as BoundStellarNotes;
  const context = { notes } as SlotContext;

  const [deposit] = pinnedOutputDeposits(
    context,
    planNotes,
    [recipientNote],
    'stpl1bob',
  );

  expect(openedFor).toEqual(['stpl1bob']);
  expect(deposit?.recipientPublicKeys).toEqual(['11', '22']);
  expect(deposit?.accumulator).toBe('0');
  expect(
    pinnedOutputDeposits(context, planNotes, [recipientNote])[0]?.recipientPublicKeys,
  ).toEqual(['5', '6']);
});
