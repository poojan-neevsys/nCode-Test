import { useEffect, useRef, useState, type FormEvent } from 'react';
import { fetchAuditEntries, type AuditEntry, type Role } from './api';

type LoadState = 'loading' | 'ready' | 'error';

interface AuditListProps {
  role: Role;
  entityId: string;
}

// AB#1234 (audit log story), criteria 7 and 8: lists the audit entries of one offer, newest first.
export function AuditList({ role, entityId }: AuditListProps) {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loadState, setLoadState] = useState<LoadState>('loading');

  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    fetchAuditEntries(role, 'offer', entityId)
      .then((data) => {
        if (!cancelled) {
          setEntries(data);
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
  }, [role, entityId]);

  if (loadState === 'loading') {
    return <p role="status">Loading audit entries…</p>;
  }
  if (loadState === 'error') {
    return <p role="alert">The audit entries could not be loaded. Refresh the page to try again.</p>;
  }
  if (entries.length === 0) {
    return <p>No audit entries for this offer.</p>;
  }
  return (
    <table>
      <caption>Audit entries, newest first</caption>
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
            <td>{entry.occurredAt}</td>
            <td>{entry.actor}</td>
            <td>{entry.action}</td>
            <td>{entry.changes.map((change) => change.field).join(', ')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// AB#1234 (audit log story), criterion 8: sys_admin page that looks up the audit entries of an offer id.
export function AuditPage({ role }: { role: Role }) {
  const [draftId, setDraftId] = useState('');
  const [offerId, setOfferId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = draftId.trim();
    if (trimmed === '') {
      setOfferId(null);
      setError('Enter an offer id.');
      inputRef.current?.focus();
      return;
    }
    setError(null);
    setOfferId(trimmed);
  }

  return (
    <section>
      <h1>Audit log</h1>
      <form onSubmit={handleSubmit} noValidate>
        <div>
          <label htmlFor="audit-offer-id">Offer id</label>{' '}
          <input
            id="audit-offer-id"
            ref={inputRef}
            type="text"
            value={draftId}
            onChange={(event) => setDraftId(event.target.value)}
            aria-invalid={error !== null}
            aria-describedby={error !== null ? 'audit-offer-id-error' : undefined}
          />{' '}
          <button type="submit">Show entries</button>
        </div>
        {error !== null && (
          <p id="audit-offer-id-error" role="alert">
            {error}
          </p>
        )}
      </form>
      {offerId !== null && <AuditList role={role} entityId={offerId} />}
    </section>
  );
}
