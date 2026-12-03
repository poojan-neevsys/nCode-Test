import crypto from 'node:crypto';

// AB#1234 (story: Record annual compensation that only permitted roles can see), criteria 2 to 4.
// Compensation is stored encrypted with AES-256-GCM. The stored text is base64 of: iv (12 bytes), auth tag (16 bytes),
// ciphertext. A fresh random iv is used for every save, so saving the same amount twice gives different stored values.

export const CURRENCIES = ['USD', 'INR'] as const;
export type Currency = (typeof CURRENCIES)[number];

export interface Compensation {
  annualAmount: number;
  currency: Currency;
}

export const MIN_ANNUAL_AMOUNT = 1;
export const MAX_ANNUAL_AMOUNT = 100000000;

const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export type CompensationErrors = Partial<Record<'annualAmount' | 'currency', string>>;

// AB#1234, criterion 3: a whole number from 1 to 100000000 and a currency of USD or INR. Nothing is stored on errors.
export function validateCompensation(
  raw: Record<string, unknown>,
): { errors: CompensationErrors; value?: Compensation } {
  const errors: CompensationErrors = {};
  const amount = raw.annualAmount;
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < MIN_ANNUAL_AMOUNT || amount > MAX_ANNUAL_AMOUNT) {
    errors.annualAmount = `Annual amount must be a whole number from ${MIN_ANNUAL_AMOUNT} to ${MAX_ANNUAL_AMOUNT}`;
  }
  const currency = raw.currency;
  if (typeof currency !== 'string' || !(CURRENCIES as readonly string[]).includes(currency)) {
    errors.currency = 'Currency must be USD or INR';
  }
  if (errors.annualAmount || errors.currency || typeof amount !== 'number' || typeof currency !== 'string') {
    return { errors };
  }
  return { errors, value: { annualAmount: amount, currency: currency as Currency } };
}

export function encryptCompensation(key: Buffer, value: Compensation): string {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify({ annualAmount: value.annualAmount, currency: value.currency }), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]).toString('base64');
}

export function decryptCompensation(key: Buffer, stored: string): Compensation {
  const data = Buffer.from(stored, 'base64');
  const iv = data.subarray(0, IV_BYTES);
  const tag = data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const ciphertext = data.subarray(IV_BYTES + TAG_BYTES);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  const parsed = JSON.parse(plaintext) as Compensation;
  return { annualAmount: parsed.annualAmount, currency: parsed.currency };
}

// Development-only fallback key (exactly 32 bytes). config.ts refuses to use it when NODE_ENV=production.
export const DEV_COMPENSATION_KEY: Buffer = Buffer.alloc(KEY_BYTES, 'dev-only-compensation-key');

export function isValidCompensationKey(key: Buffer): boolean {
  return key.length === KEY_BYTES;
}
