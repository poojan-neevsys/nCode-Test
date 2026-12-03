-- AB#1234 (story: Submit an offer for approval, then approve it or request changes), criteria 1, 4 and 6.
-- Adds the comment of the latest status change to offers (NULL until an action sends one). Existing rows are not changed.
-- Also rebuilds audit_log so its action check accepts 'status_changed'. Every existing row is copied unchanged and
-- the append-only triggers are recreated.

ALTER TABLE offers ADD COLUMN review_comment TEXT;

CREATE TABLE audit_log_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('created', 'updated', 'compensation_updated', 'status_changed')),
  actor TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  offer_version INTEGER,
  before_state TEXT,
  after_state TEXT NOT NULL
);

INSERT INTO audit_log_new (id, entity_type, entity_id, action, actor, occurred_at, offer_version, before_state, after_state)
  SELECT id, entity_type, entity_id, action, actor, occurred_at, offer_version, before_state, after_state
  FROM audit_log
  ORDER BY id;

DROP TRIGGER audit_log_no_update;
DROP TRIGGER audit_log_no_delete;
DROP INDEX audit_log_entity_idx;
DROP TABLE audit_log;

ALTER TABLE audit_log_new RENAME TO audit_log;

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
