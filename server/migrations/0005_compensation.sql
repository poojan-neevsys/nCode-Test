-- AB#1234 (story: Record annual compensation that only permitted roles can see), criteria 1 and 4.
-- Adds the encrypted compensation column to offers. Existing rows are not changed; the column is NULL until
-- compensation is saved. The value is AES-256-GCM ciphertext (base64 of iv, auth tag and ciphertext), never plain text.
-- Also rebuilds audit_log so its action check accepts 'compensation_updated'. Every existing row is copied
-- unchanged and the append-only triggers are recreated.

ALTER TABLE offers ADD COLUMN compensation_encrypted TEXT;

CREATE TABLE audit_log_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('created', 'updated', 'compensation_updated')),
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
