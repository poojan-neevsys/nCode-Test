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
  // AB#1234, criterion 6 (offers): only hr_admin writes offers; hr_admin and approver read them.
  'GET /api/offers': ['hr_admin', 'approver'],
  'GET /api/offers/:id': ['hr_admin', 'approver'],
  // AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criterion 6: the versions of an offer.
  'GET /api/offers/:id/versions': ['hr_admin', 'approver'],
  // AB#1234 (story: Show a lifecycle tracker on each offer), criterion 1: the stages, markers and events of an offer; sys_admin gets 403.
  'GET /api/offers/:id/timeline': ['hr_admin', 'approver'],
  // AB#1234 (story: Download each released offer version as a PDF), criterion 1 and 4: the PDF of one version; sys_admin gets 403.
  'GET /api/offers/:id/versions/:n/pdf': ['hr_admin', 'approver'],
  // AB#1234 (story: Candidate signs in securely from the invitation link), criterion 7: hr_admin sends a new invitation; others get 403.
  'POST /api/offers/:id/invitation': ['hr_admin'],
  // AB#1234 (story: HR Admin decides on a candidate request and revises or keeps the offer), criterion 6: only hr_admin
  // records a decision; approver and sys_admin get 403.
  'POST /api/offers/:id/responses/:responseId/decision': ['hr_admin'],
  'POST /api/offers': ['hr_admin'],
  'PUT /api/offers/:id': ['hr_admin'],
  // AB#1234 (story: Record annual compensation that only permitted roles can see), criterion 2: only hr_admin sets compensation.
  'PUT /api/offers/:id/compensation': ['hr_admin'],
  // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criteria 1 and 3 to 7: hr_admin and
  // approver post actions; the handler checks the role of each action (submit: hr_admin; approve, request_changes: approver).
  'POST /api/offers/:id/actions': ['hr_admin', 'approver'],
  // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 8: the approver's queue.
  'GET /api/approvals': ['approver'],
  'GET /api/managers': ['hr_admin', 'approver'],
  // AB#1234 (story: Link an offer to an open job requisition), criterion 2: hr_admin and approver search open requisitions.
  'GET /api/requisitions': ['hr_admin', 'approver'],
  // AB#1234 audit log story, criterion 3: hr_admin and sys_admin read the audit log; approver is refused.
  'GET /api/audit': ['hr_admin', 'sys_admin'],
  // AB#1234 (story: Maintain offer letter templates and preview the letter), criteria 3 and 4: sys_admin maintains
  // templates; hr_admin and approver read active templates only (the handler filters the list by role).
  'GET /api/templates': ['hr_admin', 'approver', 'sys_admin'],
  'POST /api/templates': ['sys_admin'],
  'PUT /api/templates/:id': ['sys_admin'],
  // AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 5: the letter for an offer.
  'GET /api/offers/:id/preview': ['hr_admin', 'approver'],
  // Notifications story, criterion 7: sys_admin reads the notification list (no body).
  'GET /api/notifications': ['sys_admin'],
  // Notifications story, criterion 6: the dev mailbox is readable by every staff role outside production.
  'GET /api/dev/mailbox': ROLES,
};

// Pages a role may open. "/" is always visible to every valid role.
// Pages with ":id" are dynamic segments; the client matches them against the real path.
export const PAGE_PERMISSIONS: ReadonlyArray<{ path: string; roles: readonly Role[] }> = [
  { path: '/', roles: ROLES },
  { path: '/offers', roles: ['hr_admin', 'approver'] },
  { path: '/offers/new', roles: ['hr_admin'] },
  { path: '/offers/:id', roles: ['hr_admin', 'approver'] },
  // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 8: approver's queue.
  { path: '/approvals', roles: ['approver'] },
  // AB#1234 audit log story, criterion 7: sys_admin looks up the audit log by offer id.
  { path: '/audit', roles: ['sys_admin'] },
  // AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 8: sys_admin maintains templates.
  { path: '/templates', roles: ['sys_admin'] },
  // Notifications story, criterion 8: sys_admin sees the notification list.
  { path: '/notifications', roles: ['sys_admin'] },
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
