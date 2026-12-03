import { Router, type Request } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { requireRole } from './roles';

const NAME_MAX_LENGTH = 100;
const EMAIL_MAX_LENGTH = 254;
const DRAFT_STATUS = 'draft';

// Field names used in request bodies, responses and validation error keys.
const EDITABLE_FIELDS = ['firstName', 'lastName', 'email', 'phone', 'joiningDate', 'managerId'] as const;

interface OfferRow {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  joining_date: string | null;
  manager_id: number | null;
  status: string;
  created_at: string;
  updated_at: string;
}

interface OfferValues {
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  joiningDate: string | null;
  managerId: number | null;
}

interface OfferWarning {
  code: 'DUPLICATE_EMAIL';
  offerId: number;
}

type FieldErrors = Record<string, string>;

interface ValidationResult {
  errors: FieldErrors;
  values?: OfferValues;
}

// Today's date in the server's local time zone, as YYYY-MM-DD (AB#179, criterion 5).
export function localToday(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Returns the trimmed text, '' for missing values, or undefined when the value is not text.
function asText(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return '';
  }
  return typeof value === 'string' ? value.trim() : undefined;
}

function checkName(field: 'firstName' | 'lastName', label: string, value: string | undefined, errors: FieldErrors): string {
  if (value === undefined) {
    errors[field] = `${label} must be text.`;
    return '';
  }
  const length = Array.from(value).length;
  if (length === 0) {
    errors[field] = `${label} is required.`;
  } else if (length > NAME_MAX_LENGTH) {
    errors[field] = `${label} must be 100 characters or fewer.`;
  }
  return value;
}

// AB#179, criterion 3: email rules, checked after trimming.
function emailProblem(value: string): string | null {
  if (value.length > EMAIL_MAX_LENGTH) {
    return 'Email must be 254 characters or fewer.';
  }
  if (/\s/.test(value)) {
    return 'Email must not contain spaces.';
  }
  const parts = value.split('@');
  if (parts.length !== 2) {
    return 'Email must contain exactly one @.';
  }
  const [localPart, domain] = parts;
  if (localPart.length === 0) {
    return 'Email must have text before the @.';
  }
  // The domain needs a dot that is neither its first nor its last character.
  if (!domain.slice(1, -1).includes('.')) {
    return 'Email domain must contain a dot that is not at its start or end.';
  }
  return null;
}

function checkEmail(value: string | undefined, errors: FieldErrors): string {
  if (value === undefined) {
    errors.email = 'Email must be text.';
    return '';
  }
  if (value.length === 0) {
    errors.email = 'Email is required.';
    return '';
  }
  const problem = emailProblem(value);
  if (problem) {
    errors.email = problem;
  }
  return value;
}

// AB#179, criterion 3: 7 to 15 digits with an optional leading +, after removing spaces, dashes and brackets.
function checkPhone(value: string | undefined, errors: FieldErrors): string | null {
  if (value === undefined) {
    errors.phone = 'Phone must be text.';
    return null;
  }
  if (value.length === 0) {
    return null;
  }
  // Only the spaces, dashes and brackets named in the rule are removed; any other character (tab, newline, letter) fails the pattern.
  const digits = value.replace(/[ \-()[\]]/g, '');
  if (!/^\+?[0-9]{7,15}$/.test(digits)) {
    errors.phone = 'Phone must be 7 to 15 digits, with an optional leading +.';
  }
  return value;
}

function isRealDate(value: string): boolean {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// AB#179, criterion 3 and 5: the joining date must be today or later, including on saves of an existing draft.
function checkJoiningDate(value: string | undefined, errors: FieldErrors): string | null {
  if (value === undefined) {
    errors.joiningDate = 'Joining date must be text.';
    return null;
  }
  if (value.length === 0) {
    return null;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !isRealDate(value)) {
    errors.joiningDate = 'Joining date must be a real date in YYYY-MM-DD format.';
  } else if (value < localToday()) {
    errors.joiningDate = 'Joining date must be today or later.';
  }
  return value;
}

function managerExists(db: DatabaseSync, id: number): boolean {
  return db.prepare('SELECT id FROM managers WHERE id = ?').get(id) !== undefined;
}

function checkManager(value: unknown, db: DatabaseSync, errors: FieldErrors): number | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  let id = Number.NaN;
  if (typeof value === 'number') {
    id = value;
  } else if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    id = Number(value.trim());
  }
  if (Number.isInteger(id) && managerExists(db, id)) {
    return id;
  }
  errors.managerId = 'Choose a manager from the list.';
  return null;
}

// AB#179, criterion 3: validates every field and returns errors keyed by field name.
export function validateOffer(input: Record<string, unknown>, db: DatabaseSync): ValidationResult {
  const errors: FieldErrors = {};
  const firstName = checkName('firstName', 'First name', asText(input.firstName), errors);
  const lastName = checkName('lastName', 'Last name', asText(input.lastName), errors);
  const email = checkEmail(asText(input.email), errors);
  const phone = checkPhone(asText(input.phone), errors);
  const joiningDate = checkJoiningDate(asText(input.joiningDate), errors);
  const managerId = checkManager(input.managerId, db, errors);

  if (Object.keys(errors).length > 0) {
    return { errors };
  }
  return {
    errors,
    values: { firstName, lastName, email, phone, joiningDate, managerId },
  };
}

