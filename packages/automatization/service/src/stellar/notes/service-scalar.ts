import { createHash } from 'node:crypto';
import { babyJubDecimal } from '../shared/index.js';

export function serviceOwnerScalar(seed: string): string {
  const digest = createHash('sha256').update(`${seed}\0service-owner`).digest('hex');
  return babyJubDecimal(digest);
}
