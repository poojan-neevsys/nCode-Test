-- AB#1234 (story: keep an add-only audit log of every offer change), criteria 1 and 6.
-- Creates the audit_log table. Existing rows are not changed.
-- Each entry stores the changed fields as JSON: [{"field", "oldValue", "newValue"}].
-- The triggers reject any UPDATE or DELETE, so entries can only be added.

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  offer_version INTEGER,
  changes TEXT NOT NULL
);

CREATE INDEX audit_log_entity_idx ON audit_log (entity_type, entity_id, id);

CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is add-only');
END;

CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is add-only');
END;
