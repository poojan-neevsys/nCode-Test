-- 0002_offers_and_managers: managers (seeded with five sample managers) and candidate offers.
-- AB#179, criterion 1: creates both tables and seeds managers without touching existing rows.
-- Candidate PII is stored as plain text for now (encryption at rest is deferred; see story notes).

CREATE TABLE managers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL
);

INSERT INTO managers (name, email) VALUES
  ('Asha Menon', 'asha.menon@example.com'),
  ('Daniel Okafor', 'daniel.okafor@example.com'),
  ('Lena Fischer', 'lena.fischer@example.com'),
  ('Ravi Shankar', 'ravi.shankar@example.com'),
  ('Sofia Alvarez', 'sofia.alvarez@example.com');

CREATE TABLE offers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  joining_date TEXT,
  manager_id INTEGER REFERENCES managers (id),
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX offers_email_idx ON offers (lower(email));
CREATE INDEX offers_updated_at_idx ON offers (updated_at);
