import type { DatabaseSync } from 'node:sqlite';

// AB#1234 (audit log story): the only audit module. It exposes addAuditEntry and listAuditEntries and nothing
// that updates or deletes entries. The audit_log triggers (migration 0002) also reject UPDATE and DELETE.

export type AuditAction = 'created' | 'updated';

// One changed field, with its state before and after the change.
export interface AuditFieldChange {
  field: string;
  oldValue: unknown;
  newValue: unknown;
}

export interface AuditEntryInput {
  entityType: string;
  entityId: string;
  action: AuditAction;
  actor: string;
  // Null until an offer is released (story 10).
  offerVersion?: number | null;
  changes: AuditFieldChange[];
}

// An entry as read back. Values are only present when the reader is allowed to see them.
export interface AuditEntry {
  id: number;
  entityType: string;
  entityId: string;
  action: AuditAction;
  actor: string;
  occurredAt: string;
  offerVersion: number | null;
  changes: Array<{ field: string; oldValue?: unknown; newValue?: unknown }>;
}

interface AuditRow {
  id: number;
  entity_type: string;
  entity_id: string;
  action: AuditAction;
  actor: string;
  occurred_at: string;
  offer_version: number | null;
  changes: string;
}

interface StoredChange {
  field: string;
  oldValue: unknown;
  newValue: unknown;
}

// AB#1234, criteria 2 and 4: adds one entry. An 'updated' entry with no changed field is not written.
// Callers must call this inside the same database transaction as the change it records, so that a failed
// audit write rolls the change back.
export function addAuditEntry(db: DatabaseSync, input: AuditEntryInput): void {
  if (input.action === 'updated' && input.changes.length === 0) {
    return;
  }
  const changes: StoredChange[] = input.changes.map((change) => ({
    field: change.field,
    oldValue: change.oldValue ?? null,
    newValue: change.newValue ?? null,
  }));
  db.prepare(
    'INSERT INTO audit_log (entity_type, entity_id, action, actor, offer_version, changes) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(
    input.entityType,
    input.entityId,
    input.action,
    input.actor,
    input.offerVersion ?? null,
    JSON.stringify(changes),
  );
}

// AB#1234, criteria 3 and 6: entries for one entity, newest first. Field values are left out unless
// includeValues is true.
export function listAuditEntries(
  db: DatabaseSync,
  entityType: string,
  entityId: string,
  options: { includeValues: boolean },
): AuditEntry[] {
  const rows = db
    .prepare(
      'SELECT id, entity_type, entity_id, action, actor, occurred_at, offer_version, changes FROM audit_log WHERE entity_type = ? AND entity_id = ? ORDER BY id DESC',
    )
    .all(entityType, entityId) as unknown as AuditRow[];

  return rows.map((row) => {
    const stored = JSON.parse(row.changes) as StoredChange[];
    return {
      id: row.id,
      entityType: row.entity_type,
      entityId: row.entity_id,
      action: row.action,
      actor: row.actor,
      occurredAt: row.occurred_at,
      offerVersion: row.offer_version,
      changes: stored.map((change) =>
        options.includeValues
          ? { field: change.field, oldValue: change.oldValue, newValue: change.newValue }
          : { field: change.field },
      ),
    };
  });
}
