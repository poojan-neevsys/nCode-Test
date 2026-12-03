// AB#1234 (story: limit every page and API call to the staff role).
// Development-only sign-in: the acting role comes from the X-Portal-Role header.
// This must be replaced by real staff sign-in before production.

export const ROLES = ['hr_admin', 'approver', 'sys_admin'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_HEADER = 'X-Portal-Role';

// Assumed until Q-025 is answered. Later stories extend these maps.
// hr_admin manages offers, approver reads offers and decides approvals,
// sys_admin manages templates and reads the audit log and notifications (no offers).

// Keys are "METHOD /api/path". A registered staff route with no entry here is denied to every role.
export const ROUTE_PERMISSIONS: Readonly<Record<string, readonly Role[]>> = {
  'GET /api/me': ROLES,
  // AB#1234 (audit log story), criterion 5: hr_admin and sys_admin read the audit log. approver gets 403.
  'GET /api/audit': ['hr_admin', 'sys_admin'],
};

// Pages a role may open. "/" is always visible to every valid role.
// AB#1234 (audit log story), criterion 7: /audit is the sys_admin audit page.
export const PAGE_PERMISSIONS: ReadonlyArray<{ path: string; roles: readonly Role[] }> = [
  { path: '/', roles: ROLES },
  { path: '/audit', roles: ['sys_admin'] },
];

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function canUseRoute(role: Role, routeKey: string): boolean {
  const allowed = ROUTE_PERMISSIONS[routeKey];
  return allowed !== undefined && allowed.includes(role);
}

// AB#1234, criterion 4: pages are built from the map and always include "/".
export function pagesForRole(role: Role): string[] {
  const pages = PAGE_PERMISSIONS.filter((page) => page.roles.includes(role)).map((page) => page.path);
  if (!pages.includes('/')) {
    pages.unshift('/');
  }
  return pages;
}
