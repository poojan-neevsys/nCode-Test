import type { DatabaseSync } from 'node:sqlite';

// Notifications story (queue notifications and deliver them with retries), criteria 1 to 8.
// Recipients are a candidate email address or a staff role (hr_admin or approver). Messages never contain compensation.

export const NOTIFICATION_STATUSES = ['queued', 'sent', 'failed'] as const;
export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];

export const RECIPIENT_TYPES = ['candidate_email', 'staff_role'] as const;
export type RecipientType = (typeof RECIPIENT_TYPES)[number];

export const STAFF_RECIPIENT_ROLES = ['hr_admin', 'approver'] as const;

// Retry policy (assumed, INT-003 open): 3 attempts in total. After attempt 1 the retry waits 1 minute, after attempt 2 it
// waits 5 minutes, and after attempt 3 the notification is marked failed. No alert is sent.
export const MAX_ATTEMPTS = 3;
export const RETRY_DELAYS_MS = [60_000, 300_000] as const;

// The worker runs every 5 seconds while the server runs (criterion 3).
export const DELIVERY_INTERVAL_MS = 5_000;

// Criterion 5: a claim holds a notification for this long. Only a run whose claim has expired may pick it up again.
// While a send is pending the lease is renewed every CLAIM_RENEW_MS, so a slow delivery is never reclaimed by another
// run. A run that dies stops renewing and the notification is retried after the lease ends.
const CLAIM_LEASE_MS = 60_000;
const CLAIM_RENEW_MS = 20_000;
const BATCH_SIZE = 50;
const LAST_ERROR_MAX_LENGTH = 500;
const LIST_LIMIT = 100;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Messages never contain compensation (story rule, FR-060). The body is not free text: it is built only from this explicit
// allowlist of non-compensation fields, each rendered with a fixed label in this fixed order.
export const NOTIFICATION_FIELDS = [
  'candidate_name',
  'requisition_title',
  'offer_id',
  'offer_status',
  'start_date',
] as const;
export type NotificationField = (typeof NOTIFICATION_FIELDS)[number];

const NOTIFICATION_FIELD_LABELS: Record<NotificationField, string> = {
  candidate_name: 'Candidate',
  requisition_title: 'Requisition',
  offer_id: 'Offer',
  offer_status: 'Offer status',
  start_date: 'Start date',
};

const FIELD_MAX_LENGTH = 200;
const SUBJECT_MAX_LENGTH = 200;

// Defence in depth: subjects and field values containing compensation terms or money amounts are rejected before storage.
const COMPENSATION_PATTERN =
  /\b(salary|salaries|compensation|pay|pays|payrate|bonus|bonuses|wage|wages|remuneration|allowance|allowances|commission|equity|stock options?)\b|[$£€¥]|\b\d[\d,]*(\.\d+)?\s*(usd|gbp|eur|k)\b/i;

export interface NotificationInput {
  recipientType: RecipientType;
  recipientValue: string;
  event: string;
  subject: string;
  fields: Partial<Record<NotificationField, string>>;
}

function assertNoCompensation(text: string, what: string): void {
  if (COMPENSATION_PATTERN.test(text)) {
    throw new Error(`Notification ${what} must not contain compensation`);
  }
}

// Builds the stored body from the allowlisted fields only. Field values are single-line plain text.
function buildBody(fields: Partial<Record<NotificationField, string>>): string {
  const lines: string[] = [];
  for (const field of NOTIFICATION_FIELDS) {
    const raw = fields[field];
    if (raw === undefined) {
      continue;
    }
    const value = raw.trim();
    if (value.length === 0) {
      continue;
    }
    if (value.length > FIELD_MAX_LENGTH || /[\r\n]/.test(value)) {
      throw new Error(`Notification field ${field} must be a single line of at most ${FIELD_MAX_LENGTH} characters`);
    }
    assertNoCompensation(value, `field ${field}`);
    lines.push(`${NOTIFICATION_FIELD_LABELS[field]}: ${value}`);
  }
  for (const key of Object.keys(fields)) {
    if (!(NOTIFICATION_FIELDS as readonly string[]).includes(key)) {
      throw new Error(`Notification field ${key} is not allowed`);
    }
  }
  if (lines.length === 0) {
    throw new Error('Notification needs at least one field');
  }
  return lines.join('\n');
}

export interface OutgoingMessage {
  notificationId: number;
  recipientType: RecipientType;
  recipientValue: string;
  event: string;
  subject: string;
  body: string;
}

export interface NotificationTransport {
  send(message: OutgoingMessage): Promise<void>;
}

