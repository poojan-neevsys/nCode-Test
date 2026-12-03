import type express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { registerStaffRoute } from './auth';

// AB#1234 (story: Link an offer to an open job requisition), criteria 2 and 3.

// Criterion 2: at most 20 results.
const SEARCH_LIMIT = 20;

type RequisitionRow = {
  id: number;
  number: string;
  job_title: string;
  department: string;
};

export function registerRequisitionRoutes(app: express.Express, db: DatabaseSync): void {
  // Criterion 2: open requisitions whose number or job title contains the text (ignoring case), sorted by number.
  // Filled and cancelled requisitions are never returned. The text is matched in code, not built into SQL.
  registerStaffRoute(app, 'GET', '/api/requisitions', (req, res) => {
    const raw = typeof req.query.query === 'string' ? req.query.query : '';
    const text = raw.trim().toLowerCase();
    const rows = db
      .prepare(
        `SELECT id, number, job_title, department FROM requisitions
         WHERE status = 'open' ORDER BY number, id`,
      )
      .all() as unknown as RequisitionRow[];
    const items = rows
      .filter(
        (row) =>
          row.number.toLowerCase().includes(text) || row.job_title.toLowerCase().includes(text),
      )
      .slice(0, SEARCH_LIMIT)
      .map((row) => ({
        id: row.id,
        number: row.number,
        jobTitle: row.job_title,
        department: row.department,
      }));
    res.status(200).json({ items });
  });
}
