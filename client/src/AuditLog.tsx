import { useEffect, useState } from 'react';
import { fetchAuditEntries, type AuditEntry, type Role } from './api';

// AB#1234 audit log story, criteria 6 and 7: the audit list for one offer, newest first.
// Field names are shown for every role; values are never rendered here.
type LoadState = 'loading' | 'ready' | 'error';

const FIELD_LABELS: Record<string, string> = {
  firstName: 'First name',
  lastName: 'Last name',
  email: 'Email',
  phone: 'Phone',
  joiningDate: 'Joining date',
  managerId: 'Manager',
  // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 5.
  status: 'Status',
  comment: 'Comment',
  // AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criterion 6 and
  // AB#1234 (story: Candidate signs in securely from the invitation link), criterion 5.
  invitation: 'Invitation',
  session: 'Session',
};

const ACTION_LABELS: Record<AuditEntry['action'], string> = {
  created: 'Created',
  updated: 'Updated',
  // AB#1234 (story: Record annual compensation that only permitted roles can see), criterion 8: no amount is shown.
  compensation_updated: 'Compensation updated',
  // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 5.
  status_changed: 'Status changed',
  // AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criterion 6.
  invitation_sent: 'Invitation sent',
  // AB#1234 (story: Candidate signs in securely from the invitation link), criterion 5.
  signed_in: 'Candidate signed in',
};

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export interface AuditLogProps {
  role: Role;
  offerId: number;
}

export function AuditLog({ role, offerId }: AuditLogProps) {
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [entries, setEntries] = useState<AuditEntry[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    fetchAuditEntries(role, offerId)
      .then((items) => {
        if (!cancelled) {
          setEntries(items);
          setLoadState('ready');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadState('error');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [role, offerId]);

  return (
    <section aria-labelledby="audit-log-heading">
      <h2 id="audit-log-heading">Audit</h2>
      {loadState === 'loading' && <p role="status">Loading audit entries…</p>}
      {loadState === 'error' && <p role="alert">The audit entries could not be loaded. Refresh the page to try again.</p>}
      {loadState === 'ready' && entries.length === 0 && <p>No audit entries for this offer.</p>}
      {loadState === 'ready' && entries.length > 0 && (
        <table>
          <caption>Changes to this offer, newest first</caption>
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
                <td>{ACTION_LABELS[entry.action] ?? entry.action}</td>
                <td>{entry.changes.map((change) => FIELD_LABELS[change.field] ?? change.field).join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
