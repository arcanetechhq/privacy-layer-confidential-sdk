import type { NotePlaintext } from '@arcanetech/privacy-sdk-automatization-plan';

export interface Recipient {
  readonly account: string;
  readonly amount: bigint;
  readonly delivery?: 'public' | 'private';
}

export interface ComposeInput {
  readonly recipients: readonly Recipient[];
  readonly freeTokenFloor: bigint;
  readonly standardInterval: bigint;
}

export interface NoteDerivation {
  readonly commitment: string;
  readonly nullifierHash: string;
}

export interface BoundNoteDeriver {
  derive(plaintext: NotePlaintext, owner?: string): NoteDerivation;
}

export interface NoteDeriver {
  freshNoteRandom(): string;
  bind(noteRandom: string): BoundNoteDeriver;
}

export interface StepPlace {
  readonly rowIndex: number;
  readonly role: 'deposit' | 'transfer' | 'withdrawal';
}