// AB#179, criterion 7: timestamps are strictly increasing, so an update always changes updatedAt.
function nextTimestamp(after?: string): string {
  let ms = Date.now();
  if (after !== undefined) {
    const previous = Date.parse(after);
    if (ms <= previous) {
      ms = previous + 1;
    }
  }
  return new Date(ms).toISOString();
}

// Route parameter as a single string; anything else becomes '' and is treated as not found.
function routeId(req: Request): string {
  const raw: unknown = req.params.id;
  return typeof raw === 'string' ? raw : '';
}

function findOffer(db: DatabaseSync, rawId: string): OfferRow | undefined {
  if (!/^\d+$/.test(rawId)) {
    return undefined;
  }
  return db.prepare('SELECT * FROM offers WHERE id = ?').get(Number(rawId)) as OfferRow | undefined;
}

// AB#179, criterion 6: other offers that use the same email (ignoring case) give a warning, not a block.
// The case folding is done in JavaScript because SQLite's lower() only folds ASCII letters.
function duplicateEmailWarnings(db: DatabaseSync, email: string, offerId: number): OfferWarning[] {
  const wanted = email.toLowerCase();
  const rows = db
    .prepare('SELECT id, email FROM offers WHERE id <> ? ORDER BY id')
    .all(offerId) as { id: number; email: string }[];
  return rows
    .filter((row) => row.email.toLowerCase() === wanted)
    .map((row) => ({ code: 'DUPLICATE_EMAIL', offerId: row.id }));
}

function toOffer(row: OfferRow) {
  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    phone: row.phone,
    joiningDate: row.joining_date,
    managerId: row.manager_id,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toInput(row: OfferRow): Record<string, unknown> {
  return {
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email,
    phone: row.phone,
    joiningDate: row.joining_date,
    managerId: row.manager_id,
  };
}

function requestBody(req: Request): Record<string, unknown> {
  const body: unknown = req.body;
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

export function createOffersRouter(db: DatabaseSync): Router {
  const router = Router();
  // AB#179, criterion 4 and 5: hr_admin writes offers; hr_admin and approver read them.
  const canRead = requireRole('hr_admin', 'approver');
  const canWrite = requireRole('hr_admin');

  router.get('/offers', canRead, (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM offers ORDER BY updated_at DESC, id DESC')
      .all() as unknown as OfferRow[];
    res.json({ items: rows.map(toOffer) });
  });

  router.get('/offers/:id', canRead, (req, res) => {
    const row = findOffer(db, routeId(req));
    if (!row) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    res.json(toOffer(row));
  });

  router.post('/offers', canWrite, (req, res) => {
    const result = validateOffer(requestBody(req), db);
    if (!result.values) {
      res.status(400).json({ error: 'VALIDATION', errors: result.errors });
      return;
    }
    const values = result.values;
    const now = nextTimestamp();
    const info = db
      .prepare(
        `INSERT INTO offers (first_name, last_name, email, phone, joining_date, manager_id, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        values.firstName,
        values.lastName,
        values.email,
        values.phone,
        values.joiningDate,
        values.managerId,
        DRAFT_STATUS,
        now,
        now,
      );
    const id = Number(info.lastInsertRowid);
    const row = findOffer(db, String(id));
    if (!row) {
      throw new Error('Inserted offer could not be read back');
    }
    res.status(201).json({ ...toOffer(row), warnings: duplicateEmailWarnings(db, values.email, id) });
  });

  router.put('/offers/:id', canWrite, (req, res) => {
    const existing = findOffer(db, routeId(req));
    if (!existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    // AB#179, criterion 2: only drafts can be changed.
    if (existing.status !== DRAFT_STATUS) {
      res.status(409).json({ error: 'NOT_DRAFT', status: existing.status });
      return;
    }

    // Fields missing from the request keep their stored values.
    const body = requestBody(req);
    const merged: Record<string, unknown> = { ...toInput(existing) };
    for (const field of EDITABLE_FIELDS) {
      if (field in body) {
        merged[field] = body[field];
      }
    }

    const result = validateOffer(merged, db);
    if (!result.values) {
      res.status(400).json({ error: 'VALIDATION', errors: result.errors });
      return;
    }
    const values = result.values;
    db.prepare(
      `UPDATE offers
       SET first_name = ?, last_name = ?, email = ?, phone = ?, joining_date = ?, manager_id = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      values.firstName,
      values.lastName,
      values.email,
      values.phone,
      values.joiningDate,
      values.managerId,
      nextTimestamp(existing.updated_at),
      existing.id,
    );

    const row = findOffer(db, String(existing.id));
    if (!row) {
      throw new Error('Updated offer could not be read back');
    }
    res.status(200).json({ ...toOffer(row), warnings: duplicateEmailWarnings(db, values.email, existing.id) });
  });

  router.get('/managers', canRead, (_req, res) => {
    const rows = db.prepare('SELECT id, name, email FROM managers ORDER BY name, id').all() as unknown as {
      id: number;
      name: string;
      email: string;
    }[];
    res.json({ items: rows });
  });

  return router;
}
