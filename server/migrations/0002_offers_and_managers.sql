-- AB#1234 (story: HR Admin creates and saves a draft offer), criteria 1 and 2.
-- Creates the managers table with five sample managers, and the offers table.
-- Candidate names, email and phone are stored as plain text (encryption at rest is deferred, assumed).
-- Only compensation is encrypted (story 6).

CREATE TABLE managers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL
);

INSERT INTO managers (name, email) VALUES
  ('Amara Okafor', 'amara.okafor@example.com'),
  ('Daniel Reyes', 'daniel.reyes@example.com'),
  ('Hannah Lindqvist', 'hannah.lindqvist@example.com'),
  ('Kenji Watanabe', 'kenji.watanabe@example.com'),
  ('Sofia Marchetti', 'sofia.marchetti@example.com');

CREATE TABLE offers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL DEFAULT 'draft',
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  joining_date TEXT,
  manager_id INTEGER REFERENCES managers (id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX offers_email_idx ON offers (email COLLATE NOCASE);
CREATE INDEX offers_updated_at_idx ON offers (updated_at);
