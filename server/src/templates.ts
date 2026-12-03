import type express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { registerStaffRoute } from './auth';
import { addAuditEntry, type AuditState } from './audit';
import { runInTransaction } from './db';
import type { Role } from './permissions';

// AB#1234 (story: Maintain offer letter templates and preview the letter).

export const PLACEHOLDERS = [
  'firstName',
  'lastName',
  'jobTitle',
  'department',
  'requisitionNumber',
  'joiningDate',
  'managerName',
  'annualAmount',
  'currency',
] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];

// AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 2: a null or missing value
// means the placeholder has no value yet.
export type PlaceholderValues = Partial<Record<Placeholder, string | null>>;

export interface TemplateRow {
  id: number;
  name: string;
  body: string;
  active: number;
  created_at: string;
  updated_at: string;
}

// AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 2: name 1 to 100 characters,
// body 1 to 20000 characters.
const NAME_MAX_LENGTH = 100;
const BODY_MAX_LENGTH = 20000;
// Matches {{...}}. The captured text is the placeholder name, without surrounding spaces.
const PLACEHOLDER_PATTERN = /\{\{([^{}]*)\}\}/g;

type TemplateErrors = Partial<Record<'name' | 'body' | 'active', string>>;
type TemplateValue = { name: string; body: string; active: boolean };
type CheckResult<T> = { value: T; message?: undefined } | { value?: undefined; message: string };

function isPlaceholder(name: string): name is Placeholder {
  return (PLACEHOLDERS as readonly string[]).includes(name);
}

function placeholderNames(body: string): string[] {
  return Array.from(body.matchAll(PLACEHOLDER_PATTERN), (match) => match[1].trim());
}

// AB#1234, criterion 2: returns each placeholder name that is not allowed, once, in order of appearance.
function disallowedPlaceholders(body: string): string[] {
  const unknown: string[] = [];
  for (const name of placeholderNames(body)) {
    if (!isPlaceholder(name) && !unknown.includes(name)) {
      unknown.push(name);
    }
  }
  return unknown;
}

// AB#1234, criterion 2: names are unique among templates (exact match after trimming).
function checkName(raw: unknown, selfId: number, db: DatabaseSync): CheckResult<string> {
  if (raw === undefined || raw === null) {
    return { message: 'Name is required' };
  }
  if (typeof raw !== 'string') {
    return { message: 'Name must be text' };
  }
  const value = raw.trim();
  if (value.length === 0) {
    return { message: 'Name is required' };
  }
  if (Array.from(value).length > NAME_MAX_LENGTH) {
    return { message: `Name must be at most ${NAME_MAX_LENGTH} characters` };
  }
  const used = db.prepare('SELECT id FROM templates WHERE name = ? AND id <> ?').get(value, selfId);
  if (used) {
    return { message: 'Name is already used by another template' };
  }
  return { value };
}

// AB#1234, criterion 2: a body with a placeholder that is not allowed is rejected and the placeholder is named.
function checkBody(raw: unknown): CheckResult<string> {
  if (raw === undefined || raw === null) {
    return { message: 'Body is required' };
  }
  if (typeof raw !== 'string') {
    return { message: 'Body must be text' };
  }
  if (raw.trim().length === 0) {
    return { message: 'Body is required' };
  }
  if (Array.from(raw).length > BODY_MAX_LENGTH) {
    return { message: `Body must be at most ${BODY_MAX_LENGTH} characters` };
  }
  const unknown = disallowedPlaceholders(raw);
  if (unknown.length > 0) {
    return {
      message: `Body uses placeholders that are not allowed: ${unknown.map((name) => `{{${name}}}`).join(', ')}`,
    };
  }
  return { value: raw };
}

// AB#1234, criterion 3: active must be true or false. When not sent, a save keeps the stored state (new templates are active).
function checkActive(raw: unknown, provided: boolean, existing: TemplateRow | undefined): CheckResult<boolean> {
  if (!provided) {
    return { value: existing ? existing.active === 1 : true };
  }
  if (typeof raw !== 'boolean') {
    return { message: 'Active must be true or false' };
  }
  return { value: raw };
}

// AB#1234, criterion 2: on create name and body are required. On save, a field missing from the body keeps its stored value.
function validateTemplate(
  raw: Record<string, unknown>,
  existing: TemplateRow | undefined,
  db: DatabaseSync,
): { errors: TemplateErrors; value?: TemplateValue } {
  const has = (key: string) => Object.prototype.hasOwnProperty.call(raw, key);
  const name = checkName(has('name') ? raw.name : existing?.name, existing?.id ?? 0, db);
  const body = checkBody(has('body') ? raw.body : existing?.body);
  const active = checkActive(raw.active, has('active'), existing);

  const errors: TemplateErrors = {};
  if (name.message !== undefined) errors.name = name.message;
  if (body.message !== undefined) errors.body = body.message;
  if (active.message !== undefined) errors.active = active.message;
  if (name.message !== undefined || body.message !== undefined || active.message !== undefined) {
    return { errors };
  }
  return { errors, value: { name: name.value, body: body.value, active: active.value } };
}

// AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 5: fills every placeholder from
// the values. Placeholders with no value become [missing: name] and their names are listed once in missing.
export function renderTemplate(body: string, values: PlaceholderValues): { text: string; missing: string[] } {
  const missing: string[] = [];
  const text = body.replace(PLACEHOLDER_PATTERN, (_match: string, captured: string) => {
    const name = captured.trim();
    const value = isPlaceholder(name) ? values[name] : undefined;
    if (value === null || value === undefined) {
      if (!missing.includes(name)) {
        missing.push(name);
      }
      return `[missing: ${name}]`;
    }
    return value;
  });
  return { text, missing };
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

// AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 6: "Monday, 4 January 2027".
// The weekday is computed from the YYYY-MM-DD parts in UTC, so no time zone can shift the date.
export function formatJoiningDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return value;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return `${WEEKDAYS[weekday]}, ${day} ${MONTHS[month - 1]} ${year}`;
}

// AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 6: "1,250,000" whatever the currency.
export function formatAmount(amount: number): string {
  return String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function findTemplate(db: DatabaseSync, id: number): TemplateRow | undefined {
  return db.prepare('SELECT * FROM templates WHERE id = ?').get(id) as TemplateRow | undefined;
}

function parseTemplateId(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
    return null;
  }
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function requestBody(req: express.Request): Record<string, unknown> {
  const body: unknown = req.body;
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

function templateSnapshot(value: { name: string; body: string; active: boolean }): AuditState {
  return { name: value.name, body: value.body, active: value.active ? 1 : 0 };
}

function toTemplateResponse(row: TemplateRow) {
  return {
    id: row.id,
    name: row.name,
    body: row.body,
    active: row.active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Error && /UNIQUE constraint failed/.test(err.message);
}

export function registerTemplateRoutes(app: express.Express, db: DatabaseSync): void {
  // AB#1234, criterion 3: sys_admin sees every template; hr_admin and approver see only active templates.
  registerStaffRoute(app, 'GET', '/api/templates', (_req, res) => {
    const role = res.locals.role as Role;
    const sql =
      role === 'sys_admin'
        ? 'SELECT * FROM templates ORDER BY id'
        : 'SELECT * FROM templates WHERE active = 1 ORDER BY id';
    const rows = db.prepare(sql).all() as unknown as TemplateRow[];
    res.status(200).json({ items: rows.map(toTemplateResponse) });
  });

  // AB#1234, criterion 2: a new template is saved only when valid; the audit entry is written in the same transaction.
  registerStaffRoute(app, 'POST', '/api/templates', (req, res) => {
    const role = res.locals.role as Role;
    const { errors, value } = validateTemplate(requestBody(req), undefined, db);
    if (!value) {
      res.status(400).json({ error: 'VALIDATION', errors });
      return;
    }
    const now = new Date().toISOString();
    let id: number;
    try {
      id = runInTransaction(db, () => {
        const result = db
          .prepare('INSERT INTO templates (name, body, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
          .run(value.name, value.body, value.active ? 1 : 0, now, now);
        const newId = Number(result.lastInsertRowid);
        addAuditEntry(db, {
          entityType: 'template',
          entityId: newId,
          action: 'created',
          actor: role,
          offerVersion: null,
          before: null,
          after: templateSnapshot(value),
        });
        return newId;
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        res.status(400).json({ error: 'VALIDATION', errors: { name: 'Name is already used by another template' } });
        return;
      }
      console.error('Template create failed and was rolled back:', err);
      res.status(500).json({ error: 'INTERNAL' });
      return;
    }
    res.status(201).json(toTemplateResponse(findTemplate(db, id) as TemplateRow));
  });

  // AB#1234, criteria 2 and 3: a save changes the stored template; {"active":false} deactivates it. Nothing is deleted.
  registerStaffRoute(app, 'PUT', '/api/templates/:id', (req, res) => {
    const role = res.locals.role as Role;
    const id = parseTemplateId(req.params.id);
    const existing = id === null ? undefined : findTemplate(db, id);
    if (id === null || !existing) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    const { errors, value } = validateTemplate(requestBody(req), existing, db);
    if (!value) {
      res.status(400).json({ error: 'VALIDATION', errors });
      return;
    }
    try {
      runInTransaction(db, () => {
        db.prepare('UPDATE templates SET name = ?, body = ?, active = ?, updated_at = ? WHERE id = ?').run(
          value.name,
          value.body,
          value.active ? 1 : 0,
          new Date().toISOString(),
          id,
        );
        addAuditEntry(db, {
          entityType: 'template',
          entityId: id,
          action: 'updated',
          actor: role,
          offerVersion: null,
          before: templateSnapshot({ name: existing.name, body: existing.body, active: existing.active === 1 }),
          after: templateSnapshot(value),
        });
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        res.status(400).json({ error: 'VALIDATION', errors: { name: 'Name is already used by another template' } });
        return;
      }
      console.error('Template save failed and was rolled back:', err);
      res.status(500).json({ error: 'INTERNAL' });
      return;
    }
    res.status(200).json(toTemplateResponse(findTemplate(db, id) as TemplateRow));
  });
}
