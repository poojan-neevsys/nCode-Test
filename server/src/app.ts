import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { checkDatabase } from './db';
import { requireStaffRole } from './auth';
import { listAuditEntries } from './audit';
import { pagesForRole, type Role } from './permissions';

export const CLIENT_DIST_DIR = path.resolve(__dirname, '..', '..', 'client', 'dist');

export interface AppOptions {
  db: DatabaseSync;
  clientDir?: string;
}

// AB#1234, criteria 1 to 3: every staff route is registered through this helper, so the role check and
// the permission map key ("METHOD /api/path") are always applied. Unregistered /api paths are not matched
// here and still fall through to the JSON 404 below.
function registerStaffRoute(
  app: express.Express,
  routePath: string,
  handler: express.RequestHandler,
): void {
  app.get(routePath, requireStaffRole(`GET ${routePath}`), handler);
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

  // AB#1234, criterion 4: the current role and the pages it may open, built from the permission map.
  registerStaffRoute(app, '/api/me', (_req, res) => {
    const role = res.locals.role as Role;
    res.status(200).json({ role, pages: pagesForRole(role) });
  });

  // AB#1234 (audit log story), criteria 3 and 5: entries for one entity, newest first. Only hr_admin sees
  // the old and new field values; sys_admin gets the changed field names only.
  registerStaffRoute(app, '/api/audit', (req, res) => {
    const role = res.locals.role as Role;
    const entityType = req.query.entityType;
    const entityId = req.query.entityId;
    if (typeof entityType !== 'string' || entityType.trim() === '' || typeof entityId !== 'string' || entityId.trim() === '') {
      res.status(400).json({ error: 'BAD_REQUEST' });
      return;
    }
    const entries = listAuditEntries(db, entityType.trim(), entityId.trim(), {
      includeValues: role === 'hr_admin',
    });
    res.status(200).json({ entries });
  });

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
    console.error('Unhandled error:', err);
    if (res.headersSent) {
      return;
    }
    res.status(500).json({ error: 'INTERNAL' });
  });

  return app;
}
