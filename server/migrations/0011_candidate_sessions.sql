-- AB#1234 (story: Candidate signs in securely from the invitation link), criteria 1 to 6.
-- Adds invitations.replaced_at (NULL for every existing row; set when a newer invitation replaces an unused one) and creates
-- candidate_sessions. Only the SHA-256 hash of the session id is stored. Also rebuilds audit_log so its action check accepts
-- 'invitation_sent' and 'signed_in'. Every existing row is copied unchanged and the append-only triggers are recreated.

ALTER TABLE invitations ADD COLUMN replaced_at TEXT;

CREATE TABLE candidate_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  offer_id INTEGER NOT NULL REFERENCES offers (id),
  invitation_id INTEGER NOT NULL REFERENCES invitations (id),
  -- SHA-256 hex of the random session id. The id itself is only held in the candidate's httpOnly cookie.
  session_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE audit_log_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('created', 'updated', 'compensation_updated', 'status_changed', 'invitation_sent', 'signed_in')),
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
