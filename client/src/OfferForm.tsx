import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent } from 'react';
import {
  apiFetch,
  readJson,
  sendJson,
  type CandidateDeclineSummary,
  type CandidateRequestRecord,
  type CandidateRequestSummary,
  type CandidateResponseSummary,
  type Compensation,
  type InvitationStatus,
  type Manager,
  type Offer,
  type OfferErrorBody,
  type OfferWarning,
  type RequisitionSummary,
  type Role,
  type SavedOffer,
  type Template,
} from './api';
import { AuditLog } from './AuditLog';
import { CompensationSection } from './CompensationSection';
import { LetterPreview } from './LetterPreview';
import { OfferApprovalSection } from './OfferApprovalSection';
import { OfferTracker } from './OfferTracker';
import { StatusBadge } from './StatusBadge';
import { VersionsSection } from './VersionsSection';

// AB#1234, criteria 2 to 8: the offer form for /offers/new (create) and /offers/:id (view and save a draft).
type FieldName =
  | 'firstName'
  | 'lastName'
  | 'email'
  | 'phone'
  | 'joiningDate'
  | 'managerId'
  | 'requisitionId'
  | 'templateId';
const FIELD_ORDER: FieldName[] = [
  'firstName',
  'lastName',
  'email',
  'phone',
  'joiningDate',
  'managerId',
  'requisitionId',
  'templateId',
];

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

