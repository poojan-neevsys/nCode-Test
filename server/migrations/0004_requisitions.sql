-- AB#1234 (story: Link an offer to an open job requisition), criteria 1 and 3.
-- Creates the local requisitions table with eight sample rows (six open, one filled, one cancelled),
-- and adds the nullable requisition_id link to offers. Existing rows are not changed.
-- The requisition source (ATS or HRIS, INT-001) is not decided (Q-004); this table is a local stand-in.

CREATE TABLE requisitions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL UNIQUE CHECK (number GLOB 'REQ-[0-9][0-9][0-9][0-9]-[0-9][0-9][0-9]'),
  job_title TEXT NOT NULL,
  department TEXT NOT NULL,
  hiring_manager_id INTEGER REFERENCES managers (id),
  status TEXT NOT NULL CHECK (status IN ('open', 'filled', 'cancelled'))
);

INSERT INTO requisitions (number, job_title, department, hiring_manager_id, status) VALUES
  ('REQ-2026-001', 'Software Engineer', 'Engineering', 1, 'open'),
  ('REQ-2026-002', 'Senior Data Analyst', 'Analytics', 2, 'open'),
  ('REQ-2026-003', 'Payroll Specialist', 'Finance', 3, 'open'),
  ('REQ-2026-004', 'Marketing Manager', 'Marketing', 4, 'open'),
  ('REQ-2026-005', 'Customer Success Lead', 'Customer Success', 5, 'open'),
  ('REQ-2026-006', 'HR Business Partner', 'People', 3, 'open'),
  ('REQ-2026-007', 'Product Designer', 'Product', 2, 'filled'),
  ('REQ-2026-008', 'Office Coordinator', 'Operations', 4, 'cancelled');

ALTER TABLE offers ADD COLUMN requisition_id INTEGER REFERENCES requisitions (id);

CREATE INDEX offers_requisition_idx ON offers (requisition_id);
