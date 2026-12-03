import type { DatabaseSync } from 'node:sqlite';

// Audit log story, criteria 1 to 7. This module exposes only addAuditEntry and listAuditEntries.
// No function here updates or deletes entries, and the audit_log table rejects UPDATE and DELETE (migration 0003).

// AB#1234 (story: Record annual compensation that only permitted roles can see), criterion 8: compensation_updated
// entries never hold the amount or currency.
// AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 5: status_changed holds
// the status before and after, and the comment when the action sent one.
// AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criterion 6: invitation_sent.
// AB#1234 (story: Candidate signs in securely from the invitation link), criterion 5: signed_in.
export type AuditAction =
  | 'created'
  | 'updated'
  | 'compensation_updated'
  | 'status_changed'
  | 'invitation_sent'
  | 'signed_in';
export type AuditValue = string | number | null;
export type AuditState = Record<string, AuditValue>;

export interface AuditEntryInput {
  entityType: string;
  entityId: number;
  action: AuditAction;
  actor: string;
  // Null until an offer is released (later story).
  offerVersion: number | null;
  // Null on create. On update, the stored values before the change.
  before: AuditState | null;
  // The stored values after the change.
  after: AuditState;
}

export interface AuditChange {
  field: string;
  oldValue: AuditValue;
  newValue: AuditValue;
}

export interface AuditEntry {
  id: number;
  entityType: string;
  entityId: number;
  action: AuditAction;
  actor: string;
  occurredAt: string;
  offerVersion: number | null;
  changes: AuditChange[];
}

interface AuditRow {
  id: number;
  entity_type: string;
  entity_id: number;
  action: AuditAction;
  actor: string;
  occurred_at: string;
  offer_version: number | null;
  before_state: string | null;
  after_state: string;
}

// Criterion 2: a create lists every field; an update lists only the fields whose values changed.
function changedFields(before: AuditState | null, after: AuditState): string[] {
  const keys = Object.keys(after);
  if (before === null) {
    return keys;
  }
  return keys.filter((key) => before[key] !== after[key]);
}

function pickFields(state: AuditState, fields: string[]): AuditState {
  const picked: AuditState = {};
  for (const field of fields) {
    picked[field] = state[field] ?? null;
  }
  return picked;
}

// Adds one entry. Returns false and writes nothing when an update changes no field (criterion 4).
// Runs on the caller's connection, so the caller can place it in the same transaction as the change (criterion 2).
export function addAuditEntry(db: DatabaseSync, entry: AuditEntryInput): boolean {
  const fields = changedFields(entry.before, entry.after);
  if (fields.length === 0) {
    return false;
  }
  const beforeState = entry.before === null ? null : JSON.stringify(pickFields(entry.before, fields));
  const afterState = JSON.stringify(pickFields(entry.after, fields));
  db.prepare(
    `INSERT INTO audit_log (entity_type, entity_id, action, actor, occurred_at, offer_version, before_state, after_state)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    entry.entityType,
    entry.entityId,
    entry.action,
    entry.actor,
    new Date().toISOString(),
    entry.offerVersion,
    beforeState,
    afterState,
  );
  return true;
}

// Returns the entries for one entity, newest first. Field values are included; callers decide what to show.
export function listAuditEntries(db: DatabaseSync, entityType: string, entityId: number): AuditEntry[] {
  const rows = db
    .prepare('SELECT * FROM audit_log WHERE entity_type = ? AND entity_id = ? ORDER BY id DESC')
    .all(entityType, entityId) as unknown as AuditRow[];
  return rows.map((row) => {
    const before = row.before_state === null ? null : (JSON.parse(row.before_state) as AuditState);
    const after = JSON.parse(row.after_state) as AuditState;
    return {
      id: row.id,
      entityType: row.entity_type,
      entityId: row.entity_id,
      action: row.action,
      actor: row.actor,
      occurredAt: row.occurred_at,
      offerVersion: row.offer_version,
      changes: Object.keys(after).map((field) => ({
        field,
        oldValue: before !== null && field in before ? before[field] : null,
        newValue: after[field],
      })),
    };
  });
}
