import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { checkDatabase } from './db';
import { registerStaffRoute } from './auth';
import { registerOfferRoutes } from './offers';
import { registerRequisitionRoutes } from './requisitions';
import { registerTemplateRoutes } from './templates';
import { registerNotificationRoutes } from './notification-routes';
import { registerCandidateRoutes } from './candidate';
import { pagesForRole, type Role } from './permissions';
import { listAuditEntries } from './audit';
import { DEV_COMPENSATION_KEY } from './compensation';

// AB#1234 audit log story, criterion 4: a positive whole number, or null.
function parsePositiveId(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    return null;
  }
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export const CLIENT_DIST_DIR = path.resolve(__dirname, '..', '..', 'client', 'dist');

export interface AppOptions {
  db: DatabaseSync;
  clientDir?: string;
  // AB#1234 (story: Record annual compensation that only permitted roles can see): loaded from COMPENSATION_KEY by loadConfig.
  compensationKey?: Buffer;
  // AB#1234 (story: Release an approved offer and send the candidate a secure invitation): PUBLIC_BASE_URL and
  // INVITATION_TTL_HOURS, loaded by loadConfig.
  publicBaseUrl?: string;
  invitationTtlHours?: number;
  // AB#1234 (story: Candidate signs in securely from the invitation link): CANDIDATE_SESSION_HOURS, loaded by loadConfig.
  candidateSessionHours?: number;
}

export function createApp({
  db,
  clientDir = CLIENT_DIST_DIR,
  compensationKey = DEV_COMPENSATION_KEY,
  publicBaseUrl = 'http://localhost:3000',
  invitationTtlHours = 168,
  candidateSessionHours = 8,
}: AppOptions): express.Express {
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

  // AB#1234 audit log story, criteria 3 and 4: newest first for one entity. sys_admin sees only changed field names.
  registerStaffRoute(app, 'GET', '/api/audit', (req, res) => {
    const entityType = typeof req.query.entityType === 'string' ? req.query.entityType.trim() : '';
    const entityId = parsePositiveId(req.query.entityId);
    if (entityType.length === 0 || entityId === null) {
      const errors: Record<string, string> = {};
      if (entityType.length === 0) {
        errors.entityType = 'Entity type is required';
      }
      if (entityId === null) {
        errors.entityId = 'Entity id is required and must be a positive whole number';
      }
      res.status(400).json({ error: 'VALIDATION', errors });
      return;
    }
    const role = res.locals.role as Role;
    const entries = listAuditEntries(db, entityType, entityId);
    const items = entries.map((entry) =>
      role === 'sys_admin'
        ? {
            id: entry.id,
            entityType: entry.entityType,
            entityId: entry.entityId,
            action: entry.action,
            actor: entry.actor,
            occurredAt: entry.occurredAt,
            offerVersion: entry.offerVersion,
            changes: entry.changes.map((change) => ({ field: change.field })),
          }
        : entry,
    );
    res.status(200).json({ items });
  });

  // AB#1234, criteria 2 to 9: offers and managers. Unregistered /api paths still fall through to the JSON 404.
  registerOfferRoutes(app, db, compensationKey, { publicBaseUrl, ttlHours: invitationTtlHours });

  // AB#1234 (story: Link an offer to an open job requisition), criterion 2: requisition search for the offer form.
  registerRequisitionRoutes(app, db);

  // AB#1234 (story: Maintain offer letter templates and preview the letter), criteria 1 to 4: templates.
  registerTemplateRoutes(app, db);

  // Notifications story, criteria 6 to 8: notification list for sys_admin and the dev mailbox.
  registerNotificationRoutes(app, db);

  // AB#1234 (story: Candidate signs in securely from the invitation link), criteria 1 to 6: /invite/<token> and the
  // candidate's own /api/candidate routes. Registered before the JSON 404 fallback and the client files.
  // AB#1234 (story: Candidate views the current offer version): the compensation key reads the candidate's offer versions.
  registerCandidateRoutes(app, db, { sessionHours: candidateSessionHours }, compensationKey);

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
