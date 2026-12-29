import { Keypair } from '@stellar/stellar-sdk';
import { describe, expect, it } from 'vitest';
import { readPeople } from '../../src/shared-accounts/names.js';

const address = Keypair.random().publicKey();
const namesOf = (name: string) => readPeople([[address, name]]).map(([, own]) => own);

describe('a name a member gives', () => {
  it.each([
    'Bob',
    ' Bob ',
    'Mr. Bob',
    'Борис',
    'Good Co. Ltd',
    'Mcdonald...',
    'Carl & (Ann)',
  ])('can be %s', (name) => {
    expect(namesOf(name)).toEqual([name.trim()]);
  });

  it.each([
    'GABCD...WXYZ',
    ' GABCD...WXYZ',
    '(GABCD...WXYZ)',
    'Bob GABCD…WXYZ',
    'GABCD . . . WXYZ',
    'GABCD‥WXYZ',
    'GABCD⋯WXYZ',
    '_GABCD...WXYZ',
    '1GABCD...WXYZ',
    'GABCD•••WXYZ',
    'GABCD---WXYZ',
    'GAB…WXYZ',
    'ＧＡＢＣＤ...ＷＸＹＺ',
    address,
    'B\u00ADob',
    '  ',
  ])('cannot look like an address or be hidden: %s', (name) => {
    expect(namesOf(name)).toEqual([]);
  });
});
