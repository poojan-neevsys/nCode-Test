-- AB#1234 (story: HR Admin decides on a candidate request and revises or keeps the offer), criteria 1 and 2.
-- Creates offer_response_decisions: one row per HR decision on a candidate request (corrections or conditional acceptance).
-- offer_responses stays append-only, so the decision is stored in this table, keyed by the response it decides.

CREATE TABLE offer_response_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- The candidate request this decision answers. One decision per request.
  response_id INTEGER NOT NULL UNIQUE REFERENCES offer_responses (id),
  offer_id INTEGER NOT NULL REFERENCES offers (id),
  -- 'revise' or 'keep'.
  decision TEXT NOT NULL CHECK (decision IN ('revise', 'keep')),
  -- The HR note: 1 to 1000 characters after trimming, checked by the API.
  note TEXT NOT NULL,
  -- The staff role that decided (hr_admin).
  role TEXT NOT NULL,
  decided_at TEXT NOT NULL
);

CREATE INDEX offer_response_decisions_offer_idx ON offer_response_decisions (offer_id, id);

-- Decisions are only ever added: the database rejects any attempt to change or remove them.
CREATE TRIGGER offer_response_decisions_no_update BEFORE UPDATE ON offer_response_decisions
BEGIN
  SELECT RAISE(ABORT, 'offer_response_decisions are append-only');
END;

CREATE TRIGGER offer_response_decisions_no_delete BEFORE DELETE ON offer_response_decisions
BEGIN
  SELECT RAISE(ABORT, 'offer_response_decisions are append-only');
END;