export interface NotificationSummary {
  id: number;
  recipientType: RecipientType;
  recipientValue: string;
  event: string;
  subject: string;
  status: NotificationStatus;
  attempts: number;
  lastError: string | null;
  nextAttemptAt: string;
  createdAt: string;
  sentAt: string | null;
  updatedAt: string;
}

export interface DevMailboxMessage {
  id: number;
  notificationId: number;
  recipientType: RecipientType;
  recipientValue: string;
  subject: string;
  body: string;
  deliveredAt: string;
}

interface NotificationRow {
  id: number;
  recipient_type: RecipientType;
  recipient_value: string;
  event: string;
  subject: string;
  body: string;
  status: NotificationStatus;
  attempts: number;
  last_error: string | null;
  next_attempt_at: string;
  created_at: string;
  sent_at: string | null;
  updated_at: string;
}

interface DevMailboxRow {
  id: number;
  notification_id: number;
  recipient_type: RecipientType;
  recipient_value: string;
  subject: string;
  body: string;
  delivered_at: string;
}

function isStaffRecipientRole(value: string): boolean {
  return (STAFF_RECIPIENT_ROLES as readonly string[]).includes(value);
}

// Criterion 2: queues one notification on the caller's connection. Call it inside the same transaction as the change
// it reports, so a rollback removes the notification too. Throws on invalid input.
export function queueNotification(db: DatabaseSync, input: NotificationInput): number {
  const recipientValue = input.recipientValue.trim();
  if (input.recipientType === 'candidate_email') {
    if (!EMAIL_PATTERN.test(recipientValue)) {
      throw new Error('Notification recipient must be a valid candidate email address');
    }
  } else if (input.recipientType === 'staff_role') {
    if (!isStaffRecipientRole(recipientValue)) {
      throw new Error('Notification staff recipient must be hr_admin or approver');
    }
  } else {
    throw new Error('Notification recipient type is not supported');
  }
  const event = input.event.trim();
  const subject = input.subject.trim();
  if (event.length === 0) {
    throw new Error('Notification event is required');
  }
  if (subject.length === 0) {
    throw new Error('Notification subject is required');
  }
  if (subject.length > SUBJECT_MAX_LENGTH || /[\r\n]/.test(subject)) {
    throw new Error(`Notification subject must be a single line of at most ${SUBJECT_MAX_LENGTH} characters`);
  }
  assertNoCompensation(subject, 'subject');
  assertNoCompensation(event, 'event');
  // Story rule: the body is built only from allowlisted, non-compensation fields.
  const body = buildBody(input.fields);
  const now = new Date().toISOString();
  const result = db
    .prepare(
      `INSERT INTO notifications (recipient_type, recipient_value, event, subject, body, status, attempts,
         next_attempt_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?)`,
    )
    .run(input.recipientType, recipientValue, event, subject, body, now, now, now);
  return Number(result.lastInsertRowid);
}

// AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criterion 2: queues the candidate's
// invitation email on the caller's connection. Its body is written by the caller, because it carries the invitation link
// that the allowlisted fields cannot hold. The caller must keep compensation out of the body. Throws on invalid input.
export function queueInvitationNotification(
  db: DatabaseSync,
  input: { recipientValue: string; event: string; subject: string; body: string },
): number {
  const recipientValue = input.recipientValue.trim();
  if (!EMAIL_PATTERN.test(recipientValue)) {
    throw new Error('Notification recipient must be a valid candidate email address');
  }
  const event = input.event.trim();
  const subject = input.subject.trim();
  const body = input.body.trim();
  if (event.length === 0) {
    throw new Error('Notification event is required');
  }
  if (subject.length === 0 || subject.length > SUBJECT_MAX_LENGTH || /[\r\n]/.test(subject)) {
    throw new Error(`Notification subject must be a single line of at most ${SUBJECT_MAX_LENGTH} characters`);
  }
  if (body.length === 0) {
    throw new Error('Notification body is required');
  }
  assertNoCompensation(subject, 'subject');
  const now = new Date().toISOString();
  const result = db
    .prepare(
      `INSERT INTO notifications (recipient_type, recipient_value, event, subject, body, status, attempts,
         next_attempt_at, created_at, updated_at)
       VALUES ('candidate_email', ?, ?, ?, ?, 'queued', 0, ?, ?, ?)`,
    )
    .run(recipientValue, event, subject, body, now, now, now);
  return Number(result.lastInsertRowid);
}

