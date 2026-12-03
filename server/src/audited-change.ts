import type { DatabaseSync } from 'node:sqlite';
import { addAuditEntry, type AuditFieldChange } from './audit';
import { withTransaction } from './db';

// AB#1234 (audit log story), criteria 2 to 4: the single way an audited entity (an offer, now and in later
// stories) is created or saved. The change and its audit entry are written in one transaction. If the audit
// write throws, the change is rolled back and the error reaches the HTTP 500 handler in app.ts.

export type AuditedSnapshot = Record<string, unknown>;

export interface AuditedSaveInput<T> {
  db: DatabaseSync;
  entityType: string;
  // Resolved after the write, because a created row only has its id once it is stored.
  entityId: (result: T) => string;
  actor: string;
  // Field values before the save. Null when the entity is created.
  before: AuditedSnapshot | null;
  // Field values after the save.
  after: AuditedSnapshot;
  // Null until an offer is released (story 10).
  offerVersion?: number | null;
  // Performs the insert or update. It runs inside the same transaction as the audit write.
  write: () => T;
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

// AB#1234, criterion 2: a created entry lists every field with its new value. An updated entry lists only the
// fields whose value changed, with the old and new values.
export function diffFields(before: AuditedSnapshot | null, after: AuditedSnapshot): AuditFieldChange[] {
  const fields = new Set<string>([...Object.keys(after), ...Object.keys(before ?? {})]);
  const changes: AuditFieldChange[] = [];
  for (const field of fields) {
    const oldValue = before?.[field] ?? null;
    const newValue = after[field] ?? null;
    if (before === null || !sameValue(oldValue, newValue)) {
      changes.push({ field, oldValue, newValue });
    }
  }
  return changes;
}

// AB#1234, criteria 2 to 4: runs the write and its audit entry in one transaction. A save that changes no
// field writes no audit entry (addAuditEntry skips an updated entry with no changes).
export function saveWithAudit<T>(input: AuditedSaveInput<T>): T {
  const action = input.before === null ? 'created' : 'updated';
  const changes = diffFields(input.before, input.after);
  return withTransaction(input.db, () => {
    const result = input.write();
    addAuditEntry(input.db, {
      entityType: input.entityType,
      entityId: input.entityId(result),
      action,
      actor: input.actor,
      offerVersion: input.offerVersion ?? null,
      changes,
    });
    return result;
  });
}
