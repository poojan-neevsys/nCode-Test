import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { readJson, sendJson, type Offer, type OfferErrorBody, type Role } from './api';

// AB#1234 (story: Submit an offer for approval, then approve it or request changes), criteria 1 to 4 and 7 to 9:
// the approval section on /offers/:id. Only the actions allowed for the current role and status are shown.
type OfferAction = 'submit' | 'approve' | 'request_changes';

type ActionBody = Partial<Offer> & OfferErrorBody & { missing?: string[] };

type ActionOutcome = { ok: true; offer: Offer } | { ok: false; status: number; data: ActionBody | null };

const COMMENT_MAX_LENGTH = 1000;
const COMMENT_ID = 'offer-action-comment';
const COMMENT_ERROR_ID = 'offer-action-comment-error';

// Labels for the field keys that INCOMPLETE can name (criterion 2).
const MISSING_LABELS: Record<string, string> = {
  firstName: 'First name',
  lastName: 'Last name',
  email: 'Email',
  phone: 'Phone',
  requisitionId: 'Job requisition',
  joiningDate: 'Joining date',
  managerId: 'Manager',
  compensation: 'Compensation',
  templateId: 'Offer letter template',
  letter: 'Offer letter (every placeholder needs a value)',
};

const SUCCESS_MESSAGES: Record<OfferAction, string> = {
  submit: 'Offer submitted for approval.',
  approve: 'Offer approved.',
  request_changes: 'Changes requested. The HR admin has been notified.',
};

function describeFailure(status: number, data: ActionBody | null): string {
  if (status === 400 && data?.error === 'INCOMPLETE') {
    const items = (data.missing ?? []).map((key) => MISSING_LABELS[key] ?? key);
    return `The offer is missing: ${items.join(', ')}. Save the draft with these filled in, then submit again.`;
  }
  if (status === 409 && data?.error === 'JOINING_DATE_PASSED') {
    return 'The joining date is in the past. Change it to today or later, save the draft, then submit again.';
  }
  if (status === 409) {
    return `This offer is ${data?.status ?? 'no longer in a state that allows this action'}, so this action cannot be done.`;
  }
  if (status === 403) {
    return 'You do not have permission to do this.';
  }
  if (status === 404) {
    return 'This offer could not be found.';
  }
  if (status === 0) {
    return 'The action could not be completed because the connection failed. Try again.';
  }
  return 'The action could not be completed because of a server error. Try again.';
}

export interface OfferApprovalSectionProps {
  role: Role;
  offerId: number;
  offerStatus: string | null;
  reviewComment: string | null;
  // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 2: true while the form
  // has edits that are not saved. Submit is then disabled so the stored offer is never submitted in place of the edits.
  hasUnsavedEdits: boolean;
  onChanged: (offer: Offer) => void;
}

const UNSAVED_MESSAGE_ID = 'offer-submit-unsaved';

