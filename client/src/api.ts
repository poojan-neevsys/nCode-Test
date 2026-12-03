// AB#1234: development-only sign-in. The acting role is sent as X-Portal-Role on every API call.
// This must be replaced by real staff sign-in before production.

export const ROLES = ['hr_admin', 'approver', 'sys_admin'] as const;
export type Role = (typeof ROLES)[number];

export interface Me {
  role: Role;
  pages: string[];
}

const ROLE_STORAGE_KEY = 'hrPortal.devRole';
const DEFAULT_ROLE: Role = 'hr_admin';

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function getStoredRole(): Role {
  try {
    const stored = window.localStorage.getItem(ROLE_STORAGE_KEY);
    if (isRole(stored)) {
      return stored;
    }
  } catch {
    // Storage can be unavailable (for example in private modes); fall back to the default role.
  }
  return DEFAULT_ROLE;
}

export function storeRole(role: Role): void {
  try {
    window.localStorage.setItem(ROLE_STORAGE_KEY, role);
  } catch {
    // The choice still applies for this page view when storage is unavailable.
  }
}

export function apiFetch(path: string, role: Role): Promise<Response> {
  return fetch(path, { headers: { 'X-Portal-Role': role } });
}

export async function fetchMe(role: Role): Promise<Me> {
  const res = await apiFetch('/api/me', role);
  if (!res.ok) {
    throw new Error(`GET /api/me failed with status ${res.status}`);
  }
  return (await res.json()) as Me;
}

// AB#1234, criteria 2 to 7: offer and manager shapes returned by the server.
export interface Manager {
  id: number;
  name: string;
  email: string;
}

// AB#1234 (story: Link an offer to an open job requisition), criteria 2 and 4: requisition shape returned by the server.
export interface RequisitionSummary {
  id: number;
  number: string;
  jobTitle: string;
  department: string;
}

// AB#1234 (story: Record annual compensation that only permitted roles can see), criteria 5 and 6: returned by GET /api/offers/:id
// for hr_admin and approver only. Null when none is recorded.
export interface Compensation {
  annualAmount: number;
  currency: 'USD' | 'INR';
}

export interface Offer {
  id: number;
  status: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  joiningDate: string | null;
  managerId: number | null;
  requisitionId: number | null;
  requisition: RequisitionSummary | null;
  // AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 4: null when no template is chosen.
  templateId: number | null;
  // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 4: the comment of the latest status change.
  reviewComment?: string | null;
  compensation?: Compensation | null;
  // AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criterion 8: the version number
  // of the current version (null before release) and the delivery status of the latest invitation (null before release).
  currentVersion?: number | null;
  invitationStatus?: InvitationStatus | null;
  // AB#1234 (story: Freeze and resume an offer with a reason), criterion 7: the frozen flag, and the reason and time
  // (null unless frozen). Returned by GET /api/offers/:id and by every action response.
  frozen?: boolean;
  frozenReason?: string | null;
  frozenAt?: string | null;
  // AB#1234 (story: Revert an offer to draft for correction), criterion 6: the reverted marker, shown on a draft until the
  // next submit (null otherwise). Returned by GET /api/offers/:id and by every action response.
  revertedReason?: string | null;
  revertedAt?: string | null;
  // AB#1234 (story: Candidate accepts the current offer version), criterion 6: null until the candidate accepts.
  candidateResponse?: CandidateResponseSummary | null;
  // AB#1234 (story: Candidate declines the offer with a reason), criterion 6: null until the candidate declines.
  candidateDecline?: CandidateDeclineSummary | null;
  // AB#1234 (story: Candidate requests corrections or accepts with conditions), criterion 7: null until the candidate asks.
  candidateRequest?: CandidateRequestSummary | null;
  // AB#1234 (story: HR Admin decides on a candidate request and revises or keeps the offer), criterion 7: every candidate
  // request, newest first, with HR's decision on each. Returned by GET /api/offers/:id and by the decision route.
  candidateRequests?: CandidateRequestRecord[];
  createdAt: string;
  updatedAt: string;
}

export type InvitationStatus = 'queued' | 'sent' | 'failed';

