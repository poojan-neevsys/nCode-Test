import path from 'node:path';

export interface AppConfig {
  port: number;
  databasePath: string;
}

const DEFAULT_PORT = 3000;
const DEFAULT_DATABASE_PATH = 'data/portal.db';

// Reads PORT and DATABASE_PATH from environment variables (see .env.example).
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
  return { port, databasePath };
}
