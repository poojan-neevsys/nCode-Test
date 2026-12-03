import crypto from 'node:crypto';
import type express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { addAuditEntry } from './audit';
import { runInTransaction } from './db';
import { hashInvitationToken } from './releases';

// AB#1234 (story: Candidate signs in securely from the invitation link).

export const CANDIDATE_COOKIE = 'candidate_session';
export const CANDIDATE_HOME_PATH = '/candidate';
const SESSION_ID_BYTES = 32;
const HOUR_MS = 60 * 60 * 1000;

// Criterion 4: the same page for an unknown, used, expired or replaced invitation. It never echoes the token.
const INVALID_LINK_MESSAGE = 'This link is no longer valid. Please ask HR to send you a new invitation.';
const INVALID_LINK_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Invitation link</title>
</head>
<body>
<main>
<p>${INVALID_LINK_MESSAGE}</p>
</main>
</body>
</html>
`;

export interface CandidateSettings {
  sessionHours: number;
}

interface InvitationRow {
  id: number;
  offer_id: number;
  expires_at: string;
  used_at: string | null;
  replaced_at: string | null;
  version_number: number;
  version_status: string;
}

interface SessionRow {
  offer_id: number;
  expires_at: string;
  first_name: string;
}

// Set by requireCandidateSession on res.locals.candidate.
interface CandidateLocals {
  sessionHash: string;
  offerId: number;
  firstName: string;
}

// Criterion 2 (assumed, INT-007 open): httpOnly, SameSite=Lax, and Secure when NODE_ENV=production.
function cookieOptions(): { httpOnly: true; sameSite: 'lax'; secure: boolean; path: '/' } {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  };
}

// Only the SHA-256 hash of the session id is stored (criterion 2).
function hashSessionId(sessionId: string): string {
  return crypto.createHash('sha256').update(sessionId, 'utf8').digest('hex');
}

function isInTheFuture(iso: string, nowMs: number): boolean {
  return Date.parse(iso) > nowMs;
}

function readCookie(header: string | undefined, name: string): string | null {
  if (!header) {
    return null;
  }
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) {
      continue;
    }
    if (part.slice(0, index).trim() === name) {
      return part.slice(index + 1).trim();
    }
  }
  return null;
}

// Criteria 2 and 3: an unused, unexpired invitation that has not been replaced signs the candidate in. The invitation is
// marked used, the session is stored and the sign-in is audited in one transaction. Returns the new session id, or null
// when the link cannot be used. Nothing is written in that case.
function signInWithInvitation(db: DatabaseSync, token: string, sessionHours: number): string | null {
  const invitation = db
    .prepare(
      `SELECT invitations.id AS id, invitations.offer_id AS offer_id, invitations.expires_at AS expires_at,
         invitations.used_at AS used_at, invitations.replaced_at AS replaced_at, offer_versions.version_number AS version_number,
         offer_versions.status AS version_status
       FROM invitations
       JOIN offer_versions ON offer_versions.id = invitations.version_id
       WHERE invitations.token_hash = ?`,
    )
    .get(hashInvitationToken(token)) as unknown as InvitationRow | undefined;
  const nowMs = Date.now();
  // AB#1234, criterion 4: a link whose version is no longer current (superseded by a newer release or reverted) is invalid.
  if (
    !invitation ||
    invitation.used_at !== null ||
    invitation.replaced_at !== null ||
    invitation.version_status !== 'current' ||
    !isInTheFuture(invitation.expires_at, nowMs)
  ) {
    return null;
  }
  const sessionId = crypto.randomBytes(SESSION_ID_BYTES).toString('base64url');
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + sessionHours * HOUR_MS).toISOString();
  return runInTransaction(db, () => {
    // The guarded UPDATE means a link used or replaced by a concurrent request is refused.
    // The version must also still be current inside the transaction, so a release that happens in between is refused.
    const marked = db
      .prepare(
        `UPDATE invitations SET used_at = ? WHERE id = ? AND used_at IS NULL AND replaced_at IS NULL AND expires_at > ?
           AND EXISTS (SELECT 1 FROM offer_versions WHERE offer_versions.id = invitations.version_id AND offer_versions.status = 'current')`,
      )
      .run(nowIso, invitation.id, nowIso);
    if (Number(marked.changes) !== 1) {
      return null;
    }
    db.prepare(
      `INSERT INTO candidate_sessions (offer_id, invitation_id, session_hash, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(invitation.offer_id, invitation.id, hashSessionId(sessionId), nowIso, expiresAt);
    // Criterion 5: one audit entry. It holds neither the token nor the session id.
    addAuditEntry(db, {
      entityType: 'offer',
      entityId: invitation.offer_id,
      action: 'signed_in',
      actor: 'candidate',
      offerVersion: invitation.version_number,
      before: null,
      after: { session: 'started' },
    });
    return sessionId;
  });
}

