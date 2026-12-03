-- AB#1234, criterion 1: creates the add-only audit_log table. Existing tables and rows are not changed.
-- Entries are only ever inserted. The triggers below reject any UPDATE or DELETE, so no code path can change them.
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('created', 'updated')),
  actor TEXT NOT NULL,
  occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  offer_version INTEGER,
  changes TEXT NOT NULL
);

CREATE INDEX audit_log_entity_idx ON audit_log (entity_type, entity_id, id);

CREATE TRIGGER audit_log_no_update
BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is add-only');
END;

CREATE TRIGGER audit_log_no_delete
BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is add-only');
END;
