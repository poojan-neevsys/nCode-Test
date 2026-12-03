import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { AuditList } from './AuditList';
import {
  apiFetch,
  readJson,
  sendJson,
  type Manager,
  type Offer,
  type OfferErrorBody,
  type OfferWarning,
  type Role,
  type SavedOffer,
} from './api';

// AB#1234, criteria 2 to 8: the offer form for /offers/new (create) and /offers/:id (view and save a draft).
type FieldName = 'firstName' | 'lastName' | 'email' | 'phone' | 'joiningDate' | 'managerId';
const FIELD_ORDER: FieldName[] = ['firstName', 'lastName', 'email', 'phone', 'joiningDate', 'managerId'];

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

type LoadState = 'loading' | 'ready' | 'missing' | 'error';
type FieldErrors = Partial<Record<FieldName, string>>;
type ApiBody = Partial<SavedOffer> & OfferErrorBody;

function fieldId(field: FieldName): string {
  return `offer-${field}`;
}

function toFormValues(offer: Offer): FormValues {
  return {
    firstName: offer.firstName,
    lastName: offer.lastName,
    email: offer.email,
    phone: offer.phone ?? '',
    joiningDate: offer.joiningDate ?? '',
    managerId: offer.managerId === null ? '' : String(offer.managerId),
  };
}

function toRequestBody(values: FormValues) {
  return {
    firstName: values.firstName,
    lastName: values.lastName,
    email: values.email,
    phone: values.phone,
    joiningDate: values.joiningDate,
    managerId: values.managerId === '' ? null : Number(values.managerId),
  };
}

// AB#1234, criterion 6: after a create, the warnings are passed to the offer page in the history state.
function warningsFromHistory(): OfferWarning[] {
  const state: unknown = window.history.state;
  if (typeof state === 'object' && state !== null) {
    const warnings = (state as { warnings?: unknown }).warnings;
    if (Array.isArray(warnings)) {
      return warnings as OfferWarning[];
    }
  }
  return [];
}

interface TextFieldProps {
  id: string;
  label: string;
  value: string;
  error?: string;
  disabled: boolean;
  required?: boolean;
  type?: string;
  autoComplete?: string;
  inputMode?: 'text' | 'tel';
  onChange: (value: string) => void;
}

// AB#1234, criterion 5 (NFR-004): visible label, error next to the field and linked with aria-describedby.
function TextField({
  id,
  label,
  value,
  error,
  disabled,
  required,
  type = 'text',
  autoComplete,
  inputMode,
  onChange,
}: TextFieldProps) {
  const errorId = `${id}-error`;
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <br />
      <input
        id={id}
        type={type}
        value={value}
        disabled={disabled}
        aria-required={required ? true : undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        autoComplete={autoComplete}
        inputMode={inputMode}
        onChange={(event) => onChange(event.target.value)}
      />
      {error && <p id={errorId}>{error}</p>}
    </div>
  );
}

export interface OfferFormProps {
  role: Role;
  offerId: number | null;
  navigate: (path: string, state?: unknown) => void;
}

