import type express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { registerStaffRoute } from './auth';
import { addAuditEntry, listAuditEntries, type AuditState } from './audit';
import { runInTransaction } from './db';
import {
  decryptCompensation,
  encryptCompensation,
  validateCompensation,
  type Compensation,
} from './compensation';
import { queueInvitationNotification, queueNotification } from './notifications';
import type { Role } from './permissions';
import {
  createInvitationToken,
  invitationBody,
  invitationExpiry,
  invitationLink,
  INVITATION_EVENT,
  INVITATION_SUBJECT,
  listCandidateRequests,
  listOfferVersions,
  readInvitationStatus,
  readLatestAcceptance,
  readLatestCandidateRequest,
  readLatestDecline,
  readOfferVersion,
  type InvitationSettings,
} from './releases';
import { formatAmount, formatJoiningDate, renderTemplate, type PlaceholderValues } from './templates';
import { renderOfferVersionPdf } from './version-pdf';
import { buildTimelineStages } from './timeline';

// AB#1234 (story: HR Admin creates and saves a draft offer).

type OfferRow = {
  id: number;
  status: string;
  // AB#1234 (story: Release an approved offer and send the candidate a secure invitation): the version number of the
  // current version, or null before release.
  current_version: number | null;
  // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 4: the comment of the
  // latest status change, or null.
  review_comment: string | null;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  joining_date: string | null;
  manager_id: number | null;
  requisition_id: number | null;
  requisition_number: string | null;
  requisition_job_title: string | null;
  requisition_department: string | null;
  // AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 4: the chosen template, or null.
  template_id: number | null;
  // AB#1234 (story: Record annual compensation that only permitted roles can see): AES-256-GCM text, never returned by lists.
  compensation_encrypted: string | null;
  // AB#1234 (story: Freeze and resume an offer with a reason), criterion 1: 1 when frozen, with the reason and time.
  frozen: number;
  frozen_reason: string | null;
  frozen_at: string | null;
  // AB#1234 (story: Revert an offer to draft for correction), criterion 1: the reason and time of the last revert, or null.
  // Cleared by the next submit.
  reverted_reason: string | null;
  reverted_at: string | null;
  created_at: string;
  updated_at: string;
};

type FieldErrors = Record<string, string>;
type FieldResult<T> = { ok: true; value: T } | { ok: false; message: string };
type OfferWarning = { code: 'DUPLICATE_EMAIL'; offerId: number };

type OfferInput = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  joiningDate: string | null;
  managerId: number | null;
  requisitionId: number | null;
  templateId: number | null;
};

// AB#1234, criterion 3 (assumed field formats, DR-001 open).
const NAME_MAX_LENGTH = 100;
const EMAIL_MAX_LENGTH = 254;
const MANAGER_MESSAGE = 'Choose a manager from the list';
// AB#1234 (story: Link an offer to an open job requisition), criterion 5.
const REQUISITION_MESSAGE = 'Choose an open requisition from the list';
// AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 4.
const TEMPLATE_MESSAGE = 'Choose an active template from the list';

// Every offer read joins the linked requisition so the response can show its number, job title and department.
const OFFER_SELECT = `SELECT offers.*,
    requisitions.number AS requisition_number,
    requisitions.job_title AS requisition_job_title,
    requisitions.department AS requisition_department,
    (SELECT MAX(offer_versions.version_number) FROM offer_versions
       WHERE offer_versions.offer_id = offers.id AND offer_versions.status = 'current') AS current_version
  FROM offers
  LEFT JOIN requisitions ON requisitions.id = offers.requisition_id`;

function ok<T>(value: T): FieldResult<T> {
  return { ok: true, value };
}

function fail<T>(message: string): FieldResult<T> {
  return { ok: false, message };
}

function readName(raw: unknown, label: string): FieldResult<string> {
  if (raw === undefined || raw === null) {
    return fail(`${label} is required`);
  }
  if (typeof raw !== 'string') {
    return fail(`${label} must be text`);
  }
  const value = raw.trim();
  if (value.length === 0) {
    return fail(`${label} is required`);
  }
  if (Array.from(value).length > NAME_MAX_LENGTH) {
    return fail(`${label} must be at most ${NAME_MAX_LENGTH} characters`);
  }
  return ok(value);
}

// AB#1234, criterion 3: exactly one @, text before it, and a domain with a dot that is not its first or last character.
function readEmail(raw: unknown): FieldResult<string> {
  if (raw === undefined || raw === null) {
    return fail('Email is required');
  }
  if (typeof raw !== 'string') {
    return fail('Email must be text');
  }
  const value = raw.trim();
  if (value.length === 0) {
    return fail('Email is required');
  }
  if (value.length > EMAIL_MAX_LENGTH) {
    return fail(`Email must be at most ${EMAIL_MAX_LENGTH} characters`);
  }
  if (/\s/.test(value)) {
    return fail('Email must not contain spaces');
  }
  const parts = value.split('@');
  if (parts.length !== 2) {
    return fail('Email must contain exactly one @');
  }
  const [localPart, domain] = parts;
  if (localPart.length === 0) {
    return fail('Email must have text before the @');
  }
  if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.')) {
    return fail('Email must have a valid domain');
  }
  return ok(value);
}

// AB#1234, criterion 3: 7 to 15 digits with an optional leading +, after removing spaces, dashes and brackets.
function readPhone(raw: unknown): FieldResult<string | null> {
  if (raw === undefined || raw === null) {
    return ok(null);
  }
  if (typeof raw !== 'string') {
    return fail('Phone must be text');
  }
  const value = raw.trim();
  if (value.length === 0) {
    return ok(null);
  }
  const digits = value.replace(/[\s\-()[\]]/g, '');
  if (!/^\+?\d{7,15}$/.test(digits)) {
    return fail('Phone must have 7 to 15 digits and may start with +');
  }
  return ok(value);
}

