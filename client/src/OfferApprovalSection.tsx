import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  readJson,
  sendJson,
  type CandidateRequestRecord,
  type InvitationStatus,
  type Offer,
  type OfferErrorBody,
  type Role,
} from './api';

// AB#1234 (story: Submit an offer for approval, then approve it or request changes), criteria 1 to 4 and 7 to 9:
// the approval section on /offers/:id. Only the actions allowed for the current role and status are shown.
// AB#1234 (story: Release an approved offer and send the candidate a secure invitation): the release action and its status.
type OfferAction = 'submit' | 'approve' | 'request_changes' | 'release';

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
  release: 'Offer released.',
};

const INVITATION_LABELS: Record<InvitationStatus, string> = {
  queued: 'queued',
  sent: 'sent',
  failed: 'failed',
};

// The word the user retries with after a fixable problem, per action.
const RETRY_VERBS: Record<OfferAction, string> = {
  submit: 'submit',
  approve: 'approve',
  request_changes: 'request changes',
  release: 'release',
};

// AB#1234 (story: HR Admin decides on a candidate request and revises or keeps the offer), criteria 1 and 7.
type DecisionKind = 'revise' | 'keep';
const DECISION_NOTE_MAX_LENGTH = 1000;
const DECISION_NOTE_ID = 'offer-decision-note';
const DECISION_NOTE_ERROR_ID = 'offer-decision-note-error';
// The offer statuses in which a candidate request is waiting for HR's decision.
const PENDING_REQUEST_STATUSES: readonly string[] = ['corrections_requested', 'conditionally_accepted'];
const DECISION_LABELS: Record<DecisionKind, string> = { revise: 'Revise offer', keep: 'Keep offer' };
const DECISION_MESSAGES: Record<DecisionKind, string> = {
  revise: 'Offer sent back to draft for revision. A message about the update has been queued for the candidate.',
  keep: 'Offer kept as released. The HR note has been queued for the candidate, who can respond again.',
};
const REQUEST_TYPE_LABELS: Record<CandidateRequestRecord['type'], string> = {
  corrections: 'Request corrections',
  conditional: 'Accept with conditions',
};

function describeDecisionFailure(status: number, data: ActionBody | null): string {
  if (status === 409 && data?.error === 'NOT_LATEST') {
    return 'A newer request has come in since this one, so it can no longer be decided. Reload the page to see it.';
  }
  if (status === 409) {
    return `This offer is ${data?.status ?? 'no longer waiting for a decision'}, so the decision cannot be saved. Reload the page.`;
  }
  if (status === 403) {
    return 'You do not have permission to decide on this request.';
  }
  if (status === 404) {
    return 'This request could not be found.';
  }
  if (status === 0) {
    return 'The decision could not be saved because the connection failed. Try again.';
  }
  return 'The decision could not be saved because of a server error. Try again.';
}

