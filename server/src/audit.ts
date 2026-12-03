import type { DatabaseSync } from 'node:sqlite';

// AB#1234 (story: keep an add-only audit log of every offer change).
// This module exposes only addAuditEntry and listAuditEntries. No code path updates or deletes entries.

export type AuditAction = 'created' | 'updated';
export type AuditValue = string | number | null;

export interface AuditChange {
  field: string;
  oldValue: AuditValue;
  newValue: AuditValue;
}

export interface NewAuditEntry {
  entityType: string;
  entityId: number;
  action: AuditAction;
  actor: string;
  // Null until an offer is released (story 10).
  offerVersion: number | null;
  changes: AuditChange[];
}

export interface AuditEntry extends NewAuditEntry {
  id: number;
  occurredAt: string;
}

type AuditRow = {
  id: number;
  entity_type: string;
  entity_id: number;
  action: AuditAction;
  actor: string;
  occurred_at: string;
  offer_version: number | null;
  changes: string;
};

// AB#1234, criterion 2: callers add the entry inside the same transaction as the change it records.
export function addAuditEntry(db: DatabaseSync, entry: NewAuditEntry): void {
  db.prepare(
    `INSERT INTO audit_log (entity_type, entity_id, action, actor, occurred_at, offer_version, changes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    entry.entityType,
    entry.entityId,
    entry.action,
    entry.actor,
    new Date().toISOString(),
    entry.offerVersion,
    JSON.stringify(entry.changes),
  );
}

// AB#1234, criterion 3: entries for one entity, newest first (highest id first).
export function listAuditEntries(db: DatabaseSync, entityType: string, entityId: number): AuditEntry[] {
  const rows = db
    .prepare('SELECT * FROM audit_log WHERE entity_type = ? AND entity_id = ? ORDER BY id DESC')
    .all(entityType, entityId) as AuditRow[];
  return rows.map((row) => ({
    id: row.id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    action: row.action,
    actor: row.actor,
    occurredAt: row.occurred_at,
    offerVersion: row.offer_version,
    changes: JSON.parse(row.changes) as AuditChange[],
  }));
}
