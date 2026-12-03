import { useEffect, useState, type FormEvent } from 'react';
import {
  ApiError,
  apiRequest,
  fieldErrorsFrom,
  type FieldErrors,
  type Manager,
  type Offer,
  type OfferPayload,
  type OfferWarning,
  type PortalRole,
  type SavedOffer,
} from '../api';
import { navigate } from '../navigation';

interface FormValues {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  joiningDate: string;
  managerId: string;
}

const EMPTY_VALUES: FormValues = {
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  joiningDate: '',
  managerId: '',
};

// Order in which fields are checked for focus after a failed save.
const FIELD_ORDER: (keyof FormValues)[] = ['firstName', 'lastName', 'email', 'phone', 'joiningDate', 'managerId'];

function toValues(offer: Offer): FormValues {
  return {
    firstName: offer.firstName,
    lastName: offer.lastName,
    email: offer.email,
    phone: offer.phone ?? '',
    joiningDate: offer.joiningDate ?? '',
    managerId: offer.managerId === null ? '' : String(offer.managerId),
  };
}

function toPayload(values: FormValues): OfferPayload {
  return {
    firstName: values.firstName,
    lastName: values.lastName,
    email: values.email,
    phone: values.phone,
    joiningDate: values.joiningDate,
    managerId: values.managerId === '' ? null : Number(values.managerId),
  };
}

// Warnings returned with the save that opened this page (passed through history state).
function warningsFromHistory(): OfferWarning[] {
  const state = window.history.state as { warnings?: unknown } | null;
  const warnings = state?.warnings;
  return Array.isArray(warnings) ? (warnings as OfferWarning[]) : [];
}

interface TextFieldProps {
  id: keyof FormValues;
  label: string;
  value: string;
  error?: string;
  disabled: boolean;
  type?: string;
  autoComplete?: string;
  onChange: (value: string) => void;
}

function TextField({ id, label, value, error, disabled, type = 'text', autoComplete, onChange }: TextFieldProps) {
  const errorId = `${id}-error`;
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name={id}
        type={type}
        value={value}
        autoComplete={autoComplete}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {error && <p id={errorId}>{error}</p>}
    </div>
  );
}

interface OfferFormPageProps {
  offerId: number | null;
  role: PortalRole;
}

