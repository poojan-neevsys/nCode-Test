-- Notifications story (queue notifications and deliver them with retries), criteria 1 and 4.
-- Creates the notifications table and the dev_mailbox table used by the dev transport. Existing rows are not changed.
-- status: queued until delivered (sent) or until the third failed attempt (failed).
-- claimed_until: a lease set when a delivery run claims a notification, so overlapping runs never send it twice.

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recipient_type TEXT NOT NULL CHECK (recipient_type IN ('candidate_email', 'staff_role')),
  recipient_value TEXT NOT NULL,
  event TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  next_attempt_at TEXT NOT NULL,
  claimed_until TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX notifications_due ON notifications (status, next_attempt_at);

-- Messages stored by the dev transport (NOTIFY_TRANSPORT=dev), shown in full at /dev/mailbox outside production.
CREATE TABLE dev_mailbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  notification_id INTEGER NOT NULL REFERENCES notifications (id),
  recipient_type TEXT NOT NULL,
  recipient_value TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  delivered_at TEXT NOT NULL
);