// AB#1234 (story: Candidate requests corrections or accepts with conditions), criterion 7: the type names shown to HR.
const CANDIDATE_REQUEST_LABELS: Record<CandidateRequestSummary['type'], string> = {
  corrections: 'Request corrections',
  conditional: 'Accept with conditions',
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

function toRequestBody(values: FormValues, requisition: RequisitionSummary | null, templateId: string) {
  return {
    firstName: values.firstName,
    lastName: values.lastName,
    email: values.email,
    phone: values.phone,
    joiningDate: values.joiningDate,
    managerId: values.managerId === '' ? null : Number(values.managerId),
    // AB#1234 (story: Link an offer to an open job requisition), criterion 4: null removes the link.
    requisitionId: requisition === null ? null : requisition.id,
    // AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 4: an empty choice removes the template.
    templateId: templateId === '' ? null : Number(templateId),
  };
}

// AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 2: a key for the
// values that a save sends. Comparing keys shows whether the form has unsaved edits.
function draftKey(values: FormValues, requisition: RequisitionSummary | null, templateId: string): string {
  return JSON.stringify([values, requisition?.id ?? null, templateId]);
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

interface RequisitionPickerProps {
  id: string;
  role: Role;
  value: RequisitionSummary | null;
  error?: string;
  disabled: boolean;
  onChange: (value: RequisitionSummary | null) => void;
}

interface RequisitionSearch {
  text: string;
  items: RequisitionSummary[];
  failed: boolean;
}

const MIN_REQUISITION_SEARCH_LENGTH = 2;

// AB#1234 (story: Link an offer to an open job requisition), criteria 3 and 6: after 2 characters the open
// requisitions that match are listed. Arrow keys and Enter choose an item, as well as the mouse.
function RequisitionPicker({ id, role, value, error, disabled, onChange }: RequisitionPickerProps) {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<RequisitionSearch | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = `${id}-listbox`;
  const errorId = `${id}-error`;
  const text = query.trim();
  const searchable = text.length >= MIN_REQUISITION_SEARCH_LENGTH;
  // Results are shown only for the text they were searched for.
  const current = searchable && search !== null && search.text === text ? search : null;
  const items = current?.items ?? [];
  const panelOpen = !disabled && listOpen && current !== null;
  const listVisible = panelOpen && items.length > 0;
  const activeId = listVisible && activeIndex >= 0 ? `${id}-option-${activeIndex}` : undefined;

  useEffect(() => {
    const trimmed = query.trim();
    if (disabled || trimmed.length < MIN_REQUISITION_SEARCH_LENGTH) {
      return;
    }
    let cancelled = false;
    apiFetch(`/api/requisitions?query=${encodeURIComponent(trimmed)}`, role)
      .then(async (res) => {
        const data = res.ok ? await readJson<{ items: RequisitionSummary[] }>(res) : null;
        if (!cancelled) {
          setSearch({ text: trimmed, items: data?.items ?? [], failed: data === null });
          setActiveIndex(-1);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSearch({ text: trimmed, items: [], failed: true });
          setActiveIndex(-1);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [query, role, disabled]);

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    setQuery(event.target.value);
    setListOpen(true);
    setActiveIndex(-1);
  }

  function choose(requisition: RequisitionSummary) {
    onChange(requisition);
    setQuery('');
    setListOpen(false);
    setActiveIndex(-1);
  }

  function remove() {
    onChange(null);
    inputRef.current?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') {
      if (listOpen) {
        event.preventDefault();
        setListOpen(false);
        setActiveIndex(-1);
      }
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!listVisible) {
        if (searchable) {
          setListOpen(true);
        }
        return;
      }
      if (event.key === 'ArrowDown') {
        setActiveIndex((index) => (index + 1) % items.length);
      } else {
        setActiveIndex((index) => (index <= 0 ? items.length - 1 : index - 1));
      }
      return;
    }
    if (event.key === 'Enter' && listVisible) {
      // While the list is showing, Enter chooses an item and never submits the form.
      event.preventDefault();
      const chosen = activeIndex >= 0 ? items[activeIndex] : undefined;
      if (chosen) {
        choose(chosen);
      }
    }
  }

  let statusText = '';
  if (panelOpen && current) {
    if (current.failed) {
      statusText = 'The requisition search failed. Try again.';
    } else if (items.length === 0) {
      statusText = `No open requisition matches '${text}'`;
    } else {
      statusText = `${items.length} open ${items.length === 1 ? 'requisition' : 'requisitions'} found. Use the arrow keys to choose one.`;
    }
  }

  return (
    <div className="field-wide">
      <label htmlFor={id}>Job requisition (type at least 2 characters to search)</label>
      <br />
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        value={query}
        disabled={disabled}
        aria-autocomplete="list"
        aria-expanded={listVisible}
        aria-controls={listVisible ? listId : undefined}
        aria-activedescendant={activeId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onBlur={() => setListOpen(false)}
      />
      <p role="status">{statusText}</p>
      {listVisible && (
        <ul id={listId} role="listbox" aria-label="Matching open requisitions">
          {items.map((item, index) => (
            <li
              key={item.id}
              id={`${id}-option-${index}`}
              role="option"
              aria-selected={index === activeIndex}
              onMouseDown={(event) => event.preventDefault() /* keeps focus in the input on click */}
              onClick={() => choose(item)}
            >
              {item.number}: {item.jobTitle}, {item.department}
            </li>
          ))}
        </ul>
      )}
      {value ? (
        <p>
          Linked requisition: <strong>{value.number}</strong>, {value.jobTitle}, {value.department}
          {!disabled && (
            <>
              {' '}
              <button type="button" onClick={remove}>
                Remove requisition
              </button>
            </>
          )}
        </p>
      ) : (
        <p>No requisition linked.</p>
      )}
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
  // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 4: the latest review comment.
  const [reviewComment, setReviewComment] = useState<string | null>(null);
  // AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criterion 8: the current version
  // number and the latest invitation's delivery status, both null before release.
  const [currentVersion, setCurrentVersion] = useState<number | null>(null);
  const [invitationStatus, setInvitationStatus] = useState<InvitationStatus | null>(null);
  // AB#1234 (story: Candidate accepts the current offer version), criterion 6: the candidate's acceptance, or null.
  const [candidateResponse, setCandidateResponse] = useState<CandidateResponseSummary | null>(null);
  // AB#1234 (story: Candidate declines the offer with a reason), criterion 6: the candidate's decline, or null.
  const [candidateDecline, setCandidateDecline] = useState<CandidateDeclineSummary | null>(null);
  // AB#1234 (story: Candidate requests corrections or accepts with conditions), criterion 7: the candidate's request, or null.
  const [candidateRequest, setCandidateRequest] = useState<CandidateRequestSummary | null>(null);
  // AB#1234 (story: HR Admin decides on a candidate request and revises or keeps the offer), criterion 7: every request with its decision.
  const [candidateRequests, setCandidateRequests] = useState<CandidateRequestRecord[]>([]);
  // AB#1234 (story: Freeze and resume an offer with a reason), criterion 7: the frozen flag and its reason, shown as a banner.
  const [frozen, setFrozen] = useState(false);
  const [frozenReason, setFrozenReason] = useState<string | null>(null);
  // AB#1234 (story: Revert an offer to draft for correction), criterion 7: the reverted marker, shown as a banner on a draft.
  const [revertedReason, setRevertedReason] = useState<string | null>(null);
  const [loadState, setLoadState] = useState<LoadState>(isNew ? 'ready' : 'loading');
  const [requisition, setRequisition] = useState<RequisitionSummary | null>(null);
  // AB#1234 (story: Record annual compensation that only permitted roles can see), criterion 6: from GET /api/offers/:id.
  const [compensation, setCompensation] = useState<Compensation | null>(null);
  const [managers, setManagers] = useState<Manager[]>([]);
  const [managersFailed, setManagersFailed] = useState(false);
  // AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 4: active templates for the picker.
  const [templates, setTemplates] = useState<Template[]>([]);
  const [templatesFailed, setTemplatesFailed] = useState(false);
  // The picked template ('' for none) and the one stored on the offer. A preview saves the pick first when they differ.
  const [templateId, setTemplateId] = useState('');
  const [savedTemplateId, setSavedTemplateId] = useState('');
  // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 2: the key of the values
  // last loaded or saved. Submit for approval is blocked while the form differs from it.
  const [savedDraft, setSavedDraft] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<OfferWarning[]>(() => (isNew ? [] : warningsFromHistory()));
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [saving, setSaving] = useState(false);
  // AB#1234 audit log story, criterion 6: the Audit section reloads after each successful save.
  const [auditVersion, setAuditVersion] = useState(0);

  // AB#1234, criterion 4: only hr_admin can save, and only while the offer is a draft.
  // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 5: changes_requested is editable too.
  // AB#1234 (story: Freeze and resume an offer with a reason), criterion 3: a frozen offer cannot be edited.
  const canEdit =
    role === 'hr_admin' && !frozen && (isNew || offerStatus === 'draft' || offerStatus === 'changes_requested');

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
    let cancelled = false;
    apiFetch('/api/templates', role)
      .then(async (res) => {
        const data = res.ok ? await readJson<{ items: Template[] }>(res) : null;
        if (cancelled) {
          return;
        }
        if (data) {
          setTemplates(data.items);
        } else {
          setTemplatesFailed(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTemplatesFailed(true);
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
        setRequisition(offer.requisition);
        setCompensation(offer.compensation ?? null);
        const stored = offer.templateId === null ? '' : String(offer.templateId);
        setTemplateId(stored);
        setSavedTemplateId(stored);
        setOfferStatus(offer.status);
        setReviewComment(offer.reviewComment ?? null);
        setCurrentVersion(offer.currentVersion ?? null);
        setInvitationStatus(offer.invitationStatus ?? null);
        setCandidateResponse(offer.candidateResponse ?? null);
        setCandidateDecline(offer.candidateDecline ?? null);
        setCandidateRequest(offer.candidateRequest ?? null);
        setCandidateRequests(offer.candidateRequests ?? []);
        setFrozen(offer.frozen === true);
        setFrozenReason(offer.frozenReason ?? null);
        setRevertedReason(offer.revertedReason ?? null);
        setSavedDraft(draftKey(toFormValues(offer), offer.requisition, stored));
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
      setFormError(`This offer is ${currentStatus ?? 'no longer editable'}, so it can no longer be saved.`);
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

  // Saves the draft. Resolves true only when the server stored it.
  async function saveDraft(): Promise<boolean> {
    const body = toRequestBody(values, requisition, templateId);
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
          return true;
        }
        setValues(toFormValues(saved));
        setRequisition(saved.requisition);
        const stored = saved.templateId === null ? '' : String(saved.templateId);
        setTemplateId(stored);
        setSavedTemplateId(stored);
        setSavedDraft(draftKey(toFormValues(saved), saved.requisition, stored));
        setOfferStatus(saved.status);
        setAuditVersion((version) => version + 1);
        setStatusMessage('Draft saved.');
        return true;
      }
      setStatusMessage('');
      handleSaveFailure(res.status, data);
      return false;
    } catch {
      setStatusMessage('');
      setFormError('The offer could not be saved because the connection failed. Your changes are still here; try again.');
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit || saving) {
      return;
    }
    await saveDraft();
  }

  // AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 5: a template picked on the form
  // is saved before its preview is requested. Other changes are not saved by the preview.
  async function prepareLetter(): Promise<boolean> {
    if (!canEdit || templateId === savedTemplateId) {
      return true;
    }
    if (saving) {
      return false;
    }
    return saveDraft();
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

  // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 2: true while the form
  // holds edits that are not saved, so Submit for approval would send the stored offer instead of what is shown.
  const hasUnsavedEdits = savedDraft !== null && savedDraft !== draftKey(values, requisition, templateId);

  const readOnlyMessage =
    role !== 'hr_admin'
      ? 'You can view this offer but not change it.'
      : `Only draft or changes-requested offers can be changed. This offer is ${offerStatus}.`;

  function handleManagerChange(event: ChangeEvent<HTMLSelectElement>) {
    updateField('managerId', event.target.value);
  }

  return (
    <section>
      <p>
        <a href="/offers">Back to offers</a>
      </p>
      <div className="title-row">
        <h1>{isNew ? 'New offer' : `Offer ${offerId}`}</h1>
        {!isNew && offerStatus && <StatusBadge status={offerStatus} />}
      </div>
      {!isNew && offerStatus && <p>Status: {offerStatus}</p>}
      {/* AB#1234 (story: Freeze and resume an offer with a reason), criterion 7: the banner shows the reason as plain text. */}
      {frozen && (
        <p role="status" className="banner-warn">
          <strong>{`Frozen: ${frozenReason ?? ''}`}</strong>
        </p>
      )}
      {/* AB#1234 (story: Revert an offer to draft for correction), criterion 7: the reverted banner, until the next submit. */}
      {revertedReason && offerStatus === 'draft' && (
        <p role="status" className="banner-warn">
          <strong>{`Reverted: ${revertedReason}`}</strong>
        </p>
      )}
      {/* AB#1234 (story: Candidate accepts the current offer version), criterion 6: the candidate's acceptance with its version and time. */}
      {candidateResponse && (
        <p>
          The candidate accepted version {candidateResponse.versionNumber} on{' '}
          {new Date(candidateResponse.respondedAt).toLocaleString()}.
        </p>
      )}
      {/* AB#1234 (story: Candidate declines the offer with a reason), criterion 6: the decline with its reason, version and time. */}
      {candidateDecline && (
        <section aria-labelledby="candidate-decline-heading">
          <h2 id="candidate-decline-heading">Candidate declined</h2>
          <p>
            The candidate declined version {candidateDecline.versionNumber} on{' '}
            {new Date(candidateDecline.respondedAt).toLocaleString()}.
          </p>
          <p>Reason:</p>
          <p style={{ whiteSpace: 'pre-wrap' }}>{candidateDecline.text ?? ''}</p>
        </section>
      )}
      {/* AB#1234 (story: Candidate requests corrections or accepts with conditions), criterion 7: the request with its type,
          text, version and time. The text is plain text, so React escapes it. */}
      {candidateRequest && (
        <section aria-labelledby="candidate-request-heading">
          <h2 id="candidate-request-heading">Candidate request</h2>
          <p>Type: {CANDIDATE_REQUEST_LABELS[candidateRequest.type]}</p>
          <p>
            Version {candidateRequest.versionNumber}, sent {new Date(candidateRequest.respondedAt).toLocaleString()}
          </p>
          <p>Request:</p>
          <p style={{ whiteSpace: 'pre-wrap' }}>{candidateRequest.text ?? ''}</p>
        </section>
      )}
      {!canEdit && <p>{readOnlyMessage}</p>}

      {/* AB#1234 (story: Show a lifecycle tracker on each offer), criteria 4 to 6: the stage tracker and the status history.
          It reloads with the audit section after each save or action (auditVersion). */}
      {offerId !== null && offerStatus && (role === 'hr_admin' || role === 'approver') && (
        <OfferTracker key={`tracker-${auditVersion}`} role={role} offerId={offerId} />
      )}

      {/* AB#1234 (story: Submit an offer for approval, then approve it or request changes), criteria 1 to 4 and 7: the
          actions allowed for this role and status. Submit needs the saved draft, so it sits beside the form. */}
      {offerId !== null && offerStatus && (role === 'hr_admin' || role === 'approver') && (
        <OfferApprovalSection
          role={role}
          offerId={offerId}
          offerStatus={offerStatus}
          reviewComment={reviewComment}
          hasUnsavedEdits={hasUnsavedEdits}
          currentVersion={currentVersion}
          invitationStatus={invitationStatus}
          candidateRequests={candidateRequests}
          frozen={frozen}
          onChanged={(changed) => {
            setOfferStatus(changed.status);
            // AB#1234 (story: Freeze and resume an offer with a reason), criterion 7: every action response carries the flag.
            setFrozen(changed.frozen === true);
            setFrozenReason(changed.frozenReason ?? null);
            // AB#1234 (story: Revert an offer to draft for correction), criterion 7: every action response carries the marker.
            setRevertedReason(changed.revertedReason ?? null);
            setReviewComment(changed.reviewComment ?? null);
            setCurrentVersion(changed.currentVersion ?? null);
            setInvitationStatus(changed.invitationStatus ?? null);
            // Only the decision route returns the request list; other actions leave it unchanged.
            if (changed.candidateRequests) {
              setCandidateRequests(changed.candidateRequests);
            }
            // The audit section reloads so the status_changed entry appears.
            setAuditVersion((version) => version + 1);
          }}
        />
      )}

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

      <form onSubmit={handleSubmit} noValidate className="offer-form">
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

        {/* AB#1234 (story: Link an offer to an open job requisition), criteria 3 to 6: optional link while the offer is a draft. */}
        <RequisitionPicker
          id={fieldId('requisitionId')}
          role={role}
          value={requisition}
          error={fieldErrors.requisitionId}
          disabled={!canEdit}
          onChange={setRequisition}
        />

        {/* AB#1234 (story: Maintain offer letter templates and preview the letter), criteria 4 and 8: pick a template; it is saved with the draft. */}
        <div>
          <label htmlFor={fieldId('templateId')}>Offer letter template</label>
          <br />
          <select
            id={fieldId('templateId')}
            value={templateId}
            disabled={!canEdit}
            aria-invalid={fieldErrors.templateId ? true : undefined}
            aria-describedby={fieldErrors.templateId ? `${fieldId('templateId')}-error` : undefined}
            onChange={(event) => setTemplateId(event.target.value)}
          >
            <option value="">No template</option>
            {templates.map((template) => (
              <option key={template.id} value={String(template.id)}>
                {template.name}
              </option>
            ))}
          </select>
          {templatesFailed && <p>The template list could not be loaded.</p>}
          {fieldErrors.templateId && <p id={`${fieldId('templateId')}-error`}>{fieldErrors.templateId}</p>}
        </div>

        <p>
          <button type="submit" disabled={!canEdit || saving}>
            Save draft
          </button>
        </p>
      </form>

      {/* AB#1234 (story: Maintain offer letter templates and preview the letter), criteria 5 to 7: hr_admin and approver preview the letter. */}
      {offerId !== null && (role === 'hr_admin' || role === 'approver') && (
        <LetterPreview role={role} offerId={offerId} prepare={prepareLetter} />
      )}

      {/* AB#1234 (story: Record annual compensation that only permitted roles can see), criteria 6 and 9: hr_admin and approver
          see the amount; the server never returns it to sys_admin. */}
      {offerId !== null && (role === 'hr_admin' || role === 'approver') && (
        <CompensationSection
          role={role}
          offerId={offerId}
          offerStatus={offerStatus}
          compensation={compensation}
          onSaved={(saved) => {
            setCompensation(saved);
            // The audit section reloads so the compensation_updated entry appears.
            setAuditVersion((version) => version + 1);
          }}
        />
      )}

      {/* AB#1234 (story: Download each released offer version as a PDF), criteria 1 and 5: the released versions and their PDFs. */}
      {offerId !== null && (role === 'hr_admin' || role === 'approver') && (
        <VersionsSection role={role} offerId={offerId} currentVersion={currentVersion} />
      )}

      {/* AB#1234 audit log story, criterion 6: hr_admin sees the audit entries of the offer on its page. */}
      {offerId !== null && role === 'hr_admin' && <AuditLog key={auditVersion} role={role} offerId={offerId} />}
    </section>
  );
}
