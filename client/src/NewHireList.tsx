import { useEffect, useState, type ChangeEvent } from 'react';
import { Link, navigateTo } from './navigation';
import { portalHeaders } from './role';

interface NewHire {
  id: number;
  fullName: string;
  jobTitle: string;
  department: string;
  startDate: string;
  status: string;
  requisitionNumber: string | null;
}

export type ListState =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'ready'; items: NewHire[] };

function isNewHire(value: unknown): value is NewHire {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === 'number' &&
    typeof candidate.fullName === 'string' &&
    typeof candidate.jobTitle === 'string' &&
    typeof candidate.department === 'string' &&
    typeof candidate.startDate === 'string' &&
    typeof candidate.status === 'string' &&
    (candidate.requisitionNumber === null || typeof candidate.requisitionNumber === 'string')
  );
}

// AB#search-sort, criteria 1 and 2: the optional search text and sort key sent to the API.
export interface ListParams {
  q?: string;
  sort?: string;
}

export async function loadNewHires(signal: AbortSignal, params: ListParams = {}): Promise<ListState> {
  try {
    const query = new URLSearchParams();
    if (params.q) {
      query.set('q', params.q);
    }
    if (params.sort) {
      query.set('sort', params.sort);
    }
    const suffix = query.toString();
    const response = await fetch(suffix === '' ? '/api/new-hires' : `/api/new-hires?${suffix}`, {
      signal,
      headers: portalHeaders(),
    });
    if (!response.ok) {
      return { kind: 'failed' };
    }
    const body: unknown = await response.json();
    if (Array.isArray(body) && body.every(isNewHire)) {
      return { kind: 'ready', items: body };
    }
  } catch {
    // Fall through to the failed state below.
  }
  return { kind: 'failed' };
}

