-- AB#1234 (story: Candidate accepts the current offer version), criteria 1 and 2.
-- Creates offer_responses: one row per candidate response to an offer version (type, version number, optional text, and
-- the time it was given). Stories 15 to 17 reuse this table. Existing rows in other tables are not changed.

CREATE TABLE offer_responses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  offer_id INTEGER NOT NULL REFERENCES offers (id),
  -- The response kind, for example 'accept'.
  type TEXT NOT NULL,
  -- The offer version the candidate responded to.
  version_number INTEGER NOT NULL,
  -- Optional free text given with the response; NULL when none.
  text TEXT,
  responded_at TEXT NOT NULL
);

CREATE INDEX offer_responses_offer_idx ON offer_responses (offer_id, id);

-- Responses are only ever added: the database rejects any attempt to change or remove them.
CREATE TRIGGER offer_responses_no_update BEFORE UPDATE ON offer_responses
BEGIN
  SELECT RAISE(ABORT, 'offer_responses are append-only');
END;

CREATE TRIGGER offer_responses_no_delete BEFORE DELETE ON offer_responses
BEGIN
  SELECT RAISE(ABORT, 'offer_responses are append-only');
END;