function describeFailure(action: OfferAction, status: number, data: ActionBody | null): string {
  if (status === 400 && data?.error === 'INCOMPLETE') {
    const items = (data.missing ?? []).map((key) => MISSING_LABELS[key] ?? key);
    return `The offer is missing: ${items.join(', ')}. Save the draft with these filled in, then ${RETRY_VERBS[action]} again.`;
  }
  if (status === 409 && data?.error === 'JOINING_DATE_PASSED') {
    return `The joining date is in the past. Change it to today or later, save the draft, then ${RETRY_VERBS[action]} again.`;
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
  // AB#1234 (story: Release an approved offer and send the candidate a secure invitation): null before release.
  currentVersion: number | null;
  invitationStatus: InvitationStatus | null;
  // AB#1234 (story: HR Admin decides on a candidate request and revises or keeps the offer), criterion 7: every candidate
  // request, newest first, with its decision.
  candidateRequests: CandidateRequestRecord[];
  onChanged: (offer: Offer) => void;
}

const UNSAVED_MESSAGE_ID = 'offer-submit-unsaved';

export function OfferApprovalSection({
  role,
  offerId,
  offerStatus,
  reviewComment,
  hasUnsavedEdits,
  currentVersion,
  invitationStatus,
  candidateRequests,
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
  const releaseDialogRef = useRef<HTMLDialogElement>(null);
  const releaseButtonRef = useRef<HTMLButtonElement>(null);
  const releaseConfirmRef = useRef<HTMLButtonElement>(null);

  const canSubmit = role === 'hr_admin' && (offerStatus === 'draft' || offerStatus === 'changes_requested');
  const canApprove = role === 'approver' && offerStatus === 'pending_approval';
  // AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criterion 2: hr_admin releases
  // an approved offer after confirming that the candidate will be emailed.
  const canRelease = role === 'hr_admin' && offerStatus === 'approved';
  // AB#1234 (story: HR Admin decides on a candidate request and revises or keeps the offer), criteria 1 and 2: the latest
  // request is pending while the offer waits for HR and no decision has been recorded on it. Only hr_admin decides.
  const latestRequest = candidateRequests[0] ?? null;
  const pendingRequest =
    latestRequest !== null &&
    latestRequest.decision === null &&
    offerStatus !== null &&
    PENDING_REQUEST_STATUSES.includes(offerStatus)
      ? latestRequest
      : null;
  const canDecide = role === 'hr_admin' && pendingRequest !== null;
  const [decisionKind, setDecisionKind] = useState<DecisionKind>('revise');
  const [decisionNote, setDecisionNote] = useState('');
  const [decisionNoteError, setDecisionNoteError] = useState('');
  const decisionDialogRef = useRef<HTMLDialogElement>(null);
  const decisionNoteRef = useRef<HTMLTextAreaElement>(null);
  const reviseButtonRef = useRef<HTMLButtonElement>(null);
  const keepButtonRef = useRef<HTMLButtonElement>(null);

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
      setMessage(successMessage(action, outcome.offer));
      onChanged(outcome.offer);
      return;
    }
    setFormError(describeFailure(action, outcome.status, outcome.data));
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

  // AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criterion 2: the confirmation
  // dialog opens and takes focus on its confirm button. Escape or Cancel closes it without releasing.
  function openReleaseDialog() {
    releaseDialogRef.current?.showModal();
    releaseConfirmRef.current?.focus();
  }

  function closeReleaseDialog() {
    releaseDialogRef.current?.close();
  }

  function handleReleaseDialogClose() {
    releaseButtonRef.current?.focus();
  }

  async function confirmRelease() {
    if (busy) {
      return;
    }
    setBusy(true);
    setMessage('');
    setFormError('');
    const outcome = await send('release', null);
    setBusy(false);
    closeReleaseDialog();
    if (outcome.ok) {
      setMessage(successMessage('release', outcome.offer));
      onChanged(outcome.offer);
      return;
    }
    setFormError(describeFailure('release', outcome.status, outcome.data));
  }

  // AB#1234 (story: Candidate signs in securely from the invitation link), criterion 8: sends a new invitation and shows the
  // new invitation's delivery status once the server answers.
  async function resendInvitation() {
    if (busy) {
      return;
    }
    setBusy(true);
    setMessage('');
    setFormError('');
    let outcome: ActionOutcome;
    try {
      const res = await sendJson(`/api/offers/${offerId}/invitation`, role, 'POST', {});
      const data = await readJson<ActionBody>(res);
      outcome =
        res.ok && data && typeof data.id === 'number'
          ? { ok: true, offer: data as Offer }
          : { ok: false, status: res.status, data };
    } catch {
      outcome = { ok: false, status: 0, data: null };
    }
    setBusy(false);
    if (outcome.ok) {
      setMessage('A new invitation email has been queued. Earlier invitation links no longer work.');
      onChanged(outcome.offer);
      return;
    }
    setFormError(
      outcome.status === 409
        ? 'This offer has not been released, so no invitation can be sent.'
        : describeFailure('release', outcome.status, outcome.data),
    );
  }

  // AB#1234 (story: HR Admin decides on a candidate request and revises or keeps the offer), criterion 7: the dialog opens
  // with an empty, labelled note field and takes focus. Escape or Cancel closes it without deciding.
  function openDecisionDialog(kind: DecisionKind) {
    setDecisionKind(kind);
    setDecisionNote('');
    setDecisionNoteError('');
    decisionDialogRef.current?.showModal();
    decisionNoteRef.current?.focus();
  }

  function closeDecisionDialog() {
    decisionDialogRef.current?.close();
  }

  // Focus returns to the button that opened the dialog.
  function handleDecisionDialogClose() {
    (decisionKind === 'revise' ? reviseButtonRef : keepButtonRef).current?.focus();
  }

  // AB#1234 (story: HR Admin decides on a candidate request and revises or keeps the offer), criteria 1 and 5: the note is
  // checked here and on the server. A success replaces the request list with the stored decision.
  async function handleDecision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || pendingRequest === null) {
      return;
    }
    const text = decisionNote.trim();
    if (text.length === 0) {
      setDecisionNoteError('Enter a note for this decision.');
      decisionNoteRef.current?.focus();
      return;
    }
    if (Array.from(text).length > DECISION_NOTE_MAX_LENGTH) {
      setDecisionNoteError(`The note must be at most ${DECISION_NOTE_MAX_LENGTH} characters.`);
      decisionNoteRef.current?.focus();
      return;
    }
    setDecisionNoteError('');
    setBusy(true);
    setMessage('');
    setFormError('');
    let outcome: ActionOutcome;
    try {
      const res = await sendJson(
        `/api/offers/${offerId}/responses/${pendingRequest.id}/decision`,
        role,
        'POST',
        { decision: decisionKind, note: text },
      );
      const data = await readJson<ActionBody>(res);
      outcome =
        res.ok && data && typeof data.id === 'number'
          ? { ok: true, offer: data as Offer }
          : { ok: false, status: res.status, data };
    } catch {
      outcome = { ok: false, status: 0, data: null };
    }
    setBusy(false);
    if (outcome.ok) {
      closeDecisionDialog();
      setMessage(DECISION_MESSAGES[decisionKind]);
      onChanged(outcome.offer);
      return;
    }
    if (outcome.status === 400 && outcome.data?.errors?.note) {
      setDecisionNoteError(outcome.data.errors.note);
      decisionNoteRef.current?.focus();
      return;
    }
    closeDecisionDialog();
    setFormError(describeDecisionFailure(outcome.status, outcome.data));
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
    setFormError(describeFailure('request_changes', outcome.status, outcome.data));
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
      {currentVersion !== null && (
        <p>
          Released as version {currentVersion}. Invitation email:{' '}
          {invitationStatus ? INVITATION_LABELS[invitationStatus] : 'not sent'}.
        </p>
      )}
      {currentVersion !== null && role === 'hr_admin' && (
        <p>
          <button type="button" disabled={busy} onClick={() => void resendInvitation()}>
            Resend invitation
          </button>
        </p>
      )}
      <p role="status">{message}</p>
      {formError && <p role="alert">{formError}</p>}
      {/* AB#1234 (story: HR Admin decides on a candidate request and revises or keeps the offer), criterion 7: every request
          with its decision, so earlier requests stay visible. The text is plain text, so React escapes it. */}
      {candidateRequests.length > 0 && (
        <section aria-labelledby="candidate-request-history-heading">
          <h3 id="candidate-request-history-heading">Candidate requests</h3>
          <ul>
            {candidateRequests.map((request) => (
              <li key={request.id}>
                <p>
                  {REQUEST_TYPE_LABELS[request.type]} for version {request.versionNumber}, sent{' '}
                  {new Date(request.respondedAt).toLocaleString()}
                </p>
                <p style={{ whiteSpace: 'pre-wrap' }}>{request.text ?? ''}</p>
                {request.decision ? (
                  <>
                    <p>
                      HR decision: {DECISION_LABELS[request.decision.decision]}, recorded by HR admin on{' '}
                      {new Date(request.decision.decidedAt).toLocaleString()}.
                    </p>
                    <p style={{ whiteSpace: 'pre-wrap' }}>Note: {request.decision.note}</p>
                  </>
                ) : (
                  <p>No HR decision yet.</p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {canDecide && (
        <>
          <p>
            <button type="button" ref={reviseButtonRef} disabled={busy} onClick={() => openDecisionDialog('revise')}>
              Revise offer
            </button>{' '}
            <button type="button" ref={keepButtonRef} disabled={busy} onClick={() => openDecisionDialog('keep')}>
              Keep offer
            </button>
          </p>
          <dialog ref={decisionDialogRef} aria-labelledby="offer-decision-heading" onClose={handleDecisionDialogClose}>
            <form onSubmit={handleDecision} noValidate>
              <h3 id="offer-decision-heading">{DECISION_LABELS[decisionKind]}</h3>
              <div>
                <label htmlFor={DECISION_NOTE_ID}>
                  {decisionKind === 'keep'
                    ? `Note for the candidate (required, up to ${DECISION_NOTE_MAX_LENGTH} characters)`
                    : `Note for the record (required, up to ${DECISION_NOTE_MAX_LENGTH} characters)`}
                </label>
                <br />
                <textarea
                  id={DECISION_NOTE_ID}
                  ref={decisionNoteRef}
                  rows={5}
                  cols={60}
                  value={decisionNote}
                  disabled={busy}
                  aria-required={true}
                  aria-invalid={decisionNoteError ? true : undefined}
                  aria-describedby={decisionNoteError ? DECISION_NOTE_ERROR_ID : undefined}
                  onChange={(event: ChangeEvent<HTMLTextAreaElement>) => setDecisionNote(event.target.value)}
                />
                {decisionNoteError && <p id={DECISION_NOTE_ERROR_ID}>{decisionNoteError}</p>}
              </div>
              <p>
                <button type="submit" disabled={busy}>
                  Save decision
                </button>{' '}
                <button type="button" onClick={closeDecisionDialog} disabled={busy}>
                  Cancel
                </button>
              </p>
            </form>
          </dialog>
        </>
      )}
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
      {canRelease && (
        <>
          <p>
            <button
              type="button"
              ref={releaseButtonRef}
              disabled={busy || hasUnsavedEdits}
              aria-describedby={hasUnsavedEdits ? UNSAVED_MESSAGE_ID : undefined}
              onClick={openReleaseDialog}
            >
              Release offer
            </button>
            {hasUnsavedEdits && <span id={UNSAVED_MESSAGE_ID}> Save the draft before releasing the offer.</span>}
          </p>
          <dialog ref={releaseDialogRef} aria-labelledby="release-offer-heading" onClose={handleReleaseDialogClose}>
            <h3 id="release-offer-heading">Release offer</h3>
            <p>The candidate will be emailed a secure invitation to view this offer. Release it now?</p>
            <p>
              <button type="button" ref={releaseConfirmRef} disabled={busy} onClick={() => void confirmRelease()}>
                Release and email candidate
              </button>{' '}
              <button type="button" onClick={closeReleaseDialog} disabled={busy}>
                Cancel
              </button>
            </p>
          </dialog>
        </>
      )}
    </section>
  );
}

// AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criterion 2: the release
// message names the version the offer was released as.
function successMessage(action: OfferAction, offer: Offer): string {
  if (action === 'release' && typeof offer.currentVersion === 'number') {
    return `Offer released as version ${offer.currentVersion}. The candidate will be emailed an invitation.`;
  }
  return SUCCESS_MESSAGES[action];
}