// Statuses are stored in lower case; show them with a capital first letter and spaces for underscores.
export function statusLabel(status: string): string {
  const words = status.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// AB#status-workflow, criterion 10: the statuses offered by the list filter.
// AB#edit-hold-release, criterion 13: on_hold and released are offered too.
export const STATUS_FILTERS = ['draft', 'in_review', 'returned', 'approved', 'on_hold', 'released'] as const;

// AB#search-sort, criterion 4: the sort keys the list offers. An empty value means newest first.
export const SORT_KEYS = ['name', 'startDate'] as const;

// Visual design story, criteria 4 and 5: a status is shown as a coloured badge that always includes its text.
// Each known status has its own colour class; an unknown status gets the neutral style.
export function StatusBadge({ status }: { status: string }) {
  if (status === '') {
    return <>-</>;
  }
  const variant = (STATUS_FILTERS as readonly string[]).includes(status) ? status : 'unknown';
  return <span className={`status-badge status-${variant}`}>{statusLabel(status)}</span>;
}

// The filter is kept in the address bar as ?status=. An unknown value means no filter.
function readStatusFilter(): string {
  const value = new URLSearchParams(window.location.search).get('status') ?? '';
  return (STATUS_FILTERS as readonly string[]).includes(value) ? value : '';
}

// AB#search-sort, criteria 1 and 4: the search text is kept as ?q= and the sort choice as ?sort=.
// An unknown sort value means the default order.
function readSortKey(value: string | null): string {
  return value !== null && (SORT_KEYS as readonly string[]).includes(value) ? value : '';
}

// Everything the list page keeps in the address bar.
export interface ListUrlState {
  status: string;
  q: string;
  sort: string;
}

export function readListUrl(): ListUrlState {
  const params = new URLSearchParams(window.location.search);
  return {
    status: readStatusFilter(),
    q: params.get('q') ?? '',
    sort: readSortKey(params.get('sort')),
  };
}

// The address for a list state. Empty values are left out of the query string.
export function listPath(state: ListUrlState): string {
  const params = new URLSearchParams();
  if (state.status !== '') {
    params.set('status', state.status);
  }
  if (state.q !== '') {
    params.set('q', state.q);
  }
  if (state.sort !== '') {
    params.set('sort', state.sort);
  }
  const query = params.toString();
  return query === '' ? '/new-hires' : `/new-hires?${query}`;
}

export function NewHireListPage() {
  const [state, setState] = useState<ListState>({ kind: 'loading' });
  const [list, setList] = useState<ListUrlState>(readListUrl);
  const searching = list.q.trim() !== '';

  // The search and sort are applied by the API, so the list is fetched again when either changes.
  useEffect(() => {
    const controller = new AbortController();
    loadNewHires(controller.signal, { q: list.q, sort: list.sort }).then((result) => {
      if (!controller.signal.aborted) {
        setState(result);
      }
    });
    return () => controller.abort();
  }, [list.q, list.sort]);

  // navigateTo and the browser's back and forward buttons both change the list state this way.
  useEffect(() => {
    const onLocationChange = () => setList(readListUrl());
    window.addEventListener('popstate', onLocationChange);
    window.addEventListener('locationchange', onLocationChange);
    return () => {
      window.removeEventListener('popstate', onLocationChange);
      window.removeEventListener('locationchange', onLocationChange);
    };
  }, []);

  function chooseStatus(event: ChangeEvent<HTMLSelectElement>) {
    navigateTo(listPath({ ...list, status: event.target.value }));
  }

  function chooseSort(event: ChangeEvent<HTMLSelectElement>) {
    navigateTo(listPath({ ...list, sort: event.target.value }));
  }

  // AB#search-sort, criterion 1: typing updates the list and the address bar. The address is replaced,
  // not pushed, so each keystroke does not add a history entry.
  function typeSearch(event: ChangeEvent<HTMLInputElement>) {
    const next = { ...list, q: event.target.value };
    setList(next);
    window.history.replaceState({}, '', listPath(next));
  }

  const visibleItems =
    state.kind === 'ready'
      ? state.items.filter((item) => list.status === '' || item.status === list.status)
      : [];

  return (
    <main>
      <h1>New hires</h1>
      <p>
        <Link to="/new-hires/new" className="btn btn-primary">
          Add new hire
        </Link>
      </p>
      {state.kind === 'loading' && <p role="status" className="state-loading">Loading new hires...</p>}
      {state.kind === 'failed' && <p role="alert">Could not load new hires. Try again later.</p>}
      {state.kind === 'ready' && state.items.length === 0 && !searching && (
        <div className="empty-state">
          <p>No new hires yet.</p>
          <p>
            <Link to="/new-hires/new" className="btn btn-primary">
              Add the first new hire
            </Link>
          </p>
        </div>
      )}
      {state.kind === 'ready' && (state.items.length > 0 || searching) && (
        <>
          <div className="toolbar">
            <label htmlFor="search-name">Search by name</label>
            <input
              id="search-name"
              name="q"
              type="search"
              value={list.q}
              onChange={typeSearch}
              autoComplete="off"
            />
            <label htmlFor="sort-order">Sort by</label>
            <select id="sort-order" name="sort" value={list.sort} onChange={chooseSort}>
              <option value="">Newest first</option>
              <option value="name">Name</option>
              <option value="startDate">Start date</option>
            </select>
            <label htmlFor="status-filter">Status</label>
            <select id="status-filter" name="status" value={list.status} onChange={chooseStatus}>
              <option value="">All statuses</option>
              {STATUS_FILTERS.map((status) => (
                <option key={status} value={status}>
                  {statusLabel(status)}
                </option>
              ))}
            </select>
          </div>
          {visibleItems.length === 0 && state.items.length === 0 ? (
            // AB#search-sort, criterion 6: a search with no matches says so and offers a way to clear it.
            <div className="empty-state" role="status">
              <p>{`No new hires match "${list.q.trim()}".`}</p>
              <p>
                <Link to={listPath({ ...list, q: '' })} className="btn btn-secondary">
                  Clear search
                </Link>
              </p>
            </div>
          ) : visibleItems.length === 0 ? (
            // Visual design story, criterion 10: the filtered-empty state offers a next step.
            <div className="empty-state" role="status">
              <p>{`No new hires with status ${statusLabel(list.status)}.`}</p>
              <p>
                <Link to={listPath({ ...list, status: '' })} className="btn btn-secondary">
                  Show all statuses
                </Link>
              </p>
            </div>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Job title</th>
                    <th scope="col">Department</th>
                    <th scope="col">Requisition</th>
                    <th scope="col">Start date</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleItems.map((item) => (
                    <tr key={item.id}>
                      <td>
                        {/* AB#comp-view, criterion 6: selecting a row opens its detail page. */}
                        <Link to={`/new-hires/${item.id}`}>{item.fullName}</Link>
                      </td>
                      <td>{item.jobTitle}</td>
                      <td>{item.department}</td>
                      <td>{item.requisitionNumber ?? '-'}</td>
                      <td>{item.startDate}</td>
                      <td>
                        <StatusBadge status={item.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <p>
        <Link to="/">Back to home</Link>
      </p>
    </main>
  );
}
