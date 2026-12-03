-- Notifications story, criterion 5 and 6 (overlapping or repeated delivery).
-- A notification is delivered to the dev mailbox at most once. A crash between the mailbox write and the sent update
-- leaves the notification queued, so the dev transport may run again for the same notification. One mailbox row per
-- notification, enforced here, makes that repeat send a no-op.

-- Remove any duplicate rows first, keeping the earliest row for each notification.
DELETE FROM dev_mailbox
WHERE id NOT IN (SELECT MIN(id) FROM dev_mailbox GROUP BY notification_id);

CREATE UNIQUE INDEX dev_mailbox_one_per_notification ON dev_mailbox (notification_id);