export function OfferForm({ role, offerId, navigate }: OfferFormProps) {
  const isNew = offerId === null;
  const [values, setValues] = useState<FormValues>(EMPTY_VALUES);
  const [offerStatus, setOfferStatus] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<LoadState>(isNew ? 'ready' : 'loading');
  const [managers, setManagers] = useState<Manager[]>([]);
  const [managersFailed, setManagersFailed] = useState(false);
  const [warnings, setWarnings] = useState<OfferWarning[]>(() => (isNew ? [] : warningsFromHistory()));
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [saving, setSaving] = useState(false);
  // AB#1234 (audit log), criterion 7: the Audit section reloads after each successful save.
  const [auditRefresh, setAuditRefresh] = useState(0);

  // AB#1234, criterion 4: only hr_admin can save, and only while the offer is a draft.
  const canEdit = role === 'hr_admin' && (isNew || offerStatus === 'draft');

  useEffect(() => {
    let cancelled = false;
    apiFetch('/api/managers', role)
      .then(async (res) => {
        const data = res.ok ? await readJson<{ items: Manager[] }>(res) : null;
        if (cancelled) {
          return;
        }
        if (data) {
          setManagers(data.items);
        } else {
          setManagersFailed(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setManagersFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [role]);

  useEffect(() => {
    if (offerId === null) {
      return;
    }
    let cancelled = false;
    setLoadState('loading');
    apiFetch(`/api/offers/${offerId}`, role)
      .then(async (res) => {
        if (cancelled) {
          return;
        }
        if (res.status === 404) {
          setLoadState('missing');
          return;
        }
        const offer = res.ok ? await readJson<Offer>(res) : null;
        if (cancelled) {
          return;
        }
        if (!offer) {
          setLoadState('error');
          return;
        }
        setValues(toFormValues(offer));
        setOfferStatus(offer.status);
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
  }, [offerId, role]);

  function updateField(field: FieldName, value: string) {
    setValues((previous) => ({ ...previous, [field]: value }));
  }

  // AB#1234, criterion 8: on failure the typed values stay in the form; errors are shown next to their fields.
  function handleSaveFailure(status: number, data: ApiBody | null) {
    const serverErrors = data?.errors;
    if (status === 400 && serverErrors) {
      const errors: FieldErrors = {};
      for (const field of FIELD_ORDER) {
        const message = serverErrors[field];
        if (message) {
          errors[field] = message;
        }
      }
      setFieldErrors(errors);
      setFormError('Check the highlighted fields. Your changes are still here.');
      const first = FIELD_ORDER.find((field) => errors[field]);
      if (first) {
        document.getElementById(fieldId(first))?.focus();
      }
      return;
    }
    if (status === 409) {
      const currentStatus = data?.status ?? offerStatus;
      setOfferStatus(currentStatus);
      setFormError(`This offer is ${currentStatus ?? 'no longer a draft'}, so it can no longer be saved as a draft.`);
      return;
    }
    if (status === 403) {
      setFormError('You do not have permission to save this offer.');
      return;
    }
    if (status === 404) {
      setFormError('This offer could not be found.');
      return;
    }
    setFormError('The offer could not be saved because of a server error. Your changes are still here; try again.');
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || saving) {
      return;
    }
    const body = toRequestBody(values);
    setSaving(true);
    setFieldErrors({});
    setFormError('');
    setStatusMessage('Saving draft…');
    try {
      // AB#1234, criterion 4: a create posts a new draft; a save puts to the same offer, so no second row is added.
      const res = isNew
        ? await sendJson('/api/offers', role, 'POST', body)
        : await sendJson(`/api/offers/${offerId}`, role, 'PUT', body);
      const data = await readJson<ApiBody>(res);
      if (res.ok && data && typeof data.id === 'number') {
        const saved = data as SavedOffer;
        setWarnings(saved.warnings ?? []);
        if (isNew) {
          // AB#1234, criterion 6: the new offer opens at /offers/:id.
          navigate(`/offers/${saved.id}`, { warnings: saved.warnings ?? [] });
          return;
        }
        setValues(toFormValues(saved));
        setOfferStatus(saved.status);
        setAuditRefresh((count) => count + 1);
        setStatusMessage('Draft saved.');
        return;
      }
      setStatusMessage('');
      handleSaveFailure(res.status, data);
    } catch {
      setStatusMessage('');
      setFormError('The offer could not be saved because the connection failed. Your changes are still here; try again.');
    } finally {
      setSaving(false);
    }
  }

  if (loadState === 'loading') {
    return <p role="status">Loading offer…</p>;
  }
  if (loadState === 'missing') {
    return (
      <section>
        <h1>Offer not found</h1>
        <p>
          <a href="/offers">Back to offers</a>
        </p>
      </section>
    );
  }
  if (loadState === 'error') {
    return <p role="alert">The offer could not be loaded. Refresh the page to try again.</p>;
  }

  const readOnlyMessage =
    role !== 'hr_admin'
      ? 'You can view this offer but not change it.'
      : `Only draft offers can be changed. This offer is ${offerStatus}.`;

  function handleManagerChange(event: ChangeEvent<HTMLSelectElement>) {
    updateField('managerId', event.target.value);
  }

  return (
    <section>
      <p>
        <a href="/offers">Back to offers</a>
      </p>
      <h1>{isNew ? 'New offer' : `Offer ${offerId}`}</h1>
      {!isNew && offerStatus && <p>Status: {offerStatus}</p>}
      {!canEdit && <p>{readOnlyMessage}</p>}

      {warnings.length > 0 && (
        <div role="status">
          <p>Another offer already uses this email address. You can still save this draft.</p>
          <ul>
            {warnings.map((warning) => (
              <li key={warning.offerId}>
                <a href={`/offers/${warning.offerId}`}>Open offer {warning.offerId}</a>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p role="status">{statusMessage}</p>
      {formError && <p role="alert">{formError}</p>}

      <form onSubmit={handleSubmit} noValidate>
        <TextField
          id={fieldId('firstName')}
          label="First name (required)"
          value={values.firstName}
          error={fieldErrors.firstName}
          disabled={!canEdit}
          required
          autoComplete="given-name"
          onChange={(value) => updateField('firstName', value)}
        />
        <TextField
          id={fieldId('lastName')}
          label="Last name (required)"
          value={values.lastName}
          error={fieldErrors.lastName}
          disabled={!canEdit}
          required
          autoComplete="family-name"
          onChange={(value) => updateField('lastName', value)}
        />
        <TextField
          id={fieldId('email')}
          label="Email (required)"
          value={values.email}
          error={fieldErrors.email}
          disabled={!canEdit}
          required
          type="email"
          autoComplete="email"
          onChange={(value) => updateField('email', value)}
        />
        <TextField
          id={fieldId('phone')}
          label="Phone"
          value={values.phone}
          error={fieldErrors.phone}
          disabled={!canEdit}
          type="tel"
          autoComplete="tel"
          inputMode="tel"
          onChange={(value) => updateField('phone', value)}
        />
        <TextField
          id={fieldId('joiningDate')}
          label="Joining date"
          value={values.joiningDate}
          error={fieldErrors.joiningDate}
          disabled={!canEdit}
          type="date"
          onChange={(value) => updateField('joiningDate', value)}
        />

        <div>
          <label htmlFor={fieldId('managerId')}>Manager</label>
          <br />
          <select
            id={fieldId('managerId')}
            value={values.managerId}
            disabled={!canEdit}
            aria-invalid={fieldErrors.managerId ? true : undefined}
            aria-describedby={fieldErrors.managerId ? `${fieldId('managerId')}-error` : undefined}
            onChange={handleManagerChange}
          >
            <option value="">No manager</option>
            {managers.map((manager) => (
              <option key={manager.id} value={String(manager.id)}>
                {manager.name}
              </option>
            ))}
          </select>
          {managersFailed && <p>The manager list could not be loaded.</p>}
          {fieldErrors.managerId && <p id={`${fieldId('managerId')}-error`}>{fieldErrors.managerId}</p>}
        </div>

        <p>
          <button type="submit" disabled={!canEdit || saving}>
            Save draft
          </button>
        </p>
      </form>

      {/* AB#1234 (audit log), criterion 7: hr_admin sees the offer's audit entries; the API allows no other role. */}
      {offerId !== null && role === 'hr_admin' && (
        <AuditList role={role} offerId={offerId} refreshKey={auditRefresh} />
      )}
    </section>
  );
}
