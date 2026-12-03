import crypto from 'node:crypto';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { addAuditEntry } from './audit';
import { runInTransaction } from './db';
import { queueNotification } from './notifications';
import { hashInvitationToken, readLatestAcceptance, readLatestDecline, readOfferVersion } from './releases';
import { renderOfferVersionPdf } from './version-pdf';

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

// AB#1234 (story: Candidate views the current offer version), criterion 2: the only offer data a candidate receives.
// Built from one version snapshot; it holds no approval comments, audit entries or invitation data.
export interface CandidateOfferResponse {
  status: string;
  // AB#1234 (story: Freeze and resume an offer with a reason), criterion 4: true while HR has the offer paused. The reason
  // is HR's and is not sent to the candidate.
  frozen: boolean;
  canRespond: boolean;
  // False when no version is current (HR is revising the offer); the latest version is then shown read-only.
  isCurrent: boolean;
  version: {
    number: number;
    releasedAt: string;
  };
  terms: {
    firstName: string;
    lastName: string;
    jobTitle: string | null;
    department: string | null;
    joiningDate: string | null;
    managerName: string | null;
    annualAmount: number | null;
    currency: string | null;
  };
  letterText: string;
  // AB#1234 (story: Candidate accepts the current offer version), criterion 7: the time of the candidate's acceptance, or null.
  acceptedAt: string | null;
  // AB#1234 (story: Candidate declines the offer with a reason), criterion 5: the time of the candidate's decline, or null.
  declinedAt: string | null;
}

function parseVersionNumber(raw: string): number | null {
  if (!/^\d+$/.test(raw)) {
    return null;
  }
  const value = Number(raw);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

// AB#1234 (story: Candidate views the current offer version), criteria 3 and 4: the current version is shown when there
// is one, otherwise the latest version. canRespond is true only when the offer is released and the shown version is current.
function readCandidateOffer(db: DatabaseSync, offerId: number, key: Buffer): CandidateOfferResponse | null {
  const offer = db.prepare('SELECT status, frozen FROM offers WHERE id = ?').get(offerId) as unknown as
    | { status: string; frozen: number }
    | undefined;
  if (!offer) {
    return null;
  }
  const latest = db
    .prepare(
      `SELECT version_number FROM offer_versions WHERE offer_id = ?
       ORDER BY (status = 'current') DESC, version_number DESC LIMIT 1`,
    )
    .get(offerId) as unknown as { version_number: number } | undefined;
  if (!latest) {
    return null;
  }
  const version = readOfferVersion(db, offerId, latest.version_number, key);
  if (!version) {
    return null;
  }
  const isCurrent = version.status === 'current';
  const acceptance = readLatestAcceptance(db, offerId);
  const decline = readLatestDecline(db, offerId);
  const frozen = offer.frozen === 1;
  return {
    status: offer.status,
    // AB#1234 (story: Freeze and resume an offer with a reason), criterion 4: a frozen offer cannot be responded to.
    frozen,
    canRespond: isCurrent && offer.status === 'released' && !frozen,
    acceptedAt: acceptance === null ? null : acceptance.respondedAt,
    declinedAt: decline === null ? null : decline.respondedAt,
    isCurrent,
    version: { number: version.number, releasedAt: version.releasedAt },
    terms: {
      firstName: version.terms.firstName,
      lastName: version.terms.lastName,
      jobTitle: version.terms.jobTitle,
      department: version.terms.department,
      joiningDate: version.terms.joiningDate,
      managerName: version.terms.managerName,
      annualAmount: version.terms.compensation?.annualAmount ?? null,
      currency: version.terms.compensation?.currency ?? null,
    },
    letterText: version.letterText,
  };
}

// AB#1234 (story: Candidate accepts the current offer version), criterion 1: the response types this story accepts.
// AB#1234 (story: Candidate declines the offer with a reason), criterion 1: decline is accepted too.
// AB#1234 (story: Candidate requests corrections or accepts with conditions), criterion 1: corrections and conditional too.
type RequestType = 'corrections' | 'conditional';
type ResponseType = 'accept' | 'decline' | RequestType;
const RESPONSE_TYPES: readonly string[] = ['accept', 'decline', 'corrections', 'conditional'];
// Response types that carry free text: the text is required and checked against the type's limit.
const TEXT_RESPONSE_TYPES: readonly string[] = ['decline', 'corrections', 'conditional'];

// AB#1234 (story: Candidate declines the offer with a reason), criterion 1: the reason is 1 to 1000 characters after trimming.
const DECLINE_REASON_MAX_LENGTH = 1000;
// AB#1234 (story: Candidate requests corrections or accepts with conditions), criterion 1: 1 to 2000 characters after trimming.
const REQUEST_TEXT_MAX_LENGTH = 2000;

function textMaxLength(type: string): number {
  return type === 'decline' ? DECLINE_REASON_MAX_LENGTH : REQUEST_TEXT_MAX_LENGTH;
}

// Returns the trimmed text, or null when it is missing, blank, not text or longer than the limit.
function readResponseText(raw: unknown, maxLength: number): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const value = raw.trim();
  if (value.length === 0 || Array.from(value).length > maxLength) {
    return null;
  }
  return value;
}

