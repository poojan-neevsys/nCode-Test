import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { decryptCompensation, type Compensation } from './compensation';
import type { NotificationStatus } from './notifications';

// AB#1234 (story: Release an approved offer and send the candidate a secure invitation).

// Criterion 3 (assumed, Q-036 open): a random 32-byte token, sent in the link <PUBLIC_BASE_URL>/invite/<token>.
// Only its SHA-256 hash is stored.
const TOKEN_BYTES = 32;
export const INVITATION_PATH = '/invite/';
export const INVITATION_SUBJECT = 'Your offer from NeevSys';
export const INVITATION_EVENT = 'offer_invitation';

export interface InvitationSettings {
  publicBaseUrl: string;
  ttlHours: number;
}

export interface NewInvitationToken {
  // Sent to the candidate in the link only; never stored, logged or returned by the API.
  token: string;
  // The only form of the token that is stored.
  tokenHash: string;
}

export function hashInvitationToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function createInvitationToken(): NewInvitationToken {
  const token = crypto.randomBytes(TOKEN_BYTES).toString('base64url');
  return { token, tokenHash: hashInvitationToken(token) };
}

export function invitationLink(settings: InvitationSettings, token: string): string {
  return `${settings.publicBaseUrl}${INVITATION_PATH}${token}`;
}

// Criterion 3: the expiry is INVITATION_TTL_HOURS after the time the invitation is created.
export function invitationExpiry(settings: InvitationSettings, now: Date): string {
  return new Date(now.getTime() + settings.ttlHours * 60 * 60 * 1000).toISOString();
}

// Criterion 2: the invitation email body. It holds the first name and the link only, never compensation.
export function invitationBody(firstName: string, link: string, settings: InvitationSettings): string {
  return [
    `Hello ${firstName},`,
    '',
    'Your offer from NeevSys is ready. Open this secure link to view it:',
    link,
    '',
    `This link can be used once and expires after ${settings.ttlHours} hours.`,
  ].join('\n');
}

export interface OfferVersionResponse {
  number: number;
  status: 'current' | 'superseded';
  releasedAt: string;
  terms: {
    firstName: string;
    lastName: string;
    jobTitle: string | null;
    department: string | null;
    requisitionNumber: string | null;
    joiningDate: string | null;
    managerName: string | null;
    compensation: Compensation | null;
  };
  letterText: string;
}

interface OfferVersionRow {
  version_number: number;
  status: 'current' | 'superseded';
  released_at: string;
  first_name: string;
  last_name: string;
  job_title: string | null;
  department: string | null;
  requisition_number: string | null;
  joining_date: string | null;
  manager_name: string | null;
  compensation_encrypted: string | null;
  letter_text: string;
}

function toVersionResponse(row: OfferVersionRow, key: Buffer): OfferVersionResponse {
  return {
    number: row.version_number,
    status: row.status,
    releasedAt: row.released_at,
    terms: {
      firstName: row.first_name,
      lastName: row.last_name,
      jobTitle: row.job_title,
      department: row.department,
      requisitionNumber: row.requisition_number,
      joiningDate: row.joining_date,
      managerName: row.manager_name,
      compensation: row.compensation_encrypted === null ? null : decryptCompensation(key, row.compensation_encrypted),
    },
    letterText: row.letter_text,
  };
}

// Criterion 6: newest first. A version's stored terms and letter are returned as they were when it was created.
export function listOfferVersions(db: DatabaseSync, offerId: number, key: Buffer): OfferVersionResponse[] {
  const rows = db
    .prepare('SELECT * FROM offer_versions WHERE offer_id = ? ORDER BY version_number DESC')
    .all(offerId) as unknown as OfferVersionRow[];
  return rows.map((row) => toVersionResponse(row, key));
}

// AB#1234 (story: Download each released offer version as a PDF), criterion 4: one stored version of an offer, read only
// from its snapshot. Null when the offer has no version with that number.
export function readOfferVersion(
  db: DatabaseSync,
  offerId: number,
  versionNumber: number,
  key: Buffer,
): OfferVersionResponse | null {
  const row = db
    .prepare('SELECT * FROM offer_versions WHERE offer_id = ? AND version_number = ?')
    .get(offerId, versionNumber) as unknown as OfferVersionRow | undefined;
  return row ? toVersionResponse(row, key) : null;
}

// AB#1234 (story: Candidate accepts the current offer version), criterion 5: the candidate's latest accept response, or null.
export interface OfferAcceptance {
  versionNumber: number;
  text: string | null;
  respondedAt: string;
}