// Criterion 6: the dev transport stores the message in the development mailbox.
// Criteria 5 and 6 (idempotent delivery): the mailbox allows one row per notification (unique index in migration 0008).
// If a run stops after this write and before markSent, the notification stays queued and is sent again after its claim
// expires. The repeat insert is ignored, so the mailbox still holds exactly one message for it.
export function createDevTransport(db: DatabaseSync): NotificationTransport {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO dev_mailbox (notification_id, recipient_type, recipient_value, subject, body, delivered_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  return {
    async send(message: OutgoingMessage): Promise<void> {
      insert.run(
        message.notificationId,
        message.recipientType,
        message.recipientValue,
        message.subject,
        message.body,
        new Date().toISOString(),
      );
    },
  };
}

// Criterion 6: NOTIFY_TRANSPORT selects the transport. Only dev exists in this story.
export function createTransport(name: string, db: DatabaseSync): NotificationTransport {
  if (name === 'dev') {
    return createDevTransport(db);
  }
  throw new Error(`NOTIFY_TRANSPORT "${name}" is not a supported transport`);
}

function errorMessage(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return text.slice(0, LAST_ERROR_MAX_LENGTH);
}

// Criteria 4 and 5: attempts go up by one at claim time. A failed send stores the error and schedules the retry or marks
// the notification failed after the last attempt. Only the run holding the claim (leaseUntil) may record the result.
// Returns false when the claim was no longer held, in which case nothing is written.
function recordFailure(db: DatabaseSync, row: NotificationRow, err: unknown, leaseUntil: string): boolean {
  const message = errorMessage(err);
  const now = new Date();
  if (row.attempts >= MAX_ATTEMPTS) {
    const result = db
      .prepare(
        `UPDATE notifications SET status = 'failed', last_error = ?, claimed_until = NULL, updated_at = ?
         WHERE id = ? AND claimed_until = ?`,
      )
      .run(message, now.toISOString(), row.id, leaseUntil);
    if (Number(result.changes) !== 1) {
      return false;
    }
    console.error(`Notification ${row.id} marked failed after ${row.attempts} attempts: ${message}`);
    return true;
  }
  const delay = RETRY_DELAYS_MS[row.attempts - 1];
  const nextAttemptAt = new Date(now.getTime() + delay).toISOString();
  const result = db
    .prepare(
      `UPDATE notifications SET last_error = ?, next_attempt_at = ?, claimed_until = NULL, updated_at = ?
       WHERE id = ? AND claimed_until = ?`,
    )
    .run(message, nextAttemptAt, now.toISOString(), row.id, leaseUntil);
  if (Number(result.changes) !== 1) {
    return false;
  }
  console.error(
    `Notification ${row.id} attempt ${row.attempts} failed; retry at ${nextAttemptAt}: ${message}`,
  );
  return true;
}

// Criteria 3 to 5: one delivery run. Each due notification is claimed with a conditional UPDATE before it is sent, so a
// notification another run has claimed is skipped. The claim is renewed while the send is pending, and the outcome is
// recorded only if this run still holds the claim. Returns the number of messages marked sent.
export async function deliverDueNotifications(db: DatabaseSync, transport: NotificationTransport): Promise<number> {
  const nowIso = new Date().toISOString();
  const due = db
    .prepare(
      `SELECT id FROM notifications
       WHERE status = 'queued' AND next_attempt_at <= ? AND (claimed_until IS NULL OR claimed_until <= ?)
       ORDER BY id
       LIMIT ?`,
    )
    .all(nowIso, nowIso, BATCH_SIZE) as unknown as { id: number }[];

  const claim = db.prepare(
    `UPDATE notifications SET attempts = attempts + 1, claimed_until = ?, updated_at = ?
     WHERE id = ? AND status = 'queued' AND next_attempt_at <= ? AND (claimed_until IS NULL OR claimed_until <= ?)`,
  );
  const renew = db.prepare(
    `UPDATE notifications SET claimed_until = ? WHERE id = ? AND status = 'queued' AND claimed_until = ?`,
  );
  const select = db.prepare('SELECT * FROM notifications WHERE id = ?');
  const markSent = db.prepare(
    `UPDATE notifications SET status = 'sent', sent_at = ?, last_error = NULL, claimed_until = NULL, updated_at = ?
     WHERE id = ? AND claimed_until = ?`,
  );

  let delivered = 0;
  for (const { id } of due) {
    const claimTime = new Date();
    let leaseUntil = new Date(claimTime.getTime() + CLAIM_LEASE_MS).toISOString();
    const claimIso = claimTime.toISOString();
    const result = claim.run(leaseUntil, claimIso, id, claimIso, claimIso);
    if (Number(result.changes) !== 1) {
      continue;
    }
    const row = select.get(id) as unknown as NotificationRow;

    // Criterion 5: the lease is renewed while the send is pending, so another run cannot reclaim the notification
    // during a slow delivery. If a renewal finds the claim gone, this run must not record its outcome.
    let claimLost = false;
    const renewTimer = setInterval(() => {
      if (claimLost) {
        return;
      }
      const renewedUntil = new Date(Date.now() + CLAIM_LEASE_MS).toISOString();
      const renewed = renew.run(renewedUntil, row.id, leaseUntil);
      if (Number(renewed.changes) === 1) {
        leaseUntil = renewedUntil;
      } else {
        claimLost = true;
        console.error(`Notification ${row.id} claim was lost during delivery`);
      }
    }, CLAIM_RENEW_MS);
    renewTimer.unref?.();

    let sendError: unknown = null;
    let sendFailed = false;
    try {
      await transport.send({
        notificationId: row.id,
        recipientType: row.recipient_type,
        recipientValue: row.recipient_value,
        event: row.event,
        subject: row.subject,
        body: row.body,
      });
    } catch (err) {
      sendFailed = true;
      sendError = err;
    } finally {
      clearInterval(renewTimer);
    }

    if (claimLost) {
      console.error(`Notification ${row.id} outcome not recorded because its claim was lost`);
      continue;
    }
    if (sendFailed) {
      recordFailure(db, row, sendError, leaseUntil);
      continue;
    }
    const sentAt = new Date().toISOString();
    if (Number(markSent.run(sentAt, sentAt, row.id, leaseUntil).changes) === 1) {
      delivered += 1;
    }
  }
  return delivered;
}

export interface DeliveryWorker {
  runOnce(): Promise<number>;
  stop(): void;
}

// Criterion 3: runs a delivery pass every DELIVERY_INTERVAL_MS. A pass that is still running is reused, so passes never
// overlap inside this process; the claim in deliverDueNotifications protects against any other run.
export function startDeliveryWorker(
  db: DatabaseSync,
  transport: NotificationTransport,
  intervalMs: number = DELIVERY_INTERVAL_MS,
): DeliveryWorker {
  let inFlight: Promise<number> | null = null;

  function runOnce(): Promise<number> {
    if (inFlight === null) {
      inFlight = deliverDueNotifications(db, transport)
        .catch((err: unknown) => {
          console.error('Notification delivery run failed:', err);
          return 0;
        })
        .finally(() => {
          inFlight = null;
        });
    }
    return inFlight;
  }

  const timer = setInterval(() => {
    void runOnce();
  }, intervalMs);

  return {
    runOnce,
    stop: () => clearInterval(timer),
  };
}

// Criterion 7: newest first, at most 100 rows. The body is never selected.
export function listNotifications(db: DatabaseSync, status: NotificationStatus | null): NotificationSummary[] {
  const rows = db
    .prepare(
      `SELECT id, recipient_type, recipient_value, event, subject, status, attempts, last_error, next_attempt_at,
              created_at, sent_at, updated_at
       FROM notifications
       WHERE (? IS NULL OR status = ?)
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(status, status, LIST_LIMIT) as unknown as Omit<NotificationRow, 'body'>[];
  return rows.map((row) => ({
    id: row.id,
    recipientType: row.recipient_type,
    recipientValue: row.recipient_value,
    event: row.event,
    subject: row.subject,
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error,
    nextAttemptAt: row.next_attempt_at,
    createdAt: row.created_at,
    sentAt: row.sent_at,
    updatedAt: row.updated_at,
  }));
}

// AB#1234 (story: Release an approved offer and send the candidate a secure invitation): invitation tokens never appear in
// API responses, so the link in an invitation body is shown with the token removed.
const INVITATION_LINK_PATTERN = /\/invite\/[^\s]+/g;

// Criterion 6: every message the dev transport delivered, newest first, in full (invitation tokens removed).
export function listDevMailbox(db: DatabaseSync): DevMailboxMessage[] {
  const rows = db
    .prepare(
      `SELECT id, notification_id, recipient_type, recipient_value, subject, body, delivered_at
       FROM dev_mailbox
       ORDER BY id DESC`,
    )
    .all() as unknown as DevMailboxRow[];
  return rows.map((row) => ({
    id: row.id,
    notificationId: row.notification_id,
    recipientType: row.recipient_type,
    recipientValue: row.recipient_value,
    subject: row.subject,
    body: row.body.replace(INVITATION_LINK_PATTERN, '/invite/[redacted]'),
    deliveredAt: row.delivered_at,
  }));
}
