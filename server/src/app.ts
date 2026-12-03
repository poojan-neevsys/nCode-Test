import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { checkDatabase } from './db';
import { createOffersRouter } from './offers';
import { PAGES_BY_ROLE, getRole } from './roles';

export const CLIENT_DIST_DIR = path.resolve(__dirname, '..', '..', 'client', 'dist');

export interface AppOptions {
  db: DatabaseSync;
  clientDir?: string;
}

export function createApp({ db, clientDir = CLIENT_DIST_DIR }: AppOptions): express.Express {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (_req, res) => {
    try {
      checkDatabase(db);
      res.status(200).json({ status: 'ok', database: 'ok' });
    } catch {
      res.status(503).json({ status: 'error', database: 'error' });
    }
  });

  // AB#179, criterion 8: lists the client pages the caller's role may open.
  app.get('/api/me', (req, res) => {
    const role = getRole(req);
    res.json({ role, pages: role ? PAGES_BY_ROLE[role] : [] });
  });

  app.use('/api', express.json(), createOffersRouter(db));

  // Unknown /api/ paths return a JSON 404 and never fall through to the client.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND' });
  });

  // AB#1234, criterion 4: serve the built client and fall back to index.html for other GET paths,
  // so client-side routes work on reload.
  const indexFile = path.join(clientDir, 'index.html');
  if (fs.existsSync(indexFile)) {
    app.use(express.static(clientDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      res.sendFile(indexFile, (err) => {
        if (err) {
          next(err);
        }
      });
    });
  }

  app.use((_req, res) => {
    res.status(404).json({ error: 'NOT_FOUND' });
  });

  // AB#1234, criterion 5: unexpected errors return a generic body without a stack trace.
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (!res.headersSent && (err as { type?: string } | null)?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'INVALID_JSON' });
      return;
    }
    console.error('Unhandled error:', err);
    if (res.headersSent) {
      return;
    }
    res.status(500).json({ error: 'INTERNAL' });
  });

  return app;
}
