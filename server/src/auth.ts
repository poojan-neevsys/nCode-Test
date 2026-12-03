import express from 'express';
import { ROLE_HEADER, canUseRoute, isRole, type Role } from './permissions';

export type StaffMethod = 'GET' | 'POST' | 'PUT';

// AB#1234, criteria 1 to 3: every staff route is registered through this helper, so the role check and
// the permission map key ("METHOD /api/path") are always applied. JSON bodies are parsed only after the
// role check, so a request from a role that may not use the route is refused first.
export function registerStaffRoute(
  app: express.Express,
  method: StaffMethod,
  routePath: string,
  ...handlers: express.RequestHandler[]
): void {
  const guard = requireStaffRole(`${method} ${routePath}`);
  if (method === 'GET') {
    app.get(routePath, guard, ...handlers);
    return;
  }
  if (method === 'POST') {
    app.post(routePath, guard, express.json(), ...handlers);
    return;
  }
  app.put(routePath, guard, express.json(), ...handlers);
}

// AB#1234, criteria 1 and 2: each registered staff route checks the development role header.
// Missing or unknown role -> 401 UNAUTHENTICATED. Role not allowed on this route -> 403 FORBIDDEN.
// Attached per route (not per /api prefix) so unknown /api paths still return 404 NOT_FOUND.
export function requireStaffRole(routeKey: string): express.RequestHandler {
  return (req, res, next) => {
    const header = req.get(ROLE_HEADER);
    if (!isRole(header)) {
      res.status(401).json({ error: 'UNAUTHENTICATED' });
      return;
    }
    if (!canUseRoute(header, routeKey)) {
      res.status(403).json({ error: 'FORBIDDEN' });
      return;
    }
    res.locals.role = header as Role;
    next();
  };
}
