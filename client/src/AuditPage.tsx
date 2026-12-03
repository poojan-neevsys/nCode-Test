import { useState, type FormEvent } from 'react';
import { AuditLog } from './AuditLog';
import type { Role } from './api';

// AB#1234 audit log story, criterion 7: sys_admin enters an offer id and sees that offer's audit entries.
const ID_ERROR_ID = 'audit-offer-id-error';

export interface AuditPageProps {
  role: Role;
}

export function AuditPage({ role }: AuditPageProps) {
  const [draftId, setDraftId] = useState('');
  const [offerId, setOfferId] = useState<number | null>(null);
  const [idError, setIdError] = useState('');

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draftId.trim();
    const id = /^\d+$/.test(text) ? Number(text) : NaN;
    if (!Number.isSafeInteger(id) || id <= 0) {
      setIdError('Enter a positive whole number for the offer id');
      setOfferId(null);
      document.getElementById('audit-offer-id')?.focus();
      return;
    }
    setIdError('');
    setOfferId(id);
  }

  return (
    <section>
      <h1>Audit log</h1>
      <form onSubmit={handleSubmit} noValidate>
        <div>
          <label htmlFor="audit-offer-id">Offer id</label>
          <br />
          <input
            id="audit-offer-id"
            type="text"
            inputMode="numeric"
            value={draftId}
            aria-invalid={idError ? true : undefined}
            aria-describedby={idError ? ID_ERROR_ID : undefined}
            onChange={(event) => setDraftId(event.target.value)}
          />
          {idError && <p id={ID_ERROR_ID}>{idError}</p>}
        </div>
        <p>
          <button type="submit">Show audit entries</button>
        </p>
      </form>
      {offerId !== null && <AuditLog key={offerId} role={role} offerId={offerId} />}
    </section>
  );
}
