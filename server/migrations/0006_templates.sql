-- AB#1234 (story: Maintain offer letter templates and preview the letter), criteria 1 and 2.
-- Creates the templates table and seeds one active "Standard offer letter" that uses every allowed placeholder.
-- Adds the nullable template_id column to offers; existing rows keep NULL. Templates are never deleted: active = 0 deactivates one.

CREATE TABLE templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  body TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT INTO templates (name, body, active, created_at, updated_at) VALUES (
  'Standard offer letter',
  'Dear {{firstName}} {{lastName}},

We are pleased to offer you the position of {{jobTitle}} in the {{department}} department (requisition {{requisitionNumber}}). You will report to {{managerName}}.

Your joining date will be {{joiningDate}}. Your annual compensation is {{annualAmount}} {{currency}}.

We look forward to welcoming you.',
  1,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);

ALTER TABLE offers ADD COLUMN template_id INTEGER REFERENCES templates (id);