interface OfferStatusRow {
  status: string;
  frozen: number;
  first_name: string;
  last_name: string;
}

// AB#1234 (story: Candidate accepts the current offer version), criteria 3 and 4: the number of the current version, or null.
function currentVersionNumber(db: DatabaseSync, offerId: number): number | null {
  const row = db
    .prepare("SELECT version_number FROM offer_versions WHERE offer_id = ? AND status = 'current'")
    .get(offerId) as unknown as { version_number: number } | undefined;
  return row ? row.version_number : null;
}

// AB#1234 (story: Candidate accepts the current offer version), criteria 2, 5 and 6: stores the acceptance, sets the
// status to accepted, writes the audit entry and queues the notification to hr_admin, all in the caller's transaction.
// The guarded UPDATE only matches a released offer whose version is still current, so of two concurrent acceptances
// exactly one is saved. Returns false when nothing was saved.
function recordAcceptance(
  db: DatabaseSync,
  offerId: number,
  versionNumber: number,
  candidateName: string,
  nowIso: string,
): boolean {
  const updated = db
    .prepare(
      `UPDATE offers SET status = 'accepted', updated_at = ?
       WHERE id = ? AND status = 'released' AND frozen = 0
         AND EXISTS (SELECT 1 FROM offer_versions WHERE offer_versions.offer_id = offers.id
           AND offer_versions.version_number = ? AND offer_versions.status = 'current')`,
    )
    .run(nowIso, offerId, versionNumber);
  if (Number(updated.changes) !== 1) {
    return false;
  }
  db.prepare(
    `INSERT INTO offer_responses (offer_id, type, version_number, text, responded_at)
     VALUES (?, 'accept', ?, NULL, ?)`,
  ).run(offerId, versionNumber, nowIso);
  addAuditEntry(db, {
    entityType: 'offer',
    entityId: offerId,
    action: 'status_changed',
    actor: 'candidate',
    offerVersion: versionNumber,
    before: { status: 'released' },
    after: { status: 'accepted', version: versionNumber },
  });
  queueNotification(db, {
    recipientType: 'staff_role',
    recipientValue: 'hr_admin',
    event: 'offer_accepted',
    subject: `${candidateName} accepted offer version ${versionNumber}`,
    fields: {
      candidate_name: candidateName,
      offer_id: String(offerId),
      offer_status: 'accepted',
    },
  });
  return true;
}

// AB#1234 (story: Candidate declines the offer with a reason), criteria 1, 2 and 6: stores the decline with its reason, sets
// the status to declined, writes the audit entry and queues the notification to hr_admin, all in the caller's transaction.
// declined is final: the guarded UPDATE only matches a released offer whose version is still current. Returns false when
// nothing was saved.
function recordDecline(
  db: DatabaseSync,
  offerId: number,
  versionNumber: number,
  reason: string,
  candidateName: string,
  nowIso: string,
): boolean {
  const updated = db
    .prepare(
      `UPDATE offers SET status = 'declined', updated_at = ?
       WHERE id = ? AND status = 'released' AND frozen = 0
         AND EXISTS (SELECT 1 FROM offer_versions WHERE offer_versions.offer_id = offers.id
           AND offer_versions.version_number = ? AND offer_versions.status = 'current')`,
    )
    .run(nowIso, offerId, versionNumber);
  if (Number(updated.changes) !== 1) {
    return false;
  }
  db.prepare(
    `INSERT INTO offer_responses (offer_id, type, version_number, text, responded_at)
     VALUES (?, 'decline', ?, ?, ?)`,
  ).run(offerId, versionNumber, reason, nowIso);
  addAuditEntry(db, {
    entityType: 'offer',
    entityId: offerId,
    action: 'status_changed',
    actor: 'candidate',
    offerVersion: versionNumber,
    before: { status: 'released' },
    after: { status: 'declined', version: versionNumber },
  });
  queueNotification(db, {
    recipientType: 'staff_role',
    recipientValue: 'hr_admin',
    event: 'offer_declined',
    subject: `${candidateName} declined offer version ${versionNumber}`,
    fields: {
      candidate_name: candidateName,
      offer_id: String(offerId),
      offer_status: 'declined',
    },
  });
  return true;
}

