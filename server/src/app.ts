import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { checkDatabase } from './db';
import { registerStaffRoute } from './auth';
import { listAuditEntries, type AuditEntry } from './audit';
import { registerOfferRoutes } from './offers';
import { pagesForRole, type Role } from './permissions';

export const CLIENT_DIST_DIR = path.resolve(__dirname, '..', '..', 'client', 'dist');

// AB#1234 (audit log), criteria 3 and 5: hr_admin sees the old and new values of each change;
// sys_admin sees only the names of the changed fields.
function auditResponse(entry: AuditEntry, role: Role) {
  const base = {
    id: entry.id,
    entityType: entry.entityType,
    entityId: entry.entityId,
    action: entry.action,
    actor: entry.actor,
    occurredAt: entry.occurredAt,
    offerVersion: entry.offerVersion,
    changedFields: entry.changes.map((change) => change.field),
  };
  return role === 'sys_admin' ? base : { ...base, changes: entry.changes };
}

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

  // AB#1234, criterion 4: the current role and the pages it may open, built from the permission map.
  registerStaffRoute(app, 'GET', '/api/me', (_req, res) => {
    const role = res.locals.role as Role;
    res.status(200).json({ role, pages: pagesForRole(role) });
  });

  // AB#1234 (audit log), criteria 3 to 5: entries for one entity, newest first. Only the read function is used here;
  // no route updates or deletes audit entries. Role is checked before the query parameters are validated.
  registerStaffRoute(app, 'GET', '/api/audit', (req, res) => {
    const entityType = typeof req.query.entityType === 'string' ? req.query.entityType.trim() : '';
    const entityIdText = typeof req.query.entityId === 'string' ? req.query.entityId.trim() : '';
    const errors: Record<string, string> = {};
    if (entityType.length === 0) {
      errors.entityType = 'Entity type is required';
    } else if (!/^[a-z_]{1,50}$/.test(entityType)) {
      errors.entityType = 'Entity type must use lowercase letters and underscores';
    }
    if (entityIdText.length === 0) {
      errors.entityId = 'Entity id is required';
    } else if (!/^\d+$/.test(entityIdText) || !Number.isSafeInteger(Number(entityIdText)) || Number(entityIdText) <= 0) {
      errors.entityId = 'Entity id must be a positive whole number';
    }
    if (Object.keys(errors).length > 0) {
      res.status(400).json({ error: 'VALIDATION', errors });
      return;
    }
    const role = res.locals.role as Role;
    const items = listAuditEntries(db, entityType, Number(entityIdText)).map((entry) => auditResponse(entry, role));
    res.status(200).json({ items });
  });

  // AB#1234, criteria 2 to 9: offers and managers. Unregistered /api paths still fall through to the JSON 404.
  registerOfferRoutes(app, db);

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
    // Malformed JSON bodies from the client are a 400, not a server error.
    if (typeof err === 'object' && err !== null && (err as { type?: unknown }).type === 'entity.parse.failed') {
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