// AB#1234 (story: Maintain offer letter templates and preview the letter), criteria 1 to 4: returned by GET /api/templates.
// hr_admin and approver receive active templates only.
export interface Template {
  id: number;
  name: string;
  body: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

// AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 5: returned by GET /api/offers/:id/preview.
export interface LetterPreview {
  text: string;
  missing: string[];
}

export interface OfferWarning {
  code: 'DUPLICATE_EMAIL';
  offerId: number;
}

export interface SavedOffer extends Offer {
  warnings: OfferWarning[];
}

export interface OfferErrorBody {
  error?: string;
  errors?: Record<string, string>;
  status?: string;
}

// AB#1234 audit log story, criteria 3 and 4: hr_admin sees values as well; sys_admin gets field names only.
export type AuditValue = string | number | null;

export interface AuditChange {
  field: string;
  oldValue?: AuditValue;
  newValue?: AuditValue;
}

export interface AuditEntry {
  id: number;
  entityType: string;
  entityId: number;
  action: 'created' | 'updated' | 'compensation_updated' | 'status_changed' | 'invitation_sent' | 'signed_in';
  actor: string;
  occurredAt: string;
  offerVersion: number | null;
  changes: AuditChange[];
}

export async function fetchAuditEntries(role: Role, offerId: number): Promise<AuditEntry[]> {
  const res = await apiFetch(`/api/audit?entityType=offer&entityId=${offerId}`, role);
  if (!res.ok) {
    throw new Error(`GET /api/audit failed with status ${res.status}`);
  }
  const data = (await res.json()) as { items: AuditEntry[] };
  return data.items;
}

// AB#1234 (story: Show a lifecycle tracker on each offer), criteria 1 and 6: returned by GET /api/offers/:id/timeline.
// The frozen and reverted markers are null unless set. Events are status changes, newest first.
export type TimelineStageState = 'done' | 'current' | 'upcoming';

export interface TimelineStage {
  name: string;
  state: TimelineStageState;
}

export interface TimelineMarker {
  reason: string | null;
  time: string | null;
}

export interface TimelineEvent {
  action: string;
  actor: string;
  time: string;
}

export interface OfferTimeline {
  status: string;
  stages: TimelineStage[];
  frozen: TimelineMarker | null;
  reverted: TimelineMarker | null;
  events: TimelineEvent[];
}

export async function fetchOfferTimeline(role: Role, offerId: number): Promise<OfferTimeline> {
  const res = await apiFetch(`/api/offers/${offerId}/timeline`, role);
  if (!res.ok) {
    throw new Error(`GET /api/offers/${offerId}/timeline failed with status ${res.status}`);
  }
  return (await res.json()) as OfferTimeline;
}

// AB#1234 (story: Candidate views the current offer version), criteria 1 to 4: returned by GET /api/candidate/offer.
// isCurrent is false while HR is revising the offer; the latest version is then shown read-only.
export interface CandidateOffer {
  status: string;
  // AB#1234 (story: Freeze and resume an offer with a reason), criterion 4: true while HR has the offer paused.
  frozen: boolean;
  canRespond: boolean;
  isCurrent: boolean;
  version: {
    number: number;
    releasedAt: string;
  };
  terms: {
    firstName: string;
    lastName: string;
    jobTitle: string | null;
    department: string | null;
    joiningDate: string | null;
    managerName: string | null;
    annualAmount: number | null;
    currency: string | null;
  };
  letterText: string;
  // AB#1234 (story: Candidate accepts the current offer version), criterion 7: null until the candidate accepts.
  acceptedAt: string | null;
  // AB#1234 (story: Candidate declines the offer with a reason), criterion 5: null until the candidate declines.
  declinedAt: string | null;
}

// AB#1234 (story: Candidate accepts the current offer version), criterion 6: the candidate's latest accept response,
// shown on /offers/:id. Null when the candidate has not accepted.
export interface CandidateResponseSummary {
  versionNumber: number;
  text: string | null;
  respondedAt: string;
}

// AB#1234 (story: Candidate declines the offer with a reason), criterion 6: the candidate's latest decline, shown on
// /offers/:id with its reason, version and time. Null when the candidate has not declined.
export interface CandidateDeclineSummary {
  versionNumber: number;
  text: string | null;
  respondedAt: string;
}

// AB#1234 (story: Candidate requests corrections or accepts with conditions), criterion 7: the candidate's latest request,
// shown on /offers/:id with its type, text, version and time. Null when the candidate has not asked for anything.
export interface CandidateRequestSummary {
  type: 'corrections' | 'conditional';
  versionNumber: number;
  text: string | null;
  respondedAt: string;
}

// AB#1234 (story: HR Admin decides on a candidate request and revises or keeps the offer), criterion 7: HR's decision on a
// candidate request, with the note, role and time it was recorded.
export interface CandidateRequestDecision {
  decision: 'revise' | 'keep';
  note: string;
  role: string;
  decidedAt: string;
}

// AB#1234 (story: HR Admin decides on a candidate request and revises or keeps the offer), criterion 7: one candidate request
// with its decision, or null while it is waiting for HR.
export interface CandidateRequestRecord {
  id: number;
  type: 'corrections' | 'conditional';
  versionNumber: number;
  text: string | null;
  respondedAt: string;
  decision: CandidateRequestDecision | null;
}

// Notifications story, criterion 7: returned by GET /api/notifications (sys_admin). The body is never sent.
export interface NotificationItem {
  id: number;
  recipientType: 'candidate_email' | 'staff_role';
  recipientValue: string;
  event: string;
  subject: string;
  status: 'queued' | 'sent' | 'failed';
  attempts: number;
  lastError: string | null;
  nextAttemptAt: string;
  createdAt: string;
  sentAt: string | null;
  updatedAt: string;
}

export async function fetchNotifications(role: Role, status: string): Promise<NotificationItem[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : '';
  const res = await apiFetch(`/api/notifications${query}`, role);
  if (!res.ok) {
    throw new Error(`GET /api/notifications failed with status ${res.status}`);
  }
  const data = (await res.json()) as { items: NotificationItem[] };
  return data.items;
}

export function sendJson(path: string, role: Role, method: 'POST' | 'PUT', body: unknown): Promise<Response> {
  return fetch(path, {
    method,
    headers: { 'X-Portal-Role': role, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export async function readJson<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}