export default function OfferFormPage({ offerId, role }: OfferFormPageProps) {
  // Only hr_admin may save; other roles see the offer read-only (see /api/me).
  const readOnly = role !== 'hr_admin';
  const [values, setValues] = useState<FormValues>(EMPTY_VALUES);
  const [managers, setManagers] = useState<Manager[]>([]);
  const [managersError, setManagersError] = useState<string | null>(null);
  const [offerError, setOfferError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loading, setLoading] = useState(offerId !== null);
  const [savedStatus, setSavedStatus] = useState<string | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [warnings, setWarnings] = useState<OfferWarning[]>(warningsFromHistory);

  useEffect(() => {
    let active = true;
    apiRequest<{ items: Manager[] }>('GET', '/api/managers')
      .then((data) => {
        if (active) {
          setManagers(data.items);
        }
      })
      .catch(() => {
        if (active) {
          setManagersError('The manager list could not be loaded.');
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (offerId === null) {
      return;
    }
    let active = true;
    setLoading(true);
    apiRequest<Offer>('GET', `/api/offers/${offerId}`)
      .then((offer) => {
        if (active) {
          setValues(toValues(offer));
          setSavedStatus(offer.status);
        }
      })
      .catch((err: unknown) => {
        if (!active) {
          return;
        }
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
        } else {
          setOfferError('The offer could not be loaded. Try again later.');
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [offerId]);

  // AB#179, criterion 7: after a failed save, focus moves to the first field with an error.
  useEffect(() => {
    const first = FIELD_ORDER.find((field) => errors[field]);
    if (first) {
      document.getElementById(first)?.focus();
    }
  }, [errors]);

  function setField(field: keyof FormValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (readOnly || saving) {
      return;
    }
    setSaving(true);
    setErrors({});
    setFormError(null);
    setStatusMessage('Saving draft…');
    try {
      if (offerId === null) {
        const saved = await apiRequest<SavedOffer>('POST', '/api/offers', toPayload(values));
        navigate(`/offers/${saved.id}`, { warnings: saved.warnings });
        return;
      }
      const saved = await apiRequest<SavedOffer>('PUT', `/api/offers/${offerId}`, toPayload(values));
      setWarnings(saved.warnings);
      setSavedStatus(saved.status);
      setStatusMessage('Draft saved.');
    } catch (err) {
      setStatusMessage(null);
      if (err instanceof ApiError && err.status === 400) {
        setErrors(fieldErrorsFrom(err.body));
        setFormError('The draft was not saved. Check the highlighted fields.');
      } else if (err instanceof ApiError && err.status === 409) {
        setFormError('This offer is no longer a draft, so it cannot be changed.');
      } else if (err instanceof ApiError && err.status === 403) {
        setFormError('Your role cannot save offers.');
      } else {
        setFormError('The draft could not be saved. Try again.');
      }
    } finally {
      setSaving(false);
    }
  }

  if (notFound) {
    return (
      <section>
        <h2>Offer not found</h2>
        <p>
          <a href="/offers">Back to offers</a>
        </p>
      </section>
    );
  }

  const duplicateWarnings = warnings.filter((warning) => warning.code === 'DUPLICATE_EMAIL');

  return (
    <section>
      <h2>{offerId === null ? 'New offer' : 'Draft offer'}</h2>
      <p>
        <a href="/offers">Back to offers</a>
      </p>
      {readOnly && <p>You can view this offer but not change it.</p>}
      {offerError && <p role="alert">{offerError}</p>}
      {loading && <p role="status">Loading offer…</p>}
      {savedStatus && <p>Status: {savedStatus}</p>}
      {duplicateWarnings.length > 0 && (
        <div role="status">
          <p>Another offer already uses this email address.</p>
          <ul>
            {duplicateWarnings.map((warning) => (
              <li key={warning.offerId}>
                <a href={`/offers/${warning.offerId}`}>Open offer {warning.offerId}</a>
              </li>
            ))}
          </ul>
        </div>
      )}
      {formError && <p role="alert">{formError}</p>}
      {statusMessage && <p role="status">{statusMessage}</p>}

      {!loading && !offerError && (
        <form noValidate onSubmit={handleSubmit}>
          <TextField
            id="firstName"
            label="First name (required)"
            value={values.firstName}
            error={errors.firstName}
            disabled={readOnly}
            autoComplete="off"
            onChange={(value) => setField('firstName', value)}
          />
          <TextField
            id="lastName"
            label="Last name (required)"
            value={values.lastName}
            error={errors.lastName}
            disabled={readOnly}
            autoComplete="off"
            onChange={(value) => setField('lastName', value)}
          />
          <TextField
            id="email"
            label="Email (required)"
            type="email"
            value={values.email}
            error={errors.email}
            disabled={readOnly}
            autoComplete="off"
            onChange={(value) => setField('email', value)}
          />
          <TextField
            id="phone"
            label="Phone"
            type="tel"
            value={values.phone}
            error={errors.phone}
            disabled={readOnly}
            autoComplete="off"
            onChange={(value) => setField('phone', value)}
          />
          <TextField
            id="joiningDate"
            label="Joining date"
            type="date"
            value={values.joiningDate}
            error={errors.joiningDate}
            disabled={readOnly}
            onChange={(value) => setField('joiningDate', value)}
          />
          <div>
            <label htmlFor="managerId">Manager</label>
            <select
              id="managerId"
              name="managerId"
              value={values.managerId}
              disabled={readOnly}
              aria-invalid={errors.managerId ? true : undefined}
              aria-describedby={errors.managerId ? 'managerId-error' : undefined}
              onChange={(event) => setField('managerId', event.target.value)}
            >
              <option value="">No manager selected</option>
              {managers.map((manager) => (
                <option key={manager.id} value={String(manager.id)}>
                  {manager.name}
                </option>
              ))}
            </select>
            {managersError && <p role="alert">{managersError}</p>}
            {errors.managerId && <p id="managerId-error">{errors.managerId}</p>}
          </div>
          {!readOnly && (
            <p>
              <button type="submit" disabled={saving}>
                Save draft
              </button>
            </p>
          )}
        </form>
      )}
    </section>
  );
}