// Criterion 4: every /api/candidate/... route needs a valid, unexpired session for the candidate's own offer.
export function requireCandidateSession(db: DatabaseSync): express.RequestHandler {
  return (req, res, next) => {
    const sessionId = readCookie(req.headers.cookie, CANDIDATE_COOKIE);
    const sessionHash = sessionId ? hashSessionId(sessionId) : null;
    const session =
      sessionHash === null
        ? undefined
        : (db
            .prepare(
              `SELECT candidate_sessions.offer_id AS offer_id, candidate_sessions.expires_at AS expires_at,
                 offers.first_name AS first_name
               FROM candidate_sessions
               JOIN offers ON offers.id = candidate_sessions.offer_id
               WHERE candidate_sessions.session_hash = ?`,
            )
            .get(sessionHash) as unknown as SessionRow | undefined);
    if (!sessionHash || !session || !isInTheFuture(session.expires_at, Date.now())) {
      res.status(401).json({ error: 'UNAUTHENTICATED' });
      return;
    }
    const locals: CandidateLocals = {
      sessionHash,
      offerId: session.offer_id,
      firstName: session.first_name,
    };
    res.locals.candidate = locals;
    next();
  };
}

export function registerCandidateRoutes(app: express.Express, db: DatabaseSync, settings: CandidateSettings): void {
  // AB#1234 (story: Candidate signs in securely from the invitation link), criteria 2 to 4: opening a valid link signs the
  // candidate in and redirects to /candidate. Any other link gets the same 404 page.
  app.get('/invite/:token', (req, res) => {
    // The token is in this URL only, so it is kept out of the Referer header and out of caches.
    res.set({ 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
    const sessionId = signInWithInvitation(db, req.params.token, settings.sessionHours);
    if (sessionId === null) {
      res.status(404).type('html').send(INVALID_LINK_PAGE);
      return;
    }
    res.cookie(CANDIDATE_COOKIE, sessionId, { ...cookieOptions(), maxAge: settings.sessionHours * HOUR_MS });
    res.redirect(302, CANDIDATE_HOME_PATH);
  });

  // Every /api/candidate/... route is checked by the session middleware, which runs before the handlers below and
  // before the JSON 404 fallback.
  app.use('/api/candidate', requireCandidateSession(db));

  // AB#1234 (story: Candidate signs in securely from the invitation link), criterion 4: first name and offer id.
  app.get('/api/candidate/me', (_req, res) => {
    const candidate = res.locals.candidate as CandidateLocals;
    res.status(200).json({ firstName: candidate.firstName, offerId: candidate.offerId });
  });

  // AB#1234 (story: Candidate signs in securely from the invitation link), criterion 6: the session is deleted and the
  // cookie cleared.
  app.post('/api/candidate/logout', (_req, res) => {
    const candidate = res.locals.candidate as CandidateLocals;
    db.prepare('DELETE FROM candidate_sessions WHERE session_hash = ?').run(candidate.sessionHash);
    res.clearCookie(CANDIDATE_COOKIE, cookieOptions());
    res.status(200).json({ status: 'signed_out' });
  });
}