function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// Today's date in the server's local time, as YYYY-MM-DD. Dates are never parsed as UTC midnight.
function localDateString(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// AB#1234, criterion 3 (Q-006 assumed): the resulting joining date must be today or later on every create
// and save, whether it was sent in the body or kept from the stored offer.
function readJoiningDate(raw: unknown, today: string): FieldResult<string | null> {
  if (raw === undefined || raw === null) {
    return ok(null);
  }
  if (typeof raw !== 'string') {
    return fail('Joining date must be a date in YYYY-MM-DD format');
  }
  const value = raw.trim();
  if (value.length === 0) {
    return ok(null);
  }
  if (!isRealDate(value)) {
    return fail('Joining date must be a real date in YYYY-MM-DD format');
  }
  if (value < today) {
    return fail('Joining date must be today or later');
  }
  return ok(value);
}

// AB#1234, criterion 3: the manager must be the id of an existing manager.
function readManager(raw: unknown, db: DatabaseSync): FieldResult<number | null> {
  if (raw === undefined || raw === null) {
    return ok(null);
  }
  let id: number;
  if (typeof raw === 'number') {
    id = raw;
  } else if (typeof raw === 'string') {
    const text = raw.trim();
    if (text.length === 0) {
      return ok(null);
    }
    id = /^\d+$/.test(text) ? Number(text) : NaN;
  } else {
    return fail(MANAGER_MESSAGE);
  }
  if (!Number.isSafeInteger(id) || id <= 0) {
    return fail(MANAGER_MESSAGE);
  }
  const manager = db.prepare('SELECT id FROM managers WHERE id = ?').get(id);
  return manager ? ok<number | null>(id) : fail<number | null>(MANAGER_MESSAGE);
}

// AB#1234 (story: Link an offer to an open job requisition), criteria 4 and 5: null or blank removes the link.
// Any other value must be the id of an existing requisition whose status is open. Otherwise nothing is stored.
function readRequisition(raw: unknown, db: DatabaseSync): FieldResult<number | null> {
  if (raw === undefined || raw === null) {
    return ok(null);
  }
  let id: number;
  if (typeof raw === 'number') {
    id = raw;
  } else if (typeof raw === 'string') {
    const text = raw.trim();
    if (text.length === 0) {
      return ok(null);
    }
    id = /^\d+$/.test(text) ? Number(text) : NaN;
  } else {
    return fail(REQUISITION_MESSAGE);
  }
  if (!Number.isSafeInteger(id) || id <= 0) {
    return fail(REQUISITION_MESSAGE);
  }
  const requisition = db.prepare("SELECT id FROM requisitions WHERE id = ? AND status = 'open'").get(id);
  return requisition ? ok<number | null>(id) : fail<number | null>(REQUISITION_MESSAGE);
}

// AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 4: null or blank removes the
// template. Any other value must be the id of an active template. Otherwise nothing is stored.
function readTemplate(raw: unknown, db: DatabaseSync): FieldResult<number | null> {
  if (raw === undefined || raw === null) {
    return ok(null);
  }
  let id: number;
  if (typeof raw === 'number') {
    id = raw;
  } else if (typeof raw === 'string') {
    const text = raw.trim();
    if (text.length === 0) {
      return ok(null);
    }
    id = /^\d+$/.test(text) ? Number(text) : NaN;
  } else {
    return fail(TEMPLATE_MESSAGE);
  }
  if (!Number.isSafeInteger(id) || id <= 0) {
    return fail(TEMPLATE_MESSAGE);
  }
  const template = db.prepare('SELECT id FROM templates WHERE id = ? AND active = 1').get(id);
  return template ? ok<number | null>(id) : fail<number | null>(TEMPLATE_MESSAGE);
}

// AB#1234, criteria 2 and 4: on create every field is read from the body. On save, a field missing
// from the body keeps its stored value. Errors are keyed by field name.
function resolveOffer(
  body: Record<string, unknown>,
  existing: OfferRow | undefined,
  db: DatabaseSync,
): { errors: FieldErrors; input?: OfferInput } {
  const has = (key: string) => Object.prototype.hasOwnProperty.call(body, key);
  const pick = (key: string, fallback: unknown) => (has(key) ? body[key] : fallback);

  const firstName = readName(pick('firstName', existing?.first_name), 'First name');
  const lastName = readName(pick('lastName', existing?.last_name), 'Last name');
  const email = readEmail(pick('email', existing?.email));
  const phone = readPhone(pick('phone', existing?.phone ?? null));
  const joiningDate = readJoiningDate(pick('joiningDate', existing?.joining_date ?? null), localDateString());
  const managerId = readManager(pick('managerId', existing?.manager_id ?? null), db);
  // AB#1234 (story: Link an offer to an open job requisition), criteria 4 and 5: a link already stored is kept
  // when the body does not send requisitionId, so existing drafts stay valid even if the requisition closed later.
  const requisitionId = has('requisitionId')
    ? readRequisition(body.requisitionId, db)
    : ok<number | null>(existing?.requisition_id ?? null);
  // AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 4: a template already stored is kept
  // when the body does not send templateId.
  const templateId = has('templateId')
    ? readTemplate(body.templateId, db)
    : ok<number | null>(existing?.template_id ?? null);

  const errors: FieldErrors = {};
  if (!firstName.ok) errors.firstName = firstName.message;
  if (!lastName.ok) errors.lastName = lastName.message;
  if (!email.ok) errors.email = email.message;
  if (!phone.ok) errors.phone = phone.message;
  if (!joiningDate.ok) errors.joiningDate = joiningDate.message;
  if (!managerId.ok) errors.managerId = managerId.message;
  if (!requisitionId.ok) errors.requisitionId = requisitionId.message;
  if (!templateId.ok) errors.templateId = templateId.message;

  if (
    !firstName.ok ||
    !lastName.ok ||
    !email.ok ||
    !phone.ok ||
    !joiningDate.ok ||
    !managerId.ok ||
    !requisitionId.ok ||
    !templateId.ok
  ) {
    return { errors };
  }
  return {
    errors,
    input: {
      firstName: firstName.value,
      lastName: lastName.value,
      email: email.value,
      phone: phone.value,
      joiningDate: joiningDate.value,
      managerId: managerId.value,
      requisitionId: requisitionId.value,
      templateId: templateId.value,
    },
  };
}

function requestBody(req: express.Request): Record<string, unknown> {
  const body: unknown = req.body;
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

function parseOfferId(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    return null;
  }
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function findOffer(db: DatabaseSync, id: number): OfferRow | undefined {
  return db.prepare(`${OFFER_SELECT} WHERE offers.id = ?`).get(id) as OfferRow | undefined;
}

// AB#1234 (story: Freeze and resume an offer with a reason), criterion 3: a guarded write that matched no row is re-checked
// against the current frozen flag, so an offer frozen after the initial read is answered with FROZEN, not a status error.
function isFrozenNow(db: DatabaseSync, id: number): boolean {
  const row = db.prepare('SELECT frozen FROM offers WHERE id = ?').get(id) as { frozen: number } | undefined;
  return row?.frozen === 1;
}

// AB#1234, criterion 6: emails are compared after Unicode NFC normalization and full Unicode lowercasing
// (JavaScript toLowerCase). SQLite LOWER() only folds ASCII, so the comparison is done here.
function foldEmail(email: string): string {
  return email.normalize('NFC').toLowerCase();
}

// AB#1234, criterion 6: another offer with the same email (ignoring case) is a warning, not a block.
function findDuplicateWarnings(db: DatabaseSync, email: string, offerId: number): OfferWarning[] {
  const target = foldEmail(email);
  const rows = db.prepare('SELECT id, email FROM offers WHERE id <> ? ORDER BY id').all(offerId) as {
    id: number;
    email: string;
  }[];
  return rows
    .filter((row) => foldEmail(row.email) === target)
    .map((row) => ({ code: 'DUPLICATE_EMAIL' as const, offerId: row.id }));
}

// AB#1234, criterion 4: updatedAt always moves forward, even when two saves land in the same millisecond.
function nextTimestamp(previous: string): string {
  const previousMs = Date.parse(previous);
  const nowMs = Date.now();
  return new Date(Number.isNaN(previousMs) || nowMs > previousMs ? nowMs : previousMs + 1).toISOString();
}

// Audit log story, criterion 2: the audited fields of an offer, named as in the API.
// AB#1234 (story: Link an offer to an open job requisition), criterion 7: requisitionId is audited like the other fields.
function offerSnapshot(input: OfferInput): AuditState {
  return {
    firstName: input.firstName,
    lastName: input.lastName,
    email: input.email,
    phone: input.phone,
    joiningDate: input.joiningDate,
    managerId: input.managerId,
    requisitionId: input.requisitionId,
    // AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 4: templateId is audited like the other fields.
    templateId: input.templateId,
  };
}

function rowSnapshot(row: OfferRow): AuditState {
  return {
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    phone: row.phone,
    joiningDate: row.joining_date,
    managerId: row.manager_id,
    requisitionId: row.requisition_id,
    templateId: row.template_id,
  };
}

function toOfferResponse(row: OfferRow) {
  return {
    id: row.id,
    status: row.status,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    phone: row.phone,
    joiningDate: row.joining_date,
    managerId: row.manager_id,
    requisitionId: row.requisition_id,
    // AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 4: null when no template is chosen.
    templateId: row.template_id,
    // AB#1234 (story: Link an offer to an open job requisition), criterion 4: null when no requisition is linked.
    requisition:
      row.requisition_id === null
        ? null
        : {
            id: row.requisition_id,
            number: row.requisition_number,
            jobTitle: row.requisition_job_title,
            department: row.requisition_department,
          },
    // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 4: shown on the offer page.
    reviewComment: row.review_comment,
    // AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criterion 2: null before release.
    currentVersion: row.current_version,
    // AB#1234 (story: Freeze and resume an offer with a reason), criterion 7: the frozen flag, reason and time for the banner.
    frozen: row.frozen === 1,
    frozenReason: row.frozen === 1 ? row.frozen_reason : null,
    frozenAt: row.frozen === 1 ? row.frozen_at : null,
    // AB#1234 (story: Revert an offer to draft for correction), criterion 6: the reverted marker, null unless reverted.
    revertedReason: row.reverted_reason,
    revertedAt: row.reverted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 5: the statuses in which
// the offer may be saved (PUT /api/offers/:id and PUT /api/offers/:id/compensation).
const EDITABLE_STATUSES: readonly string[] = ['draft', 'changes_requested'];

// AB#1234 (story: Record annual compensation that only permitted roles can see), criteria 2 and 5: the decrypted
// compensation, or null when none is recorded. Used only by GET /api/offers/:id, which hr_admin and approver may call.
function readCompensation(row: OfferRow, key: Buffer): Compensation | null {
  return row.compensation_encrypted === null ? null : decryptCompensation(key, row.compensation_encrypted);
}

// AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 5: the letter for an offer with
// every placeholder filled from the offer. Placeholders with no value are listed in missing.
function renderLetter(db: DatabaseSync, row: OfferRow, body: string, key: Buffer): { text: string; missing: string[] } {
  const manager =
    row.manager_id === null
      ? undefined
      : (db.prepare('SELECT name FROM managers WHERE id = ?').get(row.manager_id) as { name: string } | undefined);
  const compensation = readCompensation(row, key);
  const values: PlaceholderValues = {
    firstName: row.first_name,
    lastName: row.last_name,
    jobTitle: row.requisition_job_title,
    department: row.requisition_department,
    requisitionNumber: row.requisition_number,
    joiningDate: row.joining_date === null ? null : formatJoiningDate(row.joining_date),
    managerName: manager?.name ?? null,
    annualAmount: compensation === null ? null : formatAmount(compensation.annualAmount),
    currency: compensation === null ? null : compensation.currency,
  };
  return renderTemplate(body, values);
}

// AB#1234 (story: Submit an offer for approval, then approve it or request changes), criteria 1 to 7.
// AB#1234 (story: Release an approved offer and send the candidate a secure invitation): release is the fourth action.
type OfferAction = 'submit' | 'approve' | 'request_changes' | 'release';

interface ActionRule {
  // The only role that may perform the action (criterion 7 checks it before the status).
  role: Role;
  // Statuses the offer must be in for the action (criterion 7).
  from: readonly string[];
  to: string;
  // Criterion 6: the notification goes to this staff role. Release sends its email to the candidate instead.
  notifyRole?: 'hr_admin' | 'approver';
  event: string;
  subject: (candidateName: string) => string;
}

const ACTION_RULES: Record<OfferAction, ActionRule> = {
  submit: {
    role: 'hr_admin',
    from: ['draft', 'changes_requested'],
    to: 'pending_approval',
    notifyRole: 'approver',
    event: 'offer_submitted',
    subject: (name) => `Offer for ${name} is waiting for approval`,
  },
  approve: {
    role: 'approver',
    from: ['pending_approval'],
    to: 'approved',
    notifyRole: 'hr_admin',
    event: 'offer_approved',
    subject: (name) => `Offer for ${name} was approved`,
  },
  request_changes: {
    role: 'approver',
    from: ['pending_approval'],
    to: 'changes_requested',
    notifyRole: 'hr_admin',
    event: 'offer_changes_requested',
    subject: (name) => `Changes requested on the offer for ${name}`,
  },
  release: {
    role: 'hr_admin',
    from: ['approved'],
    to: 'released',
    event: 'offer_released',
    subject: (name) => `Offer for ${name} was released`,
  },
};

function isOfferAction(value: unknown): value is OfferAction {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ACTION_RULES, value);
}

// AB#1234 (story: Freeze and resume an offer with a reason), criteria 2, 5 and 6: freeze and resume are actions too, but
// they do not change the status. Both are hr_admin only.
type FreezeAction = 'freeze' | 'resume';
function isFreezeAction(value: unknown): value is FreezeAction {
  return value === 'freeze' || value === 'resume';
}

// AB#1234 (story: Freeze and resume an offer with a reason), criterion 2 (assumed, Q-013 open): the statuses an offer
// can be frozen in.
const FREEZABLE_STATUSES: readonly string[] = [
  'pending_approval',
  'approved',
  'released',
  'corrections_requested',
  'conditionally_accepted',
];

// AB#1234 (story: Freeze and resume an offer with a reason), criterion 2: the reason is 1 to 500 characters after trimming.
const FREEZE_REASON_MAX_LENGTH = 500;
function readFreezeReason(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const value = raw.trim();
  if (value.length === 0 || Array.from(value).length > FREEZE_REASON_MAX_LENGTH) {
    return null;
  }
  return value;
}

// AB#1234 (story: Revert an offer to draft for correction), criterion 1 (assumed, Q-013 open): the statuses an offer can be
// reverted from. Draft, pending_approval, changes_requested, accepted and declined cannot be reverted.
const REVERTIBLE_STATUSES: readonly string[] = ['approved', 'released', 'corrections_requested', 'conditionally_accepted'];

// AB#1234 (story: Revert an offer to draft for correction), criterion 1: the reason is 1 to 500 characters after trimming.
const REVERT_REASON_MAX_LENGTH = 500;
function readRevertReason(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const value = raw.trim();
  if (value.length === 0 || Array.from(value).length > REVERT_REASON_MAX_LENGTH) {
    return null;
  }
  return value;
}

// AB#1234 (story: Freeze and resume an offer with a reason), criteria 3 and 4: the body every other action, offer or
// compensation edit, invitation resend and response decision gets while the offer is frozen.
const FROZEN_BODY = { error: 'FROZEN' } as const;

// AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 4: 1 to 1000 characters
// after trimming when required. Other actions may send a comment, which is checked only for length.
const COMMENT_MAX_LENGTH = 1000;
function readComment(raw: unknown, required: boolean): FieldResult<string | null> {
  if (raw === undefined || raw === null) {
    return required ? fail<string | null>('Comment is required') : ok<string | null>(null);
  }
  if (typeof raw !== 'string') {
    return fail<string | null>('Comment must be text');
  }
  const value = raw.trim();
  if (value.length === 0) {
    return required ? fail<string | null>('Comment is required') : ok<string | null>(null);
  }
  if (Array.from(value).length > COMMENT_MAX_LENGTH) {
    return fail<string | null>(`Comment must be at most ${COMMENT_MAX_LENGTH} characters`);
  }
  return ok<string | null>(value);
}

// AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 2: the items a submit
// needs, named by the field keys the offer API uses in errors. "compensation" is the recorded compensation, and "letter"
// is listed when the preview of the chosen template has missing values.
function missingForSubmit(db: DatabaseSync, row: OfferRow, key: Buffer): string[] {
  const missing: string[] = [];
  if (row.first_name.trim().length === 0) missing.push('firstName');
  if (row.last_name.trim().length === 0) missing.push('lastName');
  if (row.email.trim().length === 0) missing.push('email');
  if (row.phone === null || row.phone.trim().length === 0) missing.push('phone');
  if (row.requisition_id === null) missing.push('requisitionId');
  if (row.joining_date === null) missing.push('joiningDate');
  if (row.manager_id === null) missing.push('managerId');
  if (row.compensation_encrypted === null) missing.push('compensation');
  // Only an active template can be sent; an inactive one counts as no template.
  const template =
    row.template_id === null
      ? undefined
      : (db.prepare('SELECT body, active FROM templates WHERE id = ?').get(row.template_id) as
          | { body: string; active: number }
          | undefined);
  if (!template || template.active !== 1) {
    missing.push('templateId');
  } else if (renderLetter(db, row, template.body, key).missing.length > 0) {
    missing.push('letter');
  }
  return missing;
}

// AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criteria 1, 2, 4 and 5.
// Runs inside the caller's transaction: the status change, the new current version, the invitation, its queued email
// and the audit entry are stored together or not at all. The guarded UPDATE means only one of two concurrent releases
// succeeds. Returns the new version number, or null when the offer is no longer approved.
function releaseInTransaction(
  db: DatabaseSync,
  existing: OfferRow,
  actor: Role,
  key: Buffer,
  settings: InvitationSettings,
): number | null {
  const id = existing.id;
  const now = new Date();
  const releasedAt = now.toISOString();
  const result = db
    .prepare("UPDATE offers SET status = 'released', updated_at = ? WHERE id = ? AND status = 'approved' AND frozen = 0")
    .run(nextTimestamp(existing.updated_at), id);
  if (Number(result.changes) !== 1) {
    return null;
  }
  // missingForSubmit has already checked that an active template is chosen and that its letter has no missing values.
  const template =
    existing.template_id === null
      ? undefined
      : (db.prepare('SELECT body FROM templates WHERE id = ?').get(existing.template_id) as { body: string } | undefined);
  if (!template) {
    throw new Error(`Offer ${id} has no template to release`);
  }
  const letterText = renderLetter(db, existing, template.body, key).text;
  const manager =
    existing.manager_id === null
      ? undefined
      : (db.prepare('SELECT name FROM managers WHERE id = ?').get(existing.manager_id) as { name: string } | undefined);

  // Criterion 1: version n is current; the earlier current version becomes superseded. Its terms never change.
  const versionNumber = (
    db.prepare('SELECT COALESCE(MAX(version_number), 0) + 1 AS next FROM offer_versions WHERE offer_id = ?').get(id) as {
      next: number;
    }
  ).next;
  db.prepare("UPDATE offer_versions SET status = 'superseded' WHERE offer_id = ? AND status = 'current'").run(id);
  const inserted = db
    .prepare(
      `INSERT INTO offer_versions (offer_id, version_number, status, first_name, last_name, job_title, department,
         requisition_number, joining_date, manager_name, compensation_encrypted, letter_text, released_at)
       VALUES (?, ?, 'current', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      versionNumber,
      existing.first_name,
      existing.last_name,
      existing.requisition_job_title,
      existing.requisition_department,
      existing.requisition_number,
      existing.joining_date,
      manager?.name ?? null,
      existing.compensation_encrypted,
      letterText,
      releasedAt,
    );
  const versionId = Number(inserted.lastInsertRowid);

  // AB#1234 (story: Candidate signs in securely from the invitation link), criterion 4: earlier unused invitations are
  // replaced by the new release, so their links get the invalid-link page.
  db.prepare('UPDATE invitations SET replaced_at = ? WHERE offer_id = ? AND used_at IS NULL AND replaced_at IS NULL').run(
    releasedAt,
    id,
  );
  // Criteria 2 and 3: the token is random, only its hash is stored, and the link goes only into the queued email.
  const { token, tokenHash } = createInvitationToken();
  const notificationId = queueInvitationNotification(db, {
    recipientValue: existing.email,
    event: INVITATION_EVENT,
    subject: INVITATION_SUBJECT,
    body: invitationBody(existing.first_name, invitationLink(settings, token), settings),
  });
  db.prepare(
    `INSERT INTO invitations (offer_id, version_id, token_hash, expires_at, used_at, replaced_at, notification_id, created_at)
     VALUES (?, ?, ?, ?, NULL, NULL, ?, ?)`,
  ).run(id, versionId, tokenHash, invitationExpiry(settings, now), notificationId, releasedAt);

  // Criterion 2: one audit entry with the version number. It holds no token and no compensation.
  addAuditEntry(db, {
    entityType: 'offer',
    entityId: id,
    action: 'status_changed',
    actor,
    offerVersion: versionNumber,
    before: { status: 'approved' },
    after: { status: 'released', version: versionNumber },
  });
  return versionNumber;
}

export function registerOfferRoutes(
  app: express.Express,
  db: DatabaseSync,
  compensationKey: Buffer,
  invitationSettings: InvitationSettings,
): void {
  // AB#1234, criterion 7: managers for the manager select list.
  registerStaffRoute(app, 'GET', '/api/managers', (_req, res) => {
    const items = db.prepare('SELECT id, name, email FROM managers ORDER BY id').all();
    res.status(200).json({ items });
  });

  // AB#1234, criterion 5: most recently updated first.
  registerStaffRoute(app, 'GET', '/api/offers', (_req, res) => {
    const rows = db.prepare(`${OFFER_SELECT} ORDER BY offers.updated_at DESC, offers.id DESC`).all() as unknown as OfferRow[];
    res.status(200).json({ items: rows.map(toOfferResponse) });
  });

  registerStaffRoute(app, 'GET', '/api/offers/:id', (req, res) => {
    const id = parseOfferId(req.params.id);
    const row = id === null ? undefined : findOffer(db, id);
    if (!row) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    // AB#1234 (story: Record annual compensation that only permitted roles can see), criterion 5: included for
    // hr_admin and approver only (sys_admin cannot reach this route). The list endpoint never includes it.
    // AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criterion 8: the delivery status
    // of the latest invitation's email, or null before release.
    // AB#1234 (story: Candidate accepts the current offer version), criterion 6: the candidate's latest accept response, or null.
    res.status(200).json({
      ...toOfferResponse(row),
      compensation: readCompensation(row, compensationKey),
      invitationStatus: readInvitationStatus(db, row.id),
      candidateResponse: readLatestAcceptance(db, row.id),
      // AB#1234 (story: Candidate declines the offer with a reason), criterion 6: the candidate's latest decline, or null.
      candidateDecline: readLatestDecline(db, row.id),
      // AB#1234 (story: Candidate requests corrections or accepts with conditions), criterion 7: the candidate's latest
      // request (corrections or conditional acceptance), or null.
      candidateRequest: readLatestCandidateRequest(db, row.id),
      // AB#1234 (story: HR Admin decides on a candidate request and revises or keeps the offer), criterion 7: every request
      // of the offer, newest first, with HR's decision on each (null until decided).
      candidateRequests: listCandidateRequests(db, row.id),
    });
  });

  // AB#1234 (story: Show a lifecycle tracker on each offer), criteria 1 and 6: the stages with their state, the frozen and
  // reverted markers (reason and time, or null) and the status change events, newest first. No compensation is included.
  registerStaffRoute(app, 'GET', '/api/offers/:id/timeline', (req, res) => {
    const id = parseOfferId(req.params.id);
    const row = id === null ? undefined : findOffer(db, id);
    if (id === null || !row) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    // Criterion 1: only status change entries of the audit log are listed; only action, actor and time are returned.
    const events = listAuditEntries(db, 'offer', id)
      .filter((entry) => entry.action === 'status_changed')
      .map((entry) => ({ action: entry.action, actor: entry.actor, time: entry.occurredAt }));
    res.status(200).json({
      status: row.status,
      // Criteria 1 and 2: stages with done, current or upcoming.
      stages: buildTimelineStages(row.status),
      // Criterion 1: the frozen and reverted markers, null when not set.
      frozen: row.frozen === 1 ? { reason: row.frozen_reason, time: row.frozen_at } : null,
      reverted: row.reverted_at === null ? null : { reason: row.reverted_reason, time: row.reverted_at },
      events,
    });
  });

  // AB#1234, criterion 2: a new offer always starts in status draft.
  registerStaffRoute(app, 'POST', '/api/offers', (req, res) => {
    const { errors, input } = resolveOffer(requestBody(req), undefined, db);
    if (!input) {
      res.status(400).json({ error: 'VALIDATION', errors });
      return;
    }
    const now = new Date().toISOString();
    let id: number;
    try {
      // AB#1234 audit log story, criterion 2: the new offer and its audit entry are stored in one transaction.
      id = runInTransaction(db, () => {
        const result = db
          .prepare(
            `INSERT INTO offers (status, first_name, last_name, email, phone, joining_date, manager_id, requisition_id, template_id, created_at, updated_at)
             VALUES ('draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            input.firstName,
            input.lastName,
            input.email,
            input.phone,
            input.joiningDate,
            input.managerId,
            input.requisitionId,
            input.templateId,
            now,
            now,
          );
        const newId = Number(result.lastInsertRowid);
        addAuditEntry(db, {
          entityType: 'offer',
          entityId: newId,
          action: 'created',
          actor: res.locals.role as Role,
          offerVersion: null,
          before: null,
          after: offerSnapshot(input),
        });
        return newId;
      });
    } catch (err) {
      // Audit log story, criterion 3: a failed audit write rolls the offer change back and returns 500.
      console.error('Offer create failed and was rolled back:', err);
      res.status(500).json({ error: 'INTERNAL' });
      return;
    }
    const row = findOffer(db, id) as OfferRow;
    res.status(201).json({ ...toOfferResponse(row), warnings: findDuplicateWarnings(db, row.email, id) });
  });

  // AB#1234, criterion 4: only a draft can be saved. The same row is updated; no new offer is created.
  registerStaffRoute(app, 'PUT', '/api/offers/:id', (req, res) => {
    const id = parseOfferId(req.params.id);
    const existing = id === null ? undefined : findOffer(db, id);
    if (id === null || !existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    // AB#1234 (story: Freeze and resume an offer with a reason), criterion 3: a frozen offer cannot be edited.
    if (existing.frozen === 1) {
      res.status(409).json(FROZEN_BODY);
      return;
    }
    if (!EDITABLE_STATUSES.includes(existing.status)) {
      res.status(409).json({ error: 'NOT_DRAFT', status: existing.status });
      return;
    }
    const { errors, input } = resolveOffer(requestBody(req), existing, db);
    if (!input) {
      res.status(400).json({ error: 'VALIDATION', errors });
      return;
    }
    const updatedAt = nextTimestamp(existing.updated_at);
    let saved: boolean;
    try {
      // AB#1234 audit log story, criterion 2: the update and its audit entry are stored in one transaction.
      saved = runInTransaction(db, () => {
        // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 5: the status guard
        // means an offer that left draft or changes_requested after the check above is not written.
        const result = db
          .prepare(
            `UPDATE offers
           SET first_name = ?, last_name = ?, email = ?, phone = ?, joining_date = ?, manager_id = ?, requisition_id = ?, template_id = ?, updated_at = ?
           WHERE id = ? AND status IN ('draft', 'changes_requested') AND frozen = 0`,
          )
          .run(
            input.firstName,
            input.lastName,
            input.email,
            input.phone,
            input.joiningDate,
            input.managerId,
            input.requisitionId,
            input.templateId,
            updatedAt,
            id,
          );
        if (Number(result.changes) !== 1) {
          return false;
        }
        // Audit log story, criterion 4: a save that changes no field writes no audit entry.
        addAuditEntry(db, {
          entityType: 'offer',
          entityId: id,
          action: 'updated',
          actor: res.locals.role as Role,
          offerVersion: null,
          before: rowSnapshot(existing),
          after: offerSnapshot(input),
        });
        return true;
      });
    } catch (err) {
      // Audit log story, criterion 3: a failed audit write rolls the offer change back and returns 500.
      console.error('Offer save failed and was rolled back:', err);
      res.status(500).json({ error: 'INTERNAL' });
      return;
    }
    if (!saved) {
      if (isFrozenNow(db, id)) {
        res.status(409).json(FROZEN_BODY);
        return;
      }
      const current = findOffer(db, id);
      res.status(409).json({ error: 'NOT_DRAFT', status: current?.status ?? existing.status });
      return;
    }
    const row = findOffer(db, id) as OfferRow;
    res.status(200).json({ ...toOfferResponse(row), warnings: findDuplicateWarnings(db, row.email, id) });
  });

  // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 8: the offers waiting
  // for approval, oldest first. Only approver may call it (permission map).
  registerStaffRoute(app, 'GET', '/api/approvals', (_req, res) => {
    const rows = db
      .prepare(`${OFFER_SELECT} WHERE offers.status = 'pending_approval' ORDER BY offers.updated_at ASC, offers.id ASC`)
      .all() as unknown as OfferRow[];
    res.status(200).json({ items: rows.map(toOfferResponse) });
  });

  // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criteria 1 to 7.
  // Checks run in this order: unknown action (400), role (403), status (409), comment (400), required data (400
  // INCOMPLETE), joining date (409). The status change, its audit entry and its notification share one transaction.
  registerStaffRoute(app, 'POST', '/api/offers/:id/actions', (req, res) => {
    const role = res.locals.role as Role;
    const id = parseOfferId(req.params.id);
    const existing = id === null ? undefined : findOffer(db, id);
    if (id === null || !existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const body = requestBody(req);
    const action: unknown = body.action;
    // AB#1234 (story: Freeze and resume an offer with a reason), criteria 2, 5 and 6: freeze and resume are hr_admin only
    // (approver and sys_admin get 403). They change the frozen flag, not the status, and never notify the candidate.
    if (isFreezeAction(action)) {
      if (role !== 'hr_admin') {
        res.status(403).json({ error: 'FORBIDDEN' });
        return;
      }
      const frozen = existing.frozen === 1;
      // Criterion 2: freeze needs an eligible status and an offer that is not frozen yet.
      if (action === 'freeze' && (frozen || !FREEZABLE_STATUSES.includes(existing.status))) {
        res.status(409).json({ error: 'NOT_ALLOWED', status: existing.status });
        return;
      }
      // Criterion 5: resume needs a frozen offer.
      if (action === 'resume' && !frozen) {
        res.status(409).json({ error: 'NOT_FROZEN' });
        return;
      }
      let reason: string | null = null;
      if (action === 'freeze') {
        reason = readFreezeReason(body.reason);
        if (reason === null) {
          res.status(400).json({
            error: 'VALIDATION',
            errors: { reason: `Enter a reason of 1 to ${FREEZE_REASON_MAX_LENGTH} characters` },
          });
          return;
        }
      }
      const freezeNowIso = new Date().toISOString();
      const freezeUpdatedAt = nextTimestamp(existing.updated_at);
      let frozenChanged: boolean;
      try {
        // AB#1234 (story: Freeze and resume an offer with a reason), criteria 2 and 5: the flag change and its audit entry
        // are stored in one transaction. The guards mean a change made by another request in the meantime is not overwritten.
        frozenChanged = runInTransaction(db, () => {
          const result =
            action === 'freeze'
              ? db
                  .prepare(
                    'UPDATE offers SET frozen = 1, frozen_reason = ?, frozen_at = ?, updated_at = ? WHERE id = ? AND frozen = 0 AND status = ?',
                  )
                  .run(reason, freezeNowIso, freezeUpdatedAt, id, existing.status)
              : db
                  .prepare(
                    'UPDATE offers SET frozen = 0, frozen_reason = NULL, frozen_at = NULL, updated_at = ? WHERE id = ? AND frozen = 1',
                  )
                  .run(freezeUpdatedAt, id);
          if (Number(result.changes) !== 1) {
            return false;
          }
          // Criterion 2 and 5: the audit entry names the reason when the offer is frozen; the status is not in it.
          addAuditEntry(db, {
            entityType: 'offer',
            entityId: id,
            action: 'updated',
            actor: role,
            offerVersion: null,
            before: action === 'freeze' ? { frozen: 'no', frozenReason: null } : { frozen: 'yes', frozenReason: existing.frozen_reason },
            after: action === 'freeze' ? { frozen: 'yes', frozenReason: reason } : { frozen: 'no', frozenReason: null },
          });
          return true;
        });
      } catch (err) {
        console.error('Offer freeze change failed and was rolled back:', err);
        res.status(500).json({ error: 'INTERNAL' });
        return;
      }
      if (!frozenChanged) {
        // AB#1234 (story: Freeze and resume an offer with a reason), criterion 3: a status change made by another request
        // is re-checked here; an offer that is frozen now answers resume-or-freeze with 409 as usual.
        const current = findOffer(db, id);
        res.status(409).json({ error: 'NOT_ALLOWED', status: current?.status ?? existing.status });
        return;
      }
      const frozenRow = findOffer(db, id) as OfferRow;
      res.status(200).json(toOfferResponse(frozenRow));
      return;
    }
    // AB#1234 (story: Revert an offer to draft for correction), criteria 1 to 6: hr_admin reverts an approved, released,
    // corrections_requested or conditionally_accepted offer to draft with a reason. Checks run in this order: role (403),
    // declined (409), frozen (409 FROZEN), status (409), reason (400). The status, the reverted marker, the superseded current
    // version, the replaced invitations, the audit entry and the candidate notice share one transaction.
    if (action === 'revert') {
      // AB#1234 (story: Revert an offer to draft for correction), criterion 6: approver and sys_admin get 403 whatever the status.
      if (role !== 'hr_admin') {
        res.status(403).json({ error: 'FORBIDDEN' });
        return;
      }
      if (existing.status === 'declined') {
        res.status(409).json({ error: 'NOT_ALLOWED', status: existing.status });
        return;
      }
      if (existing.frozen === 1) {
        res.status(409).json(FROZEN_BODY);
        return;
      }
      const revertFrom = existing.status;
      if (!REVERTIBLE_STATUSES.includes(revertFrom)) {
        res.status(409).json({ error: 'NOT_ALLOWED', status: revertFrom });
        return;
      }
      const revertReason = readRevertReason(body.reason);
      if (revertReason === null) {
        res.status(400).json({
          error: 'VALIDATION',
          errors: { reason: `Enter a reason of 1 to ${REVERT_REASON_MAX_LENGTH} characters` },
        });
        return;
      }
      const revertNowIso = new Date().toISOString();
      const revertUpdatedAt = nextTimestamp(existing.updated_at);
      const candidateEmail = existing.email;
      const candidateFirstName = existing.first_name;
      let reverted: boolean;
      try {
        reverted = runInTransaction(db, () => {
          // The guard means a change made by another request in the meantime is not overwritten.
          const result = db
            .prepare(
              "UPDATE offers SET status = 'draft', reverted_reason = ?, reverted_at = ?, updated_at = ? WHERE id = ? AND status = ? AND frozen = 0",
            )
            .run(revertReason, revertNowIso, revertUpdatedAt, id, revertFrom);
          if (Number(result.changes) !== 1) {
            return false;
          }
          // Criterion 2 (assumed, Q-016 open): an offer that had been released has versions; its current version is superseded
          // so the candidate sees it read-only, and every unused invitation is replaced so its link stops working.
          const versionCount = (
            db.prepare('SELECT COUNT(*) AS count FROM offer_versions WHERE offer_id = ?').get(id) as { count: number }
          ).count;
          db.prepare("UPDATE offer_versions SET status = 'superseded' WHERE offer_id = ? AND status = 'current'").run(id);
          db.prepare('UPDATE invitations SET replaced_at = ? WHERE offer_id = ? AND used_at IS NULL AND replaced_at IS NULL').run(
            revertNowIso,
            id,
          );
          addAuditEntry(db, {
            entityType: 'offer',
            entityId: id,
            action: 'status_changed',
            actor: role,
            offerVersion: null,
            before: { status: revertFrom, revertReason: existing.reverted_reason },
            // The status before and after are audited with the reason.
            after: { status: 'draft', revertReason: revertReason },
          });
          // Criterion 3 (assumed, Q-016 open): only a candidate whose offer had been released is told. The message has no terms.
          if (versionCount > 0) {
            queueInvitationNotification(db, {
              recipientValue: candidateEmail,
              event: 'offer_being_revised',
              subject: 'Your offer is being revised',
              body: `Hello ${candidateFirstName},\n\nYour offer is being revised. You will receive a new invitation when the revised offer is released.`,
            });
          }
          return true;
        });
      } catch (err) {
        console.error('Offer revert failed and was rolled back:', err);
        res.status(500).json({ error: 'INTERNAL' });
        return;
      }
      if (!reverted) {
        if (isFrozenNow(db, id)) {
          res.status(409).json(FROZEN_BODY);
          return;
        }
        const current = findOffer(db, id);
        res.status(409).json({ error: 'NOT_ALLOWED', status: current?.status ?? revertFrom });
        return;
      }
      const revertedRow = findOffer(db, id) as OfferRow;
      res.status(200).json(toOfferResponse(revertedRow));
      return;
    }
    if (!isOfferAction(action)) {
      res.status(400).json({ error: 'UNKNOWN_ACTION' });
      return;
    }
    // AB#1234 (story: Candidate declines the offer with a reason), criterion 4: a declined offer is final, so any action
    // gets 409 before the role check and nothing changes.
    if (existing.status === 'declined') {
      res.status(409).json({ error: 'NOT_ALLOWED', status: existing.status });
      return;
    }
    // AB#1234 (story: Freeze and resume an offer with a reason), criterion 3: a frozen offer takes no other action, so the
    // FROZEN check runs before the role check; any role gets 409 FROZEN and nothing changes.
    if (existing.frozen === 1) {
      res.status(409).json(FROZEN_BODY);
      return;
    }
    const rule = ACTION_RULES[action];
    // Criterion 7: a role that may never perform this action gets 403 whatever the status.
    if (rule.role !== role) {
      res.status(403).json({ error: 'FORBIDDEN' });
      return;
    }
    const fromStatus = existing.status;
    if (!rule.from.includes(fromStatus)) {
      res.status(409).json({ error: 'NOT_ALLOWED', status: fromStatus });
      return;
    }
    const comment = readComment(body.comment, action === 'request_changes');
    if (!comment.ok) {
      res.status(400).json({ error: 'VALIDATION', errors: { comment: comment.message } });
      return;
    }
    const commentValue = comment.value;
    if (action === 'submit') {
      // AB#1234, criterion 2: every missing item is listed; the joining date is checked only when nothing is missing.
      const missing = missingForSubmit(db, existing, compensationKey);
      if (missing.length > 0) {
        res.status(400).json({ error: 'INCOMPLETE', missing });
        return;
      }
      // AB#1234, criterion 2: the joining date must be today or later (Q-006 assumed).
      if (existing.joining_date !== null && existing.joining_date < localDateString()) {
        res.status(409).json({ error: 'JOINING_DATE_PASSED' });
        return;
      }
    }
    if (action === 'release') {
      // AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criterion 3: the joining
      // date is checked before the required data (INCOMPLETE). Nothing is changed when either check fails.
      if (existing.joining_date !== null && existing.joining_date < localDateString()) {
        res.status(409).json({ error: 'JOINING_DATE_PASSED' });
        return;
      }
      const missing = missingForSubmit(db, existing, compensationKey);
      if (missing.length > 0) {
        res.status(400).json({ error: 'INCOMPLETE', missing });
        return;
      }
      let versionNumber: number | null;
      try {
        // AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criteria 1, 2 and 4.
        versionNumber = runInTransaction(db, () => releaseInTransaction(db, existing, role, compensationKey, invitationSettings));
      } catch (err) {
        console.error('Offer release failed and was rolled back:', err);
        res.status(500).json({ error: 'INTERNAL' });
        return;
      }
      if (versionNumber === null) {
        if (isFrozenNow(db, id)) {
          res.status(409).json(FROZEN_BODY);
          return;
        }
        const current = findOffer(db, id);
        res.status(409).json({ error: 'NOT_ALLOWED', status: current?.status ?? fromStatus });
        return;
      }
      const row = findOffer(db, id) as OfferRow;
      res.status(200).json({ ...toOfferResponse(row), invitationStatus: readInvitationStatus(db, id) });
      return;
    }
    const candidateName = `${existing.first_name} ${existing.last_name}`;
    const updatedAt = nextTimestamp(existing.updated_at);
    // Notification fields: only the allowlisted, non-compensation values (see notifications.ts).
    const notificationFields: Record<string, string> = {
      candidate_name: candidateName,
      offer_id: String(id),
      offer_status: rule.to,
    };
    if (existing.requisition_job_title) {
      notificationFields.requisition_title = existing.requisition_job_title;
    }
    if (existing.joining_date) {
      notificationFields.start_date = existing.joining_date;
    }
    let changed: boolean;
    try {
      // AB#1234, criterion 5: the status, its audit entry and its notification are written in one transaction.
      changed = runInTransaction(db, () => {
        // The status guard means a change made by another request in the meantime is not overwritten.
        // AB#1234 (story: Revert an offer to draft for correction), criterion 5: the next submit clears the reverted marker.
        // The extra clause is a fixed string, never built from input.
        const clearRevertSql = action === 'submit' ? ', reverted_reason = NULL, reverted_at = NULL' : '';
        const result = db
          .prepare(
            `UPDATE offers SET status = ?, review_comment = ?, updated_at = ?${clearRevertSql} WHERE id = ? AND status = ? AND frozen = 0`,
          )
          .run(rule.to, commentValue, updatedAt, id, fromStatus);
        if (Number(result.changes) !== 1) {
          return false;
        }
        addAuditEntry(db, {
          entityType: 'offer',
          entityId: id,
          action: 'status_changed',
          actor: role,
          offerVersion: null,
          // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 4: the prior comment.
          before: { status: fromStatus, comment: existing.review_comment },
          after: { status: rule.to, comment: commentValue },
        });
        if (rule.notifyRole !== undefined) {
          queueNotification(db, {
            recipientType: 'staff_role',
            recipientValue: rule.notifyRole,
            event: rule.event,
            subject: rule.subject(candidateName),
            fields: notificationFields,
          });
        }
        return true;
      });
    } catch (err) {
      console.error('Offer action failed and was rolled back:', err);
      res.status(500).json({ error: 'INTERNAL' });
      return;
    }
    if (!changed) {
      // AB#1234 (story: Freeze and resume an offer with a reason), criterion 3: frozen after the initial read is FROZEN.
      if (isFrozenNow(db, id)) {
        res.status(409).json(FROZEN_BODY);
        return;
      }
      const current = findOffer(db, id);
      res.status(409).json({ error: 'NOT_ALLOWED', status: current?.status ?? fromStatus });
      return;
    }
    const row = findOffer(db, id) as OfferRow;
    res.status(200).json(toOfferResponse(row));
  });

  // AB#1234 (story: Record annual compensation that only permitted roles can see), criteria 2 to 5 and 8.
  // hr_admin only (enforced by the route map; approver gets 403 before this runs). Only a draft can change.
  // The value is stored encrypted and the audit entry holds neither the amount nor the currency.
  registerStaffRoute(app, 'PUT', '/api/offers/:id/compensation', (req, res) => {
    const id = parseOfferId(req.params.id);
    const existing = id === null ? undefined : findOffer(db, id);
    if (id === null || !existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    // AB#1234 (story: Freeze and resume an offer with a reason), criterion 3: a frozen offer's compensation cannot be edited.
    if (existing.frozen === 1) {
      res.status(409).json(FROZEN_BODY);
      return;
    }
    if (!EDITABLE_STATUSES.includes(existing.status)) {
      res.status(409).json({ error: 'NOT_DRAFT', status: existing.status });
      return;
    }
    const { errors, value } = validateCompensation(requestBody(req));
    if (!value) {
      res.status(400).json({ error: 'VALIDATION', errors });
      return;
    }
    const encrypted = encryptCompensation(compensationKey, value);
    let saved: boolean;
    try {
      // AB#1234, criterion 8: the stored value and its audit entry are written in one transaction.
      saved = runInTransaction(db, () => {
        // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 5: the status guard
        // means compensation is not written to an offer that is no longer editable.
        const result = db
          .prepare(
            "UPDATE offers SET compensation_encrypted = ? WHERE id = ? AND status IN ('draft', 'changes_requested') AND frozen = 0",
          )
          .run(encrypted, id);
        if (Number(result.changes) !== 1) {
          return false;
        }
        addAuditEntry(db, {
          entityType: 'offer',
          entityId: id,
          action: 'compensation_updated',
          actor: res.locals.role as Role,
          offerVersion: null,
          before: null,
          after: { compensation: 'set' },
        });
        return true;
      });
    } catch (err) {
      console.error('Compensation save failed and was rolled back:', err);
      res.status(500).json({ error: 'INTERNAL' });
      return;
    }
    if (!saved) {
      if (isFrozenNow(db, id)) {
        res.status(409).json(FROZEN_BODY);
        return;
      }
      const current = findOffer(db, id);
      res.status(409).json({ error: 'NOT_DRAFT', status: current?.status ?? existing.status });
      return;
    }
    res.status(200).json({ id, compensation: value });
  });

  // AB#1234 (story: Maintain offer letter templates and preview the letter), criteria 5 and 6: hr_admin and approver.
  // Every placeholder is filled from the offer; placeholders with no value are listed in missing.
  registerStaffRoute(app, 'GET', '/api/offers/:id/preview', (req, res) => {
    const id = parseOfferId(req.params.id);
    const row = id === null ? undefined : findOffer(db, id);
    if (!row) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const template =
      row.template_id === null
        ? undefined
        : (db.prepare('SELECT body FROM templates WHERE id = ?').get(row.template_id) as { body: string } | undefined);
    if (!template) {
      res.status(409).json({ error: 'NO_TEMPLATE' });
      return;
    }
    const { text, missing } = renderLetter(db, row, template.body, compensationKey);
    res.status(200).json({ text, missing });
  });

  // AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criterion 6: hr_admin and
  // approver read the versions, newest first, with their terms (including compensation) and letter text.
  registerStaffRoute(app, 'GET', '/api/offers/:id/versions', (req, res) => {
    const id = parseOfferId(req.params.id);
    const row = id === null ? undefined : findOffer(db, id);
    if (!row) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    res.status(200).json({ items: listOfferVersions(db, row.id, compensationKey) });
  });

  // AB#1234 (story: Download each released offer version as a PDF), criteria 1 and 4: hr_admin and approver download one
  // version. The PDF is built from that version's stored snapshot. An unknown offer, or a version number that does not
  // belong to the offer, is 404; sys_admin is refused by the route map (403) before this runs.
  registerStaffRoute(app, 'GET', '/api/offers/:id/versions/:n/pdf', async (req, res) => {
    const id = parseOfferId(req.params.id);
    const versionNumber = parseOfferId(req.params.n);
    const row = id === null ? undefined : findOffer(db, id);
    const version = row && versionNumber !== null ? readOfferVersion(db, row.id, versionNumber, compensationKey) : null;
    if (!row || versionNumber === null || !version) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    try {
      const pdf = await renderOfferVersionPdf(version);
      res
        .status(200)
        .set({
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="offer-${row.id}-v${versionNumber}.pdf"`,
        })
        .send(pdf);
    } catch (err) {
      console.error('Offer version PDF failed:', err);
      res.status(500).json({ error: 'INTERNAL' });
    }
  });

  // AB#1234 (story: Candidate signs in securely from the invitation link), criteria 6 and 7: hr_admin sends a new invitation
  // for an offer with a current version. Earlier unused invitations are replaced, so their links get the invalid-link page.
  // The new invitation, its queued email, the replacement and the audit entry are stored in one transaction.
  registerStaffRoute(app, 'POST', '/api/offers/:id/invitation', (req, res) => {
    const role = res.locals.role as Role;
    const id = parseOfferId(req.params.id);
    const existing = id === null ? undefined : findOffer(db, id);
    if (id === null || !existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    // AB#1234 (story: Candidate declines the offer with a reason), criterion 4: a declined offer gets no new invitation.
    if (existing.status === 'declined') {
      res.status(409).json({ error: 'NOT_ALLOWED', status: existing.status });
      return;
    }
    // AB#1234 (story: Freeze and resume an offer with a reason), criterion 3: a frozen offer gets no new invitation.
    if (existing.frozen === 1) {
      res.status(409).json(FROZEN_BODY);
      return;
    }
    if (existing.current_version === null) {
      res.status(409).json({ error: 'NOT_RELEASED' });
      return;
    }
    let sent: boolean;
    try {
      sent = runInTransaction(db, () => {
        const current = db
          .prepare("SELECT id, version_number FROM offer_versions WHERE offer_id = ? AND status = 'current'")
          .get(id) as unknown as { id: number; version_number: number } | undefined;
        if (!current) {
          return false;
        }
        const now = new Date();
        const nowIso = now.toISOString();
        db.prepare('UPDATE invitations SET replaced_at = ? WHERE offer_id = ? AND used_at IS NULL AND replaced_at IS NULL').run(
          nowIso,
          id,
        );
        // Criterion 6 (assumed, Q-036 open): a random token; only its hash is stored and the link goes only into the email.
        const { token, tokenHash } = createInvitationToken();
        const notificationId = queueInvitationNotification(db, {
          recipientValue: existing.email,
          event: INVITATION_EVENT,
          subject: INVITATION_SUBJECT,
          body: invitationBody(existing.first_name, invitationLink(invitationSettings, token), invitationSettings),
        });
        db.prepare(
          `INSERT INTO invitations (offer_id, version_id, token_hash, expires_at, used_at, replaced_at, notification_id, created_at)
           VALUES (?, ?, ?, ?, NULL, NULL, ?, ?)`,
        ).run(id, current.id, tokenHash, invitationExpiry(invitationSettings, now), notificationId, nowIso);
        addAuditEntry(db, {
          entityType: 'offer',
          entityId: id,
          action: 'invitation_sent',
          actor: role,
          offerVersion: current.version_number,
          before: null,
          after: { invitation: 'new' },
        });
        return true;
      });
    } catch (err) {
      console.error('Invitation resend failed and was rolled back:', err);
      res.status(500).json({ error: 'INTERNAL' });
      return;
    }
    if (!sent) {
      if (isFrozenNow(db, id)) {
        res.status(409).json(FROZEN_BODY);
        return;
      }
      res.status(409).json({ error: 'NOT_RELEASED' });
      return;
    }
    const row = findOffer(db, id) as OfferRow;
    res.status(201).json({ ...toOfferResponse(row), invitationStatus: readInvitationStatus(db, id) });
  });

  // AB#1234 (story: HR Admin decides on a candidate request and revises or keeps the offer), criteria 1 to 6.
  // Checks run in this order: ids (404), body (400), offer status (409 NOT_ALLOWED), latest request (409 NOT_LATEST).
  // The status change, the superseded version (revise only), the decision, its audit entry and the candidate's
  // notification share one transaction. Nothing is saved when a check fails.
  type DecisionKind = 'revise' | 'keep';
  // Criterion 4: the offer status each decision leads to. Only HR moves it; a conditional acceptance is never accepted here.
  const DECISION_STATUS: Record<DecisionKind, string> = { revise: 'draft', keep: 'released' };
  // Criterion 1: the offer statuses in which a candidate request awaits HR's decision.
  const PENDING_REQUEST_STATUSES: readonly string[] = ['corrections_requested', 'conditionally_accepted'];
  // Criterion 1: the note is 1 to 1000 characters after trimming.
  const DECISION_NOTE_MAX_LENGTH = 1000;

  registerStaffRoute(app, 'POST', '/api/offers/:id/responses/:responseId/decision', (req, res) => {
    const role = res.locals.role as Role;
    const id = parseOfferId(req.params.id);
    const responseId = parseOfferId(req.params.responseId);
    const existing = id === null ? undefined : findOffer(db, id);
    // A response that belongs to another offer is not found.
    const response =
      id === null || responseId === null
        ? undefined
        : (db
            .prepare('SELECT version_number FROM offer_responses WHERE id = ? AND offer_id = ?')
            .get(responseId, id) as unknown as { version_number: number } | undefined);
    if (id === null || responseId === null || !existing || !response) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    // AB#1234 (story: Freeze and resume an offer with a reason), criterion 3: a frozen offer takes no response decision.
    if (existing.frozen === 1) {
      res.status(409).json(FROZEN_BODY);
      return;
    }

    const body = requestBody(req);
    const rawDecision = body.decision;
    const decision: DecisionKind | null = rawDecision === 'revise' || rawDecision === 'keep' ? rawDecision : null;
    const note = readDecisionNote(body.note, DECISION_NOTE_MAX_LENGTH);
    const errors: FieldErrors = {};
    if (decision === null) {
      errors.decision = 'Choose revise or keep';
    }
    if (note === null) {
      errors.note = `Enter a note of 1 to ${DECISION_NOTE_MAX_LENGTH} characters`;
    }
    if (decision === null || note === null) {
      res.status(400).json({ error: 'VALIDATION', errors });
      return;
    }

    if (!PENDING_REQUEST_STATUSES.includes(existing.status)) {
      res.status(409).json({ error: 'NOT_ALLOWED', status: existing.status });
      return;
    }
    const latest = db
      .prepare('SELECT id FROM offer_responses WHERE offer_id = ? ORDER BY id DESC LIMIT 1')
      .get(id) as unknown as { id: number } | undefined;
    if (!latest || latest.id !== responseId) {
      res.status(409).json({ error: 'NOT_LATEST' });
      return;
    }

    const toStatus = DECISION_STATUS[decision];
    const nowIso = new Date().toISOString();
    const updatedAt = nextTimestamp(existing.updated_at);
    let saved: boolean;
    try {
      // AB#1234 (story: HR Admin decides on a candidate request and revises or keeps the offer), criteria 2 to 5.
      saved = runInTransaction(db, () => {
        // The guard means a status change, or a newer request made in the meantime, is not overwritten.
        const result = db
          .prepare(
            `UPDATE offers SET status = ?, updated_at = ?
             WHERE id = ? AND status = ? AND frozen = 0
               AND EXISTS (SELECT 1 FROM offer_responses WHERE id = ? AND offer_id = ?)
               AND NOT EXISTS (SELECT 1 FROM offer_responses WHERE offer_id = ? AND id > ?)`,
          )
          .run(toStatus, updatedAt, id, existing.status, responseId, id, id, responseId);
        if (Number(result.changes) !== 1) {
          return false;
        }
        // Criterion 2: revise makes the current version superseded, so the candidate sees it read-only.
        if (decision === 'revise') {
          db.prepare("UPDATE offer_versions SET status = 'superseded' WHERE offer_id = ? AND status = 'current'").run(id);
        }
        db.prepare(
          `INSERT INTO offer_response_decisions (response_id, offer_id, decision, note, role, decided_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(responseId, id, decision, note, role, nowIso);
        addAuditEntry(db, {
          entityType: 'offer',
          entityId: id,
          action: 'status_changed',
          actor: role,
          offerVersion: response.version_number,
          before: { status: existing.status },
          // The note is not audited; the decision and status are.
          after: { status: toStatus, decision },
        });
        // Criteria 2 and 3: the candidate is told about the decision. The keep note is HR's text, as typed.
        if (decision === 'revise') {
          queueInvitationNotification(db, {
            recipientValue: existing.email,
            event: 'offer_being_updated',
            subject: 'Your offer is being updated',
            body: `Hello ${existing.first_name},\n\nYour offer is being updated. You will receive a new invitation when the updated offer is released.`,
          });
        } else {
          queueInvitationNotification(db, {
            recipientValue: existing.email,
            event: 'offer_request_reviewed',
            subject: 'HR reviewed your request',
            body: `HR reviewed your request: ${note}`,
          });
        }
        return true;
      });
    } catch (err) {
      console.error('Offer decision failed and was rolled back:', err);
      res.status(500).json({ error: 'INTERNAL' });
      return;
    }
    if (!saved) {
      if (isFrozenNow(db, id)) {
        res.status(409).json(FROZEN_BODY);
        return;
      }
      const current = findOffer(db, id);
      res.status(409).json({ error: 'NOT_ALLOWED', status: current?.status ?? existing.status });
      return;
    }
    const row = findOffer(db, id) as OfferRow;
    res.status(200).json({ ...toOfferResponse(row), candidateRequests: listCandidateRequests(db, id) });
  });
}

// AB#1234 (story: HR Admin decides on a candidate request and revises or keeps the offer), criterion 1: the note is
// 1 to 1000 characters after trimming. Returns the trimmed note, or null when it is missing, blank or too long.
function readDecisionNote(raw: unknown, maxLength: number): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const value = raw.trim();
  if (value.length === 0 || Array.from(value).length > maxLength) {
    return null;
  }
  return value;
}
