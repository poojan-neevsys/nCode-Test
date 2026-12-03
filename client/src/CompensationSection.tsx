import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { readJson, sendJson, type Compensation, type OfferErrorBody, type Role } from './api';

// AB#1234 (story: Record annual compensation that only permitted roles can see), criteria 6, 7 and 9:
// the Compensation section on /offers/:id. Only hr_admin sees the Edit control, and only while the offer is a draft.
const CURRENCY_OPTIONS: Compensation['currency'][] = ['USD', 'INR'];
const AMOUNT_ID = 'offer-compensation-amount';
const CURRENCY_ID = 'offer-compensation-currency';

// Groups the digits in threes with commas, for example 1250000 becomes 1,250,000.
export function formatAmount(amount: number): string {
  return String(amount).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

interface CompensationErrors {
  annualAmount?: string;
  currency?: string;
}

type CompensationBody = OfferErrorBody & { compensation?: Compensation };

export interface CompensationSectionProps {
  role: Role;
  offerId: number;
  offerStatus: string | null;
  compensation: Compensation | null;
  onSaved: (compensation: Compensation) => void;
}

export function CompensationSection({ role, offerId, offerStatus, compensation, onSaved }: CompensationSectionProps) {
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<Compensation['currency']>('USD');
  const [errors, setErrors] = useState<CompensationErrors>({});
  const [formError, setFormError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);
  const currencyRef = useRef<HTMLSelectElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef(false);
  // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 5: draft and changes_requested.
  const canEdit = role === 'hr_admin' && (offerStatus === 'draft' || offerStatus === 'changes_requested');

  // Focus moves into the editor when it opens, and back to the Edit button when it closes.
  useEffect(() => {
    if (editing) {
      amountRef.current?.focus();
    } else if (returnFocusRef.current) {
      returnFocusRef.current = false;
      editButtonRef.current?.focus();
    }
  }, [editing]);

  function openEditor() {
    setAmount(compensation ? String(compensation.annualAmount) : '');
    setCurrency(compensation?.currency ?? 'USD');
    setErrors({});
    setFormError('');
    setStatusMessage('');
    setEditing(true);
  }

  function closeEditor() {
    setErrors({});
    setFormError('');
    returnFocusRef.current = true;
    setEditing(false);
  }

  function handleFailure(status: number, data: CompensationBody | null) {
    const serverErrors = data?.errors;
    if (status === 400 && serverErrors) {
      const fieldErrors: CompensationErrors = {
        annualAmount: serverErrors.annualAmount,
        currency: serverErrors.currency,
      };
      setErrors(fieldErrors);
      setFormError('Check the highlighted fields. Your changes are still here.');
      if (fieldErrors.annualAmount) {
        amountRef.current?.focus();
      } else if (fieldErrors.currency) {
        currencyRef.current?.focus();
      }
      return;
    }
    if (status === 409) {
      setFormError(`This offer is ${data?.status ?? 'no longer a draft'}, so its compensation can no longer be changed.`);
      return;
    }
    if (status === 403) {
      setFormError('You do not have permission to change this compensation.');
      return;
    }
    if (status === 404) {
      setFormError('This offer could not be found.');
      return;
    }
    setFormError('The compensation could not be saved because of a server error. Your changes are still here; try again.');
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) {
      return;
    }
    // Whole digits are sent as a number; anything else is sent as typed so the server returns the field error.
    const trimmed = amount.trim();
    const body = { annualAmount: /^\d+$/.test(trimmed) ? Number(trimmed) : trimmed, currency };
    setSaving(true);
    setErrors({});
    setFormError('');
    setStatusMessage('Saving compensation…');
    try {
      const res = await sendJson(`/api/offers/${offerId}/compensation`, role, 'PUT', body);
      const data = await readJson<CompensationBody>(res);
      if (res.ok && data?.compensation) {
        onSaved(data.compensation);
        setStatusMessage('Compensation saved.');
        returnFocusRef.current = true;
        setEditing(false);
        return;
      }
      setStatusMessage('');
      handleFailure(res.status, data);
    } catch {
      setStatusMessage('');
      setFormError('The compensation could not be saved because the connection failed. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="compensation-heading">
      <h2 id="compensation-heading">Compensation</h2>
      {compensation ? (
        <p>
          Annual amount: {formatAmount(compensation.annualAmount)} {compensation.currency}
        </p>
      ) : (
        <p>No compensation recorded.</p>
      )}
      {canEdit && !editing && (
        <p>
          <button type="button" ref={editButtonRef} onClick={openEditor}>
            Edit compensation
          </button>
        </p>
      )}
      <p role="status">{statusMessage}</p>
      {formError && <p role="alert">{formError}</p>}
      {canEdit && editing && (
        <form onSubmit={handleSubmit} noValidate aria-label="Edit compensation">
          <div>
            <label htmlFor={AMOUNT_ID}>Annual amount (whole number from 1 to 100000000)</label>
            <br />
            <input
              id={AMOUNT_ID}
              ref={amountRef}
              type="text"
              inputMode="numeric"
              value={amount}
              disabled={saving}
              aria-required={true}
              aria-invalid={errors.annualAmount ? true : undefined}
              aria-describedby={errors.annualAmount ? `${AMOUNT_ID}-error` : undefined}
              onChange={(event: ChangeEvent<HTMLInputElement>) => setAmount(event.target.value)}
            />
            {errors.annualAmount && <p id={`${AMOUNT_ID}-error`}>{errors.annualAmount}</p>}
          </div>
          <div>
            <label htmlFor={CURRENCY_ID}>Currency</label>
            <br />
            <select
              id={CURRENCY_ID}
              ref={currencyRef}
              value={currency}
              disabled={saving}
              aria-invalid={errors.currency ? true : undefined}
              aria-describedby={errors.currency ? `${CURRENCY_ID}-error` : undefined}
              onChange={(event: ChangeEvent<HTMLSelectElement>) =>
                setCurrency(event.target.value as Compensation['currency'])
              }
            >
              {CURRENCY_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            {errors.currency && <p id={`${CURRENCY_ID}-error`}>{errors.currency}</p>}
          </div>
          <p>
            <button type="submit" disabled={saving}>
              Save compensation
            </button>{' '}
            <button type="button" onClick={closeEditor} disabled={saving}>
              Cancel
            </button>
          </p>
        </form>
      )}
    </section>
  );
}