function readLatestResponse(db: DatabaseSync, offerId: number, type: 'accept' | 'decline'): OfferAcceptance | null {
  const row = db
    .prepare(
      `SELECT version_number, text, responded_at FROM offer_responses
       WHERE offer_id = ? AND type = ?
       ORDER BY id DESC
       LIMIT 1`,
    )
    .get(offerId, type) as unknown as { version_number: number; text: string | null; responded_at: string } | undefined;
  return row ? { versionNumber: row.version_number, text: row.text, respondedAt: row.responded_at } : null;
}

export function readLatestAcceptance(db: DatabaseSync, offerId: number): OfferAcceptance | null {
  return readLatestResponse(db, offerId, 'accept');
}

// AB#1234 (story: Candidate declines the offer with a reason), criterion 6: the candidate's latest decline with its reason,
// version and time, or null.
export function readLatestDecline(db: DatabaseSync, offerId: number): OfferAcceptance | null {
  return readLatestResponse(db, offerId, 'decline');
}

// AB#1234 (story: Candidate requests corrections or accepts with conditions), criterion 7: the candidate's latest request
// (corrections or conditional acceptance) with its type, version, text and time, or null.
export interface CandidateRequest extends OfferAcceptance {
  type: 'corrections' | 'conditional';
}

export function readLatestCandidateRequest(db: DatabaseSync, offerId: number): CandidateRequest | null {
  const row = db
    .prepare(
      `SELECT type, version_number, text, responded_at FROM offer_responses
       WHERE offer_id = ? AND type IN ('corrections', 'conditional')
       ORDER BY id DESC
       LIMIT 1`,
    )
    .get(offerId) as unknown as
    | { type: 'corrections' | 'conditional'; version_number: number; text: string | null; responded_at: string }
    | undefined;
  return row
    ? { type: row.type, versionNumber: row.version_number, text: row.text, respondedAt: row.responded_at }
    : null;
}

// AB#1234 (story: HR Admin decides on a candidate request and revises or keeps the offer), criterion 7: every candidate
// request of the offer, newest first, with HR's decision on it (null until decided).
export interface CandidateRequestDecision {
  decision: 'revise' | 'keep';
  note: string;
  role: string;
  decidedAt: string;
}

export interface CandidateRequestRecord extends CandidateRequest {
  id: number;
  decision: CandidateRequestDecision | null;
}

interface CandidateRequestRecordRow {
  id: number;
  type: 'corrections' | 'conditional';
  version_number: number;
  text: string | null;
  responded_at: string;
  decision: 'revise' | 'keep' | null;
  note: string | null;
  role: string | null;
  decided_at: string | null;
}

export function listCandidateRequests(db: DatabaseSync, offerId: number): CandidateRequestRecord[] {
  const rows = db
    .prepare(
      `SELECT offer_responses.id AS id, offer_responses.type AS type, offer_responses.version_number AS version_number,
         offer_responses.text AS text, offer_responses.responded_at AS responded_at,
         offer_response_decisions.decision AS decision, offer_response_decisions.note AS note,
         offer_response_decisions.role AS role, offer_response_decisions.decided_at AS decided_at
       FROM offer_responses
       LEFT JOIN offer_response_decisions ON offer_response_decisions.response_id = offer_responses.id
       WHERE offer_responses.offer_id = ? AND offer_responses.type IN ('corrections', 'conditional')
       ORDER BY offer_responses.id DESC`,
    )
    .all(offerId) as unknown as CandidateRequestRecordRow[];
  return rows.map((row) => ({
    id: row.id,
    type: row.type,
    versionNumber: row.version_number,
    text: row.text,
    respondedAt: row.responded_at,
    decision:
      row.decision === null || row.note === null || row.role === null || row.decided_at === null
        ? null
        : { decision: row.decision, note: row.note, role: row.role, decidedAt: row.decided_at },
  }));
}

// Criterion 8 (status page): the delivery status of the notification of the latest invitation, or null before release.
export function readInvitationStatus(db: DatabaseSync, offerId: number): NotificationStatus | null {
  const row = db
    .prepare(
      `SELECT notifications.status AS status
       FROM invitations
       JOIN notifications ON notifications.id = invitations.notification_id
       WHERE invitations.offer_id = ?
       ORDER BY invitations.id DESC
       LIMIT 1`,
    )
    .get(offerId) as { status: NotificationStatus } | undefined;
  return row ? row.status : null;
}
