import { useEffect, useState } from 'react';
import { apiFetch, readJson, type AuditChange, type AuditEntry, type Role } from './api';

// AB#1234 (audit log), criteria 7 and 8: the audit entries for one offer, newest first.
// hr_admin sees old and new values; sys_admin sees the changed field names only.
type LoadState = 'loading' | 'ready' | 'error';

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function formatValue(value: string | number | null): string {
  return value === null ? '(empty)' : String(value);
}

function ChangedFields({ entry }: { entry: AuditEntry }) {
  if (entry.changes) {
    return (
      <ul>
        {entry.changes.map((change: AuditChange) => (
          <li key={change.field}>
            {change.field}: {formatValue(change.oldValue)} to {formatValue(change.newValue)}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <ul>
      {entry.changedFields.map((field) => (
        <li key={field}>{field}</li>
      ))}
    </ul>
  );
}

export interface AuditListProps {
  role: Role;
  offerId: number;
  // Changing this value reloads the list, for example after a save.
  refreshKey?: number;
}

export function AuditList({ role, offerId, refreshKey = 0 }: AuditListProps) {
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [entries, setEntries] = useState<AuditEntry[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    apiFetch(`/api/audit?entityType=offer&entityId=${offerId}`, role)
      .then(async (res) => {
        const data = res.ok ? await readJson<{ items: AuditEntry[] }>(res) : null;
        if (cancelled) {
          return;
        }
        if (!data) {
          setLoadState('error');
          return;
        }
        setEntries(data.items);
        setLoadState('ready');
      })
      .catch(() => {
        if (!cancelled) {
          setLoadState('error');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [role, offerId, refreshKey]);

  return (
    <section>
      <h2>Audit history</h2>
      {loadState === 'loading' && <p role="status">Loading audit entries…</p>}
      {loadState === 'error' && (
        <p role="alert">Audit entries could not be loaded. Refresh the page to try again.</p>
      )}
      {loadState === 'ready' && entries.length === 0 && <p>No audit entries for this offer yet.</p>}
      {loadState === 'ready' && entries.length > 0 && (
        <table>
          <caption>Changes to offer {offerId}, most recent first</caption>
          <thead>
            <tr>
              <th scope="col">Time</th>
              <th scope="col">Actor</th>
              <th scope="col">Action</th>
              <th scope="col">Changed fields</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr key={entry.id}>
                <td>{formatDateTime(entry.occurredAt)}</td>
                <td>{entry.actor}</td>
                <td>{entry.action}</td>
                <td>
                  <ChangedFields entry={entry} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
