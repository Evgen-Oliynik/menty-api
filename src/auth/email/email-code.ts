import { createHash, randomInt } from 'node:crypto';

export const EMAIL_CODE_TTL_MINUTES = 10;

/** Six digits, leading zeros kept. */
export const createEmailCode = (): string =>
  randomInt(1_000_000).toString().padStart(6, '0');

/** What `email_otps` keeps instead of the code. */
export const hashEmailCode = (code: string): string =>
  createHash('sha256').update(code).digest('hex');
