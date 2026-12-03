import type express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { registerStaffRoute } from './auth';
import { addAuditEntry, type AuditState } from './audit';
import { runInTransaction } from './db';
import {
  decryptCompensation,
  encryptCompensation,
  validateCompensation,
  type Compensation,
} from './compensation';
import type { Role } from './permissions';
import { formatAmount, formatJoiningDate, renderTemplate, type PlaceholderValues } from './templates';

// AB#1234 (story: HR Admin creates and saves a draft offer).

type OfferRow = {
  id: number;
  status: string;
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
    requisitions.department AS requisition_department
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
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// AB#1234 (story: Record annual compensation that only permitted roles can see), criteria 2 and 5: the decrypted
// compensation, or null when none is recorded. Used only by GET /api/offers/:id, which hr_admin and approver may call.
function readCompensation(row: OfferRow, key: Buffer): Compensation | null {
  return row.compensation_encrypted === null ? null : decryptCompensation(key, row.compensation_encrypted);
}

export function registerOfferRoutes(app: express.Express, db: DatabaseSync, compensationKey: Buffer): void {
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
    res.status(200).json({ ...toOfferResponse(row), compensation: readCompensation(row, compensationKey) });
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
    if (existing.status !== 'draft') {
      res.status(409).json({ error: 'NOT_DRAFT', status: existing.status });
      return;
    }
    const { errors, input } = resolveOffer(requestBody(req), existing, db);
    if (!input) {
      res.status(400).json({ error: 'VALIDATION', errors });
      return;
    }
    const updatedAt = nextTimestamp(existing.updated_at);
    try {
      // AB#1234 audit log story, criterion 2: the update and its audit entry are stored in one transaction.
      runInTransaction(db, () => {
        db.prepare(
          `UPDATE offers
           SET first_name = ?, last_name = ?, email = ?, phone = ?, joining_date = ?, manager_id = ?, requisition_id = ?, template_id = ?, updated_at = ?
           WHERE id = ?`,
        ).run(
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
      });
    } catch (err) {
      // Audit log story, criterion 3: a failed audit write rolls the offer change back and returns 500.
      console.error('Offer save failed and was rolled back:', err);
      res.status(500).json({ error: 'INTERNAL' });
      return;
    }
    const row = findOffer(db, id) as OfferRow;
    res.status(200).json({ ...toOfferResponse(row), warnings: findDuplicateWarnings(db, row.email, id) });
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
    if (existing.status !== 'draft') {
      res.status(409).json({ error: 'NOT_DRAFT', status: existing.status });
      return;
    }
    const { errors, value } = validateCompensation(requestBody(req));
    if (!value) {
      res.status(400).json({ error: 'VALIDATION', errors });
      return;
    }
    const encrypted = encryptCompensation(compensationKey, value);
    try {
      // AB#1234, criterion 8: the stored value and its audit entry are written in one transaction.
      runInTransaction(db, () => {
        db.prepare('UPDATE offers SET compensation_encrypted = ? WHERE id = ?').run(encrypted, id);
        addAuditEntry(db, {
          entityType: 'offer',
          entityId: id,
          action: 'compensation_updated',
          actor: res.locals.role as Role,
          offerVersion: null,
          before: null,
          after: { compensation: 'set' },
        });
      });
    } catch (err) {
      console.error('Compensation save failed and was rolled back:', err);
      res.status(500).json({ error: 'INTERNAL' });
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
    const manager =
      row.manager_id === null
        ? undefined
        : (db.prepare('SELECT name FROM managers WHERE id = ?').get(row.manager_id) as { name: string } | undefined);
    const compensation = readCompensation(row, compensationKey);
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
    const { text, missing } = renderTemplate(template.body, values);
    res.status(200).json({ text, missing });
  });
}
