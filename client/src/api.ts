export type PortalRole = 'hr_admin' | 'approver';

export interface Offer {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  joiningDate: string | null;
  managerId: number | null;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface OfferWarning {
  code: 'DUPLICATE_EMAIL';
  offerId: number;
}

export interface SavedOffer extends Offer {
  warnings: OfferWarning[];
}

export interface Manager {
  id: number;
  name: string;
  email: string;
}

export interface OfferPayload {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  joiningDate: string;
  managerId: number | null;
}

export interface FieldErrors {
  [field: string]: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;

  constructor(status: number, body: unknown) {
    super(`Request failed with status ${status}`);
    this.status = status;
    this.body = body;
  }
}

// The server derives the caller's role from its own identity check; the client never sends a role.
export async function apiRequest<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(response.status, data);
  }
  return data as T;
}

export function fieldErrorsFrom(body: unknown): FieldErrors {
  const errors = (body as { errors?: unknown } | null)?.errors;
  return typeof errors === 'object' && errors !== null ? (errors as FieldErrors) : {};
}