// AB#1234 (story: Candidate requests corrections or accepts with conditions), criteria 1, 2 and 5: the status and event of
// each request. A conditional acceptance is not a final acceptance (BR-003): only HR moves it on (story 17).
const REQUEST_RULES: Record<RequestType, { status: string; event: string; subject: (name: string, version: number) => string }> =
  {
    corrections: {
      status: 'corrections_requested',
      event: 'offer_corrections_requested',
      subject: (name, version) => `${name} requested corrections to offer version ${version}`,
    },
    conditional: {
      status: 'conditionally_accepted',
      event: 'offer_conditionally_accepted',
      subject: (name, version) => `${name} conditionally accepted offer version ${version}`,
    },
  };

// AB#1234 (story: Candidate requests corrections or accepts with conditions), criteria 1, 2 and 5: stores the request text,
// sets the status, writes the audit entry and queues the notification to hr_admin, all in the caller's transaction. The
// guarded UPDATE only matches a released offer whose version is still current. Returns false when nothing was saved.
// The free text is stored with the response only; it is not copied into the notification or the audit entry.
function recordRequest(
  db: DatabaseSync,
  offerId: number,
  type: RequestType,
  versionNumber: number,
  text: string,
  candidateName: string,
  nowIso: string,
): boolean {
  const rule = REQUEST_RULES[type];
  const updated = db
    .prepare(
      `UPDATE offers SET status = ?, updated_at = ?
       WHERE id = ? AND status = 'released' AND frozen = 0
         AND EXISTS (SELECT 1 FROM offer_versions WHERE offer_versions.offer_id = offers.id
           AND offer_versions.version_number = ? AND offer_versions.status = 'current')`,
    )
    .run(rule.status, nowIso, offerId, versionNumber);
  if (Number(updated.changes) !== 1) {
    return false;
  }
  db.prepare(
    `INSERT INTO offer_responses (offer_id, type, version_number, text, responded_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(offerId, type, versionNumber, text, nowIso);
  addAuditEntry(db, {
    entityType: 'offer',
    entityId: offerId,
    action: 'status_changed',
    actor: 'candidate',
    offerVersion: versionNumber,
    before: { status: 'released' },
    after: { status: rule.status, version: versionNumber },
  });
  queueNotification(db, {
    recipientType: 'staff_role',
    recipientValue: 'hr_admin',
    event: rule.event,
    subject: rule.subject(candidateName, versionNumber),
    fields: {
      candidate_name: candidateName,
      offer_id: String(offerId),
      offer_status: rule.status,
    },
  });
  return true;
}

export function registerCandidateRoutes(
  app: express.Express,
  db: DatabaseSync,
  settings: CandidateSettings,
  compensationKey: Buffer,
): void {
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

  // AB#1234 (story: Candidate views the current offer version), criteria 1 to 4: the candidate's own offer only. The
  // session holds the offer id, so no other offer can be read.
  app.get('/api/candidate/offer', (_req, res) => {
    const candidate = res.locals.candidate as CandidateLocals;
    const offer = readCandidateOffer(db, candidate.offerId, compensationKey);
    if (!offer) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    res.status(200).json(offer);
  });

  // AB#1234 (story: Candidate views the current offer version), criterion 6: the PDF of one version of the candidate's own
  // offer, built from its stored snapshot (story 11). Any other offer's version, or an unknown number, is 404.
  app.get('/api/candidate/offer/versions/:n/pdf', async (req, res) => {
    const candidate = res.locals.candidate as CandidateLocals;
    try {
      const versionNumber = parseVersionNumber(req.params.n);
      const version =
        versionNumber === null ? null : readOfferVersion(db, candidate.offerId, versionNumber, compensationKey);
      if (versionNumber === null || !version) {
        res.status(404).json({ error: 'NOT_FOUND' });
        return;
      }
      const pdf = await renderOfferVersionPdf(version);
      res
        .status(200)
        .set({
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="offer-${candidate.offerId}-v${versionNumber}.pdf"`,
        })
        .send(pdf);
    } catch (err) {
      console.error('Candidate offer version PDF failed:', err);
      res.status(500).json({ error: 'INTERNAL' });
    }
  });

  // AB#1234 (story: Candidate accepts the current offer version), criteria 1 to 5: the candidate's accept response for the
  // offer. The body must confirm the acceptance and name the version. Checks run in this order: frozen (409 FROZEN, before
  // the body is read), body (400), version (409 STALE_VERSION, before the status check), status (409 NOT_ACTIONABLE).
  // A success returns the offer (200).
  app.post('/api/candidate/offer/response', express.json(), (req, res) => {
    const candidate = res.locals.candidate as CandidateLocals;
    // AB#1234 (story: Freeze and resume an offer with a reason), criterion 4: every response attempt on a frozen offer
    // returns 409 FROZEN. This check runs before the body is validated, so an invalid body cannot get a 400 instead.
    const offer = db
      .prepare('SELECT status, frozen, first_name, last_name FROM offers WHERE id = ?')
      .get(candidate.offerId) as unknown as OfferStatusRow | undefined;
    if (!offer) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    if (offer.frozen === 1) {
      res.status(409).json({ error: 'FROZEN' });
      return;
    }
    const body: unknown = req.body;
    const fields: Record<string, unknown> =
      typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
    const rawVersion = fields.versionNumber;
    const versionNumber =
      typeof rawVersion === 'number' && Number.isSafeInteger(rawVersion) && rawVersion > 0 ? rawVersion : null;
    const errors: Record<string, string> = {};
    if (!RESPONSE_TYPES.includes(fields.type as string)) {
      errors.type = 'Choose a valid response';
    }
    if (versionNumber === null) {
      errors.versionNumber = 'Version number must be a positive whole number';
    }
    // AB#1234, criterion 2: the acceptance needs an explicit confirmation; anything other than true is refused.
    // AB#1234 (story: Candidate declines the offer with a reason), criterion 2: a decline needs a reason instead.
    // AB#1234 (story: Candidate requests corrections or accepts with conditions), criterion 2: a request needs text instead.
    const hasText = TEXT_RESPONSE_TYPES.includes(fields.type as string);
    if (!hasText && fields.confirmed !== true) {
      errors.confirmed = 'Tick the box to confirm that you accept this version';
    }
    // AB#1234 (story: Candidate declines the offer with a reason), criterion 2: 400 with errors.text when the reason is invalid.
    // AB#1234 (story: Candidate requests corrections or accepts with conditions), criterion 2: the same for a request's text.
    const text = hasText ? readResponseText(fields.text, textMaxLength(fields.type as string)) : null;
    if (hasText && text === null) {
      errors.text =
        fields.type === 'decline'
          ? `Enter a reason of 1 to ${DECLINE_REASON_MAX_LENGTH} characters`
          : `Enter 1 to ${REQUEST_TEXT_MAX_LENGTH} characters`;
    }
    if (versionNumber === null || Object.keys(errors).length > 0) {
      res.status(400).json({ error: 'VALIDATION', errors });
      return;
    }
    // Validated above: the type is one of RESPONSE_TYPES.
    const responseType = fields.type as ResponseType;

    // AB#1234, criterion 4: the version check runs before the status check.
    const current = currentVersionNumber(db, candidate.offerId);
    if (current !== versionNumber) {
      res.status(409).json({ error: 'STALE_VERSION', currentVersion: current });
      return;
    }
    if (offer.status !== 'released') {
      res.status(409).json({ error: 'NOT_ACTIONABLE' });
      return;
    }

    const candidateName = `${offer.first_name} ${offer.last_name}`.trim();
    const nowIso = new Date().toISOString();
    let saved: boolean;
    try {
      // AB#1234, criteria 2 and 5: one transaction for the response, status, audit entry and notification.
      saved = runInTransaction(db, () => {
        if (responseType === 'accept') {
          return recordAcceptance(db, candidate.offerId, versionNumber, candidateName, nowIso);
        }
        if (text === null) {
          return false;
        }
        // AB#1234 (story: Candidate declines the offer with a reason), criteria 1 and 5: reason is set when type is decline.
        if (responseType === 'decline') {
          return recordDecline(db, candidate.offerId, versionNumber, text, candidateName, nowIso);
        }
        // AB#1234 (story: Candidate requests corrections or accepts with conditions), criteria 1, 2 and 5.
        return recordRequest(db, candidate.offerId, responseType, versionNumber, text, candidateName, nowIso);
      });
    } catch (err) {
      console.error('Offer acceptance failed and was rolled back:', err);
      res.status(500).json({ error: 'INTERNAL' });
      return;
    }
    if (!saved) {
      // Another request changed the offer or the version after the checks above. AB#1234 (story: Freeze and resume an
      // offer with a reason), criterion 4: an offer frozen in the meantime is answered with FROZEN.
      const frozenNow = db.prepare('SELECT frozen FROM offers WHERE id = ?').get(candidate.offerId) as unknown as
        | { frozen: number }
        | undefined;
      if (frozenNow?.frozen === 1) {
        res.status(409).json({ error: 'FROZEN' });
        return;
      }
      const latest = currentVersionNumber(db, candidate.offerId);
      if (latest !== versionNumber) {
        res.status(409).json({ error: 'STALE_VERSION', currentVersion: latest });
        return;
      }
      res.status(409).json({ error: 'NOT_ACTIONABLE' });
      return;
    }
    const view = readCandidateOffer(db, candidate.offerId, compensationKey);
    if (!view) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    res.status(200).json(view);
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
