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

// AB#1234 (audit log story), criterion 7: one audit entry. Values are only present for hr_admin.
export interface AuditChange {
  field: string;
  oldValue?: unknown;
  newValue?: unknown;
}

export interface AuditEntry {
  id: number;
  entityType: string;
  entityId: string;
  action: 'created' | 'updated';
  actor: string;
  occurredAt: string;
  offerVersion: number | null;
  changes: AuditChange[];
}

export async function fetchAuditEntries(role: Role, entityType: string, entityId: string): Promise<AuditEntry[]> {
  const params = new URLSearchParams({ entityType, entityId });
  const res = await apiFetch(`/api/audit?${params.toString()}`, role);
  if (!res.ok) {
    throw new Error(`GET /api/audit failed with status ${res.status}`);
  }
  const body = (await res.json()) as { entries: AuditEntry[] };
  return body.entries;
}
