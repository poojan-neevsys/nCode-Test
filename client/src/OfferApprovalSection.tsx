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

// AB#1234 (story: Freeze and resume an offer with a reason), criteria 2, 5 and 7: the freeze reason is 1 to 500 characters
// after trimming. Freeze is offered only in these statuses (assumed, Q-013 open); the server checks them too.
type FreezeAction = 'freeze' | 'resume';
const FREEZE_REASON_MAX_LENGTH = 500;
const FREEZE_REASON_ID = 'offer-freeze-reason';
const FREEZE_REASON_ERROR_ID = 'offer-freeze-reason-error';
const FREEZABLE_STATUSES: readonly string[] = [
  'pending_approval',
  'approved',
  'released',
  'corrections_requested',
  'conditionally_accepted',
];
const FREEZE_MESSAGE = 'Offer frozen. The candidate will see that the offer is paused.';
const RESUME_MESSAGE = 'Offer resumed.';

// AB#1234 (story: Revert an offer to draft for correction), criteria 1 and 7: revert is offered only in these statuses (assumed,
// Q-013 open); the server checks them too. The reason is 1 to 500 characters after trimming.
const REVERTIBLE_STATUSES: readonly string[] = ['approved', 'released', 'corrections_requested', 'conditionally_accepted'];
const REVERT_REASON_MAX_LENGTH = 500;
const REVERT_REASON_ID = 'offer-revert-reason';
const REVERT_REASON_ERROR_ID = 'offer-revert-reason-error';
const REVERT_MESSAGE = 'Offer reverted to draft for correction.';

function describeRevertFailure(status: number, data: ActionBody | null): string {
  if (status === 409 && data?.error === 'FROZEN') {
    return 'This offer is frozen, so it cannot be reverted. Resume it first.';
  }
  if (status === 409) {
    return `This offer is ${data?.status ?? 'no longer in a state that allows revert'}, so it cannot be reverted. Reload the page to see its current state.`;
  }
  if (status === 403) {
    return 'You do not have permission to revert this offer.';
  }
  if (status === 404) {
    return 'This offer could not be found.';
  }
  if (status === 0) {
    return 'The action could not be completed because the connection failed. Try again.';
  }
  return 'The action could not be completed because of a server error. Try again.';
}

