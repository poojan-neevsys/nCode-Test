-- AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criteria 1 to 3.
-- Creates offer_versions (immutable snapshots of the released terms and letter) and invitations (only the SHA-256 hash of
-- the invitation token is stored). Existing rows are not changed; offers already have the released status allowed
-- because offers.status has no CHECK constraint.

CREATE TABLE offer_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  offer_id INTEGER NOT NULL REFERENCES offers (id),
  version_number INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('current', 'superseded')),
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  job_title TEXT,
  department TEXT,
  requisition_number TEXT,
  joining_date TEXT,
  manager_name TEXT,
  -- AES-256-GCM ciphertext in the same format as offers.compensation_encrypted (story 6); NULL when none is recorded.
  compensation_encrypted TEXT,
  letter_text TEXT NOT NULL,
  released_at TEXT NOT NULL,
  UNIQUE (offer_id, version_number)
);

CREATE INDEX offer_versions_offer_idx ON offer_versions (offer_id, version_number);

-- A version's terms and letter never change after it is created. Only its status may move from current to superseded.
CREATE TRIGGER offer_versions_terms_no_update BEFORE UPDATE ON offer_versions
WHEN NEW.offer_id IS NOT OLD.offer_id
  OR NEW.version_number IS NOT OLD.version_number
  OR NEW.first_name IS NOT OLD.first_name
  OR NEW.last_name IS NOT OLD.last_name
  OR NEW.job_title IS NOT OLD.job_title
  OR NEW.department IS NOT OLD.department
  OR NEW.requisition_number IS NOT OLD.requisition_number
  OR NEW.joining_date IS NOT OLD.joining_date
  OR NEW.manager_name IS NOT OLD.manager_name
  OR NEW.compensation_encrypted IS NOT OLD.compensation_encrypted
  OR NEW.letter_text IS NOT OLD.letter_text
  OR NEW.released_at IS NOT OLD.released_at
BEGIN
  SELECT RAISE(ABORT, 'offer_versions terms are immutable');
END;

CREATE TRIGGER offer_versions_no_delete BEFORE DELETE ON offer_versions
BEGIN
  SELECT RAISE(ABORT, 'offer_versions are append-only');
END;

CREATE TABLE invitations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  offer_id INTEGER NOT NULL REFERENCES offers (id),
  version_id INTEGER NOT NULL REFERENCES offer_versions (id),
  -- SHA-256 hex of the random 32-byte token. The token itself is never stored.
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  -- The invitation email queued in the same transaction; its status is the invitation status.
  notification_id INTEGER NOT NULL REFERENCES notifications (id),
  created_at TEXT NOT NULL
);

CREATE INDEX invitations_offer_idx ON invitations (offer_id, id);
