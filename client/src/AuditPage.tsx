import { useRef, useState, type FormEvent } from 'react';
import { AuditList } from './AuditList';
import type { Role } from './api';

// AB#1234 (audit log), criterion 7: sys_admin enters an offer id and sees that offer's audit entries.
const OFFER_ID_ERROR = 'Enter a positive whole-number offer id';

function parseOfferId(text: string): number | null {
  if (!/^\d+$/.test(text)) {
    return null;
  }
  const id = Number(text);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export interface AuditPageProps {
  role: Role;
}

export function AuditPage({ role }: AuditPageProps) {
  const [inputValue, setInputValue] = useState('');
  const [offerId, setOfferId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = parseOfferId(inputValue.trim());
    if (id === null) {
      setOfferId(null);
      setError(OFFER_ID_ERROR);
      inputRef.current?.focus();
      return;
    }
    setError('');
    setOfferId(id);
  }

  return (
    <section>
      <h1>Audit log</h1>
      <form onSubmit={handleSubmit} noValidate>
        <div>
          <label htmlFor="audit-offer-id">Offer id (required)</label>
          <br />
          <input
            id="audit-offer-id"
            ref={inputRef}
            type="text"
            inputMode="numeric"
            value={inputValue}
            aria-required={true}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'audit-offer-id-error' : undefined}
            onChange={(event) => setInputValue(event.target.value)}
          />
          {error && <p id="audit-offer-id-error">{error}</p>}
        </div>
        <p>
          <button type="submit">Show audit log</button>
        </p>
      </form>
      {offerId !== null && <AuditList role={role} offerId={offerId} />}
    </section>
  );
}