function describeFreezeFailure(action: FreezeAction, status: number): string {
  if (status === 409) {
    return `This offer cannot be ${action === 'freeze' ? 'frozen' : 'resumed'} right now. Reload the page to see its current state.`;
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
  // AB#1234 (story: Freeze and resume an offer with a reason), criterion 7: true while the offer is frozen. A frozen offer
  // offers only Resume to HR.
  frozen: boolean;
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
  frozen,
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

  // AB#1234 (story: Freeze and resume an offer with a reason), criterion 3: a frozen offer takes no other action here.
  const canSubmit = role === 'hr_admin' && !frozen && (offerStatus === 'draft' || offerStatus === 'changes_requested');
  const canApprove = role === 'approver' && !frozen && offerStatus === 'pending_approval';
  // AB#1234 (story: Release an approved offer and send the candidate a secure invitation), criterion 2: hr_admin releases
  // an approved offer after confirming that the candidate will be emailed.
  const canRelease = role === 'hr_admin' && !frozen && offerStatus === 'approved';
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
  const canDecide = role === 'hr_admin' && !frozen && pendingRequest !== null;
  const [decisionKind, setDecisionKind] = useState<DecisionKind>('revise');
  const [decisionNote, setDecisionNote] = useState('');
  const [decisionNoteError, setDecisionNoteError] = useState('');
  const decisionDialogRef = useRef<HTMLDialogElement>(null);
  const decisionNoteRef = useRef<HTMLTextAreaElement>(null);
  const reviseButtonRef = useRef<HTMLButtonElement>(null);
  const keepButtonRef = useRef<HTMLButtonElement>(null);
  // AB#1234 (story: Freeze and resume an offer with a reason), criteria 1, 2 and 5: hr_admin freezes an offer that may be
  // frozen (never one that is already frozen) and resumes a frozen offer. Resume has no dialog.
  const canFreeze =
    role === 'hr_admin' && !frozen && offerStatus !== null && FREEZABLE_STATUSES.includes(offerStatus);
  const canResume = role === 'hr_admin' && frozen;
  const [freezeReason, setFreezeReason] = useState('');
  const [freezeReasonError, setFreezeReasonError] = useState('');
  const freezeDialogRef = useRef<HTMLDialogElement>(null);
  const freezeButtonRef = useRef<HTMLButtonElement>(null);
  const freezeReasonRef = useRef<HTMLTextAreaElement>(null);
  // AB#1234 (story: Revert an offer to draft for correction), criteria 1 and 7: hr_admin reverts with a required reason.
  const canRevert =
    role === 'hr_admin' && !frozen && offerStatus !== null && REVERTIBLE_STATUSES.includes(offerStatus);
  const [revertReason, setRevertReason] = useState('');
  const [revertReasonError, setRevertReasonError] = useState('');
  const revertDialogRef = useRef<HTMLDialogElement>(null);
  const revertButtonRef = useRef<HTMLButtonElement>(null);
  const revertReasonRef = useRef<HTMLTextAreaElement>(null);

  // Posts one action to /api/offers/:id/actions and reports whether the server stored it.
  async function postAction(body: Record<string, unknown>): Promise<ActionOutcome> {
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

  function send(action: OfferAction, text: string | null): Promise<ActionOutcome> {
    return postAction(text === null ? { action } : { action, comment: text });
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

  // AB#1234 (story: Freeze and resume an offer with a reason), criterion 2: the dialog opens with an empty, labelled reason
  // field and takes focus. Escape or Cancel closes it without freezing.
  function openFreezeDialog() {
    setFreezeReason('');
    setFreezeReasonError('');
    freezeDialogRef.current?.showModal();
    freezeReasonRef.current?.focus();
  }

  function closeFreezeDialog() {
    freezeDialogRef.current?.close();
  }

  // Focus returns to the Freeze button that opened the dialog.
  function handleFreezeDialogClose() {
    freezeButtonRef.current?.focus();
  }

  // AB#1234 (story: Freeze and resume an offer with a reason), criteria 2 and 3: the reason is checked here and on the
  // server. A 400 errors.reason is shown next to the field; the typed reason stays in the dialog.
  async function handleFreeze(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) {
      return;
    }
    const text = freezeReason.trim();
    if (text.length === 0) {
      setFreezeReasonError('Enter a reason for freezing this offer.');
      freezeReasonRef.current?.focus();
      return;
    }
    if (Array.from(text).length > FREEZE_REASON_MAX_LENGTH) {
      setFreezeReasonError(`The reason must be at most ${FREEZE_REASON_MAX_LENGTH} characters.`);
      freezeReasonRef.current?.focus();
      return;
    }
    setFreezeReasonError('');
    setBusy(true);
    setMessage('');
    setFormError('');
    const outcome = await postAction({ action: 'freeze', reason: text });
    setBusy(false);
    if (outcome.ok) {
      closeFreezeDialog();
      setMessage(FREEZE_MESSAGE);
      onChanged(outcome.offer);
      return;
    }
    if (outcome.status === 400 && outcome.data?.errors?.reason) {
      setFreezeReasonError(outcome.data.errors.reason);
      freezeReasonRef.current?.focus();
      return;
    }
    closeFreezeDialog();
    setFormError(describeFreezeFailure('freeze', outcome.status));
  }

  // AB#1234 (story: Freeze and resume an offer with a reason), criteria 4 and 5: resume clears the flag; the status is unchanged.
  // AB#1234 (story: Revert an offer to draft for correction), criterion 7: the dialog opens with an empty, labelled reason
  // field and takes focus. Escape or Cancel closes it without reverting.
  function openRevertDialog() {
    setRevertReason('');
    setRevertReasonError('');
    revertDialogRef.current?.showModal();
    revertReasonRef.current?.focus();
  }

  function closeRevertDialog() {
    revertDialogRef.current?.close();
  }

  // Focus returns to the Revert button that opened the dialog.
  function handleRevertDialogClose() {
    revertButtonRef.current?.focus();
  }

  // AB#1234 (story: Revert an offer to draft for correction), criteria 1 and 7: the reason is checked here and on the server.
  // A 400 errors.reason is shown next to the field; the typed reason stays in the dialog.
  async function handleRevert(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) {
      return;
    }
    const text = revertReason.trim();
    if (text.length === 0) {
      setRevertReasonError('Enter a reason for reverting this offer.');
      revertReasonRef.current?.focus();
      return;
    }
    if (Array.from(text).length > REVERT_REASON_MAX_LENGTH) {
      setRevertReasonError(`The reason must be at most ${REVERT_REASON_MAX_LENGTH} characters.`);
      revertReasonRef.current?.focus();
      return;
    }
    setRevertReasonError('');
    setBusy(true);
    setMessage('');
    setFormError('');
    const outcome = await postAction({ action: 'revert', reason: text });
    setBusy(false);
    if (outcome.ok) {
      closeRevertDialog();
      setMessage(REVERT_MESSAGE);
      onChanged(outcome.offer);
      return;
    }
    if (outcome.status === 400 && outcome.data?.errors?.reason) {
      setRevertReasonError(outcome.data.errors.reason);
      revertReasonRef.current?.focus();
      return;
    }
    closeRevertDialog();
    setFormError(describeRevertFailure(outcome.status, outcome.data));
  }

  async function resumeOffer() {
    if (busy) {
      return;
    }
    setBusy(true);
    setMessage('');
    setFormError('');
    const outcome = await postAction({ action: 'resume' });
    setBusy(false);
    if (outcome.ok) {
      setMessage(RESUME_MESSAGE);
      onChanged(outcome.offer);
      return;
    }
    setFormError(describeFreezeFailure('resume', outcome.status));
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
      {currentVersion !== null && role === 'hr_admin' && !frozen && (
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
      {/* AB#1234 (story: Freeze and resume an offer with a reason), criteria 2, 5 and 7: hr_admin freezes with a required
          reason, or resumes a frozen offer. */}
      {canFreeze && (
        <>
          <p>
            <button type="button" className="btn-warn" ref={freezeButtonRef} disabled={busy} onClick={openFreezeDialog}>
              Freeze offer
            </button>
          </p>
          <dialog ref={freezeDialogRef} aria-labelledby="freeze-offer-heading" onClose={handleFreezeDialogClose}>
            <form onSubmit={handleFreeze} noValidate>
              <h3 id="freeze-offer-heading">Freeze offer</h3>
              <div>
                <label htmlFor={FREEZE_REASON_ID}>
                  Reason for freezing (required, up to {FREEZE_REASON_MAX_LENGTH} characters)
                </label>
                <br />
                <textarea
                  id={FREEZE_REASON_ID}
                  ref={freezeReasonRef}
                  rows={5}
                  cols={60}
                  value={freezeReason}
                  disabled={busy}
                  aria-required={true}
                  aria-invalid={freezeReasonError ? true : undefined}
                  aria-describedby={freezeReasonError ? FREEZE_REASON_ERROR_ID : undefined}
                  onChange={(event: ChangeEvent<HTMLTextAreaElement>) => setFreezeReason(event.target.value)}
                />
                {freezeReasonError && <p id={FREEZE_REASON_ERROR_ID}>{freezeReasonError}</p>}
              </div>
              <p>
                <button type="submit" disabled={busy}>
                  Confirm freeze
                </button>{' '}
                <button type="button" onClick={closeFreezeDialog} disabled={busy}>
                  Cancel
                </button>
              </p>
            </form>
          </dialog>
        </>
      )}
      {canResume && (
        <p>
          <button type="button" disabled={busy} onClick={() => void resumeOffer()}>
            Resume offer
          </button>
        </p>
      )}
      {/* AB#1234 (story: Revert an offer to draft for correction), criteria 1 and 7: hr_admin reverts with a required reason. */}
      {canRevert && (
        <>
          <p>
            <button type="button" className="btn-warn" ref={revertButtonRef} disabled={busy} onClick={openRevertDialog}>
              Revert offer
            </button>
          </p>
          <dialog ref={revertDialogRef} aria-labelledby="revert-offer-heading" onClose={handleRevertDialogClose}>
            <form onSubmit={handleRevert} noValidate>
              <h3 id="revert-offer-heading">Revert offer to draft</h3>
              <div>
                <label htmlFor={REVERT_REASON_ID}>
                  Reason for reverting (required, up to {REVERT_REASON_MAX_LENGTH} characters)
                </label>
                <br />
                <textarea
                  id={REVERT_REASON_ID}
                  ref={revertReasonRef}
                  rows={5}
                  cols={60}
                  value={revertReason}
                  disabled={busy}
                  aria-required={true}
                  aria-invalid={revertReasonError ? true : undefined}
                  aria-describedby={revertReasonError ? REVERT_REASON_ERROR_ID : undefined}
                  onChange={(event: ChangeEvent<HTMLTextAreaElement>) => setRevertReason(event.target.value)}
                />
                {revertReasonError && <p id={REVERT_REASON_ERROR_ID}>{revertReasonError}</p>}
              </div>
              <p>
                <button type="submit" disabled={busy}>
                  Confirm revert
                </button>{' '}
                <button type="button" onClick={closeRevertDialog} disabled={busy}>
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