export function OfferApprovalSection({
  role,
  offerId,
  offerStatus,
  reviewComment,
  hasUnsavedEdits,
  onChanged,
}: OfferApprovalSectionProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [formError, setFormError] = useState('');
  const [comment, setComment] = useState('');
  const [commentError, setCommentError] = useState('');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const requestButtonRef = useRef<HTMLButtonElement>(null);

  const canSubmit = role === 'hr_admin' && (offerStatus === 'draft' || offerStatus === 'changes_requested');
  const canApprove = role === 'approver' && offerStatus === 'pending_approval';

  async function send(action: OfferAction, text: string | null): Promise<ActionOutcome> {
    const body = text === null ? { action } : { action, comment: text };
    try {
      const res = await sendJson(`/api/offers/${offerId}/actions`, role, 'POST', body);
      const data = await readJson<ActionBody>(res);
      if (res.ok && data && typeof data.id === 'number') {
        return { ok: true, offer: data as Offer };
      }
      return { ok: false, status: res.status, data };
    } catch {
      return { ok: false, status: 0, data: null };
    }
  }

  async function run(action: OfferAction) {
    if (busy) {
      return;
    }
    setBusy(true);
    setMessage('');
    setFormError('');
    const outcome = await send(action, null);
    setBusy(false);
    if (outcome.ok) {
      setMessage(SUCCESS_MESSAGES[action]);
      onChanged(outcome.offer);
      return;
    }
    setFormError(describeFailure(outcome.status, outcome.data));
  }

  // Criterion 4: the dialog opens with an empty, labelled comment field and takes focus. The browser keeps focus inside
  // the modal dialog and closes it on Escape.
  function openDialog() {
    setComment('');
    setCommentError('');
    dialogRef.current?.showModal();
    commentRef.current?.focus();
  }

  function closeDialog() {
    dialogRef.current?.close();
  }

  function handleDialogClose() {
    requestButtonRef.current?.focus();
  }

  async function handleRequestChanges(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) {
      return;
    }
    const text = comment.trim();
    if (text.length === 0) {
      setCommentError('Enter a comment explaining the changes.');
      commentRef.current?.focus();
      return;
    }
    if (Array.from(text).length > COMMENT_MAX_LENGTH) {
      setCommentError(`The comment must be at most ${COMMENT_MAX_LENGTH} characters.`);
      commentRef.current?.focus();
      return;
    }
    setCommentError('');
    setBusy(true);
    const outcome = await send('request_changes', text);
    setBusy(false);
    if (outcome.ok) {
      closeDialog();
      setMessage(SUCCESS_MESSAGES.request_changes);
      setFormError('');
      onChanged(outcome.offer);
      return;
    }
    if (outcome.status === 400 && outcome.data?.errors?.comment) {
      setCommentError(outcome.data.errors.comment);
      commentRef.current?.focus();
      return;
    }
    closeDialog();
    setMessage('');
    setFormError(describeFailure(outcome.status, outcome.data));
  }

  return (
    <section aria-labelledby="offer-approval-heading">
      <h2 id="offer-approval-heading">Approval</h2>
      {reviewComment && (
        <div>
          <p>Latest comment:</p>
          <blockquote>{reviewComment}</blockquote>
        </div>
      )}
      <p role="status">{message}</p>
      {formError && <p role="alert">{formError}</p>}
      {canSubmit && (
        <p>
          <button
            type="button"
            disabled={busy || hasUnsavedEdits}
            aria-describedby={hasUnsavedEdits ? UNSAVED_MESSAGE_ID : undefined}
            onClick={() => void run('submit')}
          >
            Submit for approval
          </button>
          {hasUnsavedEdits && <span id={UNSAVED_MESSAGE_ID}> Save the draft before submitting for approval.</span>}
        </p>
      )}
      {canApprove && (
        <>
          <p>
            <button type="button" disabled={busy} onClick={() => void run('approve')}>
              Approve offer
            </button>{' '}
            <button type="button" ref={requestButtonRef} disabled={busy} onClick={openDialog}>
              Request changes
            </button>
          </p>
          <dialog ref={dialogRef} aria-labelledby="request-changes-heading" onClose={handleDialogClose}>
            <form onSubmit={handleRequestChanges} noValidate>
              <h3 id="request-changes-heading">Request changes</h3>
              <div>
                <label htmlFor={COMMENT_ID}>Comment (required, up to {COMMENT_MAX_LENGTH} characters)</label>
                <br />
                <textarea
                  id={COMMENT_ID}
                  ref={commentRef}
                  rows={5}
                  cols={60}
                  value={comment}
                  disabled={busy}
                  aria-required={true}
                  aria-invalid={commentError ? true : undefined}
                  aria-describedby={commentError ? COMMENT_ERROR_ID : undefined}
                  onChange={(event: ChangeEvent<HTMLTextAreaElement>) => setComment(event.target.value)}
                />
                {commentError && <p id={COMMENT_ERROR_ID}>{commentError}</p>}
              </div>
              <p>
                <button type="submit" disabled={busy}>
                  Send request
                </button>{' '}
                <button type="button" onClick={closeDialog} disabled={busy}>
                  Cancel
                </button>
              </p>
            </form>
          </dialog>
        </>
      )}
    </section>
  );
}
