import type express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { registerStaffRoute, requireStaffRole } from './auth';
import {
  listDevMailbox,
  listNotifications,
  NOTIFICATION_STATUSES,
  type DevMailboxMessage,
  type NotificationStatus,
} from './notifications';

// Notifications story, criteria 6 to 8: the notification list for sys_admin and the development mailbox.

function isNotificationStatus(value: string): value is NotificationStatus {
  return (NOTIFICATION_STATUSES as readonly string[]).includes(value);
}

// Criterion 6: the dev mailbox is not served in production.
function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderMailboxPage(messages: DevMailboxMessage[]): string {
  const body =
    messages.length === 0
      ? '<p>No messages have been delivered by the dev transport.</p>'
      : messages
          .map(
            (message) => `<article>
<h2>${escapeHtml(message.subject)}</h2>
<dl>
<dt>Recipient</dt>
<dd>${escapeHtml(message.recipientType)}: ${escapeHtml(message.recipientValue)}</dd>
<dt>Notification</dt>
<dd>${message.notificationId}</dd>
<dt>Delivered</dt>
<dd>${escapeHtml(message.deliveredAt)}</dd>
</dl>
<pre>${escapeHtml(message.body)}</pre>
</article>`,
          )
          .join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Development mailbox</title>
</head>
<body>
<h1>Development mailbox</h1>
<p>Messages delivered by the dev transport, newest first. Development only.</p>
${body}
</body>
</html>
`;
}

export function registerNotificationRoutes(app: express.Express, db: DatabaseSync): void {
  // Criterion 7: sys_admin sees recipient, event, subject, status, attempts, last error and times, never the body.
  registerStaffRoute(app, 'GET', '/api/notifications', (req, res) => {
    const raw = req.query.status;
    let status: NotificationStatus | null = null;
    if (raw !== undefined) {
      if (typeof raw !== 'string' || !isNotificationStatus(raw)) {
        res.status(400).json({ error: 'VALIDATION', errors: { status: 'Status must be queued, sent or failed' } });
        return;
      }
      status = raw;
    }
    res.status(200).json({ items: listNotifications(db, status) });
  });

  // Criterion 6: the dev mailbox as JSON, with a valid role and outside production only.
  registerStaffRoute(app, 'GET', '/api/dev/mailbox', (_req, res) => {
    if (isProduction()) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    res.status(200).json({ items: listDevMailbox(db) });
  });

  // Criterion 6: the dev mailbox page. With NODE_ENV=production it is a 404 for every caller.
  const devMailboxGuard = requireStaffRole('GET /api/dev/mailbox');
  app.get('/dev/mailbox', (_req, res, next) => {
    if (isProduction()) {
      res.status(404).json({ error: 'NOT_FOUND' });
      return;
    }
    next();
  }, devMailboxGuard, (_req, res) => {
    res.status(200).type('html').send(renderMailboxPage(listDevMailbox(db)));
  });
}
