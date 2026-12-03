-- AB#1234 (audit log story), criteria 1 and 2.
-- Creates the add-only audit_log table. Existing rows are not changed.
-- before_state and after_state hold JSON objects with only the changed fields (before_state is NULL on create).
-- offer_version stays NULL until an offer is released (later story).

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('created', 'updated')),
  actor TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  offer_version INTEGER,
  before_state TEXT,
  after_state TEXT NOT NULL
);

CREATE INDEX audit_log_entity_idx ON audit_log (entity_type, entity_id, id);

-- Entries are only ever added: the database rejects any attempt to change or remove them.
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;

CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log is append-only');
END;
