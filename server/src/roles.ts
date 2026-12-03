import type express from 'express';

// Only these roles exist.
export const PORTAL_ROLES = ['hr_admin', 'approver'] as const;
export type PortalRole = (typeof PORTAL_ROLES)[number];

// Client pages each role may open. Returned by GET /api/me.
export const PAGES_BY_ROLE: Record<PortalRole, string[]> = {
  hr_admin: ['/offers', '/offers/new', '/offers/:id'],
  approver: ['/offers', '/offers/:id'],
};

// Returns the role of the authenticated caller, or null when no verified identity is established.
// Security: request headers such as X-Portal-Role are caller-controlled and are never read here.
// This repository has no authentication layer yet, so no identity can be verified and every caller
// has no role: role-gated routes return 403 until a trusted identity source is wired into this function.
export function getRole(_req: express.Request): PortalRole | null {
  return null;
}

// AB#179, criterion 4: a route runs only for the listed roles; anything else gets HTTP 403.
export function requireRole(...allowed: PortalRole[]): express.RequestHandler {
  return (req, res, next) => {
    const role = getRole(req);
    if (role === null || !allowed.includes(role)) {
      res.status(403).json({ error: 'FORBIDDEN' });
      return;
    }
    next();
  };
}
