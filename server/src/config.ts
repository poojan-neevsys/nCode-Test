import path from 'node:path';
import { DEV_COMPENSATION_KEY, isValidCompensationKey } from './compensation';

export interface AppConfig {
  port: number;
  databasePath: string;
  compensationKey: Buffer;
  notifyTransport: string;
}

const DEFAULT_PORT = 3000;
const DEFAULT_DATABASE_PATH = 'data/portal.db';

// AB#1234 (story: Record annual compensation that only permitted roles can see), criterion 7: COMPENSATION_KEY is
// a base64 value that decodes to 32 bytes. In production a missing or invalid key stops startup; otherwise the
// fixed development key is used with a warning. The key value is never printed.
// AB#1234, criterion 7: Buffer.from(..., 'base64') silently skips invalid characters, so the syntax is checked
// strictly first (standard alphabet, correct padding) and the decoded value must re-encode to the same string.
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function decodeStrictBase64(value: string): Buffer | null {
  if (value.length === 0 || value.length % 4 !== 0 || !BASE64_PATTERN.test(value)) {
    return null;
  }
  const decoded = Buffer.from(value, 'base64');
  return decoded.toString('base64') === value ? decoded : null;
}

function loadCompensationKey(env: NodeJS.ProcessEnv): Buffer {
  const rawKey = env.COMPENSATION_KEY?.trim();
  const decoded = rawKey ? decodeStrictBase64(rawKey) : null;
  if (decoded && isValidCompensationKey(decoded)) {
    return decoded;
  }
  if (env.NODE_ENV === 'production') {
    throw new Error('COMPENSATION_KEY must be set to a base64 value that decodes to 32 bytes when NODE_ENV=production');
  }
  console.warn(
    'COMPENSATION_KEY is missing or is not a base64 value that decodes to 32 bytes; using the fixed development key. Do not use this outside development.',
  );
  return DEV_COMPENSATION_KEY;
}

// Notifications story, criterion 6: NOTIFY_TRANSPORT unset or "dev" selects the dev transport. Any other value stops startup
// and the message names the value.
const SUPPORTED_NOTIFY_TRANSPORTS = ['dev'];

function loadNotifyTransport(env: NodeJS.ProcessEnv): string {
  const raw = env.NOTIFY_TRANSPORT?.trim();
  const name = raw ? raw : 'dev';
  if (!SUPPORTED_NOTIFY_TRANSPORTS.includes(name)) {
    throw new Error(`NOTIFY_TRANSPORT "${name}" is not supported; use dev or leave it unset`);
  }
  return name;
}

// Reads PORT, DATABASE_PATH, COMPENSATION_KEY and NOTIFY_TRANSPORT from environment variables (see .env.example).
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const rawPort = env.PORT?.trim();
  let port = DEFAULT_PORT;
  if (rawPort) {
    const parsed = Number(rawPort);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
      throw new Error('PORT must be an integer between 0 and 65535');
    }
    port = parsed;
  }

  const databasePath = path.resolve(env.DATABASE_PATH?.trim() || DEFAULT_DATABASE_PATH);
  const compensationKey = loadCompensationKey(env);
  const notifyTransport = loadNotifyTransport(env);
  return { port, databasePath, compensationKey, notifyTransport };
}
