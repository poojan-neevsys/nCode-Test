import { useEffect, useRef, useState } from 'react';
import type { CandidateOffer } from './api';

// AB#1234 (story: Candidate signs in securely from the invitation link), criteria 6 and 7: /candidate greets a signed-in
// candidate with a Sign out button. Without a session it asks the candidate to use the link in the invitation email.
// The page does not use the staff role header.
// AB#1234 (story: Candidate views the current offer version), criteria 1 to 5: a signed-in candidate also sees the terms
// and letter of the offer, with one status message for the offer's state.
// AB#1234 (story: Candidate accepts the current offer version), criteria 6 and 7: Accept opens a confirmation dialog; after
// success the page shows the acceptance date and no response buttons.
type CandidateState =
  | { status: 'loading' }
  | { status: 'signed_in'; firstName: string }
  | { status: 'signed_out' }
  | { status: 'error' };

type OfferState = { status: 'loading' } | { status: 'ready'; offer: CandidateOffer } | { status: 'error' };

const NOT_SET = 'Not set';
const REVISING_MESSAGE = 'HR is revising your offer. You will get an email when it is ready.';
const CANNOT_RESPOND_MESSAGE = 'This offer cannot be responded to right now';
// AB#1234 (story: Candidate requests corrections or accepts with conditions), criterion 4: shown while HR reviews a request.
const WAITING_MESSAGE = 'Waiting for HR to review your request';
// AB#1234 (story: Freeze and resume an offer with a reason), criterion 4: shown while HR has the offer paused.
const PAUSED_MESSAGE = 'This offer is paused. HR will contact you.';
const CONFIRM_ID = 'accept-offer-confirm';

// AB#1234 (story: Candidate accepts the current offer version), criterion 4: messages for a refused acceptance.
function acceptFailureMessage(status: number, error: string | undefined): string {
  if (status === 409 && error === 'STALE_VERSION') {
    return 'This offer has changed since you opened it. Refresh the page to see the current version.';
  }
  if (status === 409) {
    return 'This offer can no longer be accepted.';
  }
  if (status === 400) {
    return 'Tick the box to confirm that you accept this version.';
  }
  return 'Your acceptance could not be saved. Try again.';
}

interface AcceptOfferProps {
  offer: CandidateOffer;
  onAccepted: (offer: CandidateOffer) => void;
}

// AB#1234 (story: Candidate accepts the current offer version), criterion 6: the Accept button opens a modal dialog. Confirm
// stays disabled until the checkbox is ticked. The native modal dialog keeps keyboard focus inside it and closes on Escape.
function AcceptOffer({ offer, onAccepted }: AcceptOfferProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const checkboxRef = useRef<HTMLInputElement>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const versionNumber = offer.version.number;

  function openDialog() {
    setConfirmed(false);
    setError('');
    dialogRef.current?.showModal();
    checkboxRef.current?.focus();
  }

  function closeDialog() {
    dialogRef.current?.close();
  }

  function handleDialogClose() {
    openButtonRef.current?.focus();
  }

  async function submitAcceptance() {
    if (busy || !confirmed) {
      return;
    }
    setBusy(true);
    setError('');
    let failure = 'Your acceptance could not be saved because the connection failed. Try again.';
    try {
      const res = await fetch('/api/candidate/offer/response', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'accept', versionNumber, confirmed: true }),
      });
      const data = (await res.json().catch(() => null)) as (Partial<CandidateOffer> & { error?: string }) | null;
      if (res.ok && data && data.terms && data.version && typeof data.letterText === 'string') {
        setBusy(false);
        closeDialog();
        onAccepted(data as CandidateOffer);
        return;
      }
      failure = acceptFailureMessage(res.status, data?.error);
    } catch {
      // The connection failed; the message above is shown.
    }
    setBusy(false);
    setError(failure);
  }

  return (
    <>
      <p>
        <button type="button" ref={openButtonRef} onClick={openDialog}>
          Accept offer
        </button>
      </p>
      <dialog ref={dialogRef} aria-labelledby="accept-offer-heading" onClose={handleDialogClose}>
        <h2 id="accept-offer-heading">Accept offer</h2>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submitAcceptance();
          }}
          noValidate
        >
          <div>
            <input
              id={CONFIRM_ID}
              ref={checkboxRef}
              type="checkbox"
              checked={confirmed}
              disabled={busy}
              onChange={(event) => setConfirmed(event.target.checked)}
            />{' '}
            <label htmlFor={CONFIRM_ID}>I accept the offer as described in version {versionNumber}</label>
          </div>
          {error && <p role="alert">{error}</p>}
          <p>
            <button type="submit" disabled={!confirmed || busy}>
              Confirm
            </button>{' '}
            <button type="button" onClick={closeDialog} disabled={busy}>
              Cancel
            </button>
          </p>
        </form>
      </dialog>
    </>
  );
}

// AB#1234 (story: Candidate declines the offer with a reason), criterion 2: the reason is 1 to 1000 characters after trimming.
const REASON_MAX_LENGTH = 1000;
const REASON_ID = 'decline-offer-reason';
const REASON_COUNTER_ID = 'decline-offer-reason-counter';
const REASON_ERROR_ID = 'decline-offer-reason-error';

// AB#1234 (story: Candidate declines the offer with a reason), criterion 3: messages for a refused decline.
function declineFailureMessage(status: number, error: string | undefined): string {
  if (status === 409 && error === 'STALE_VERSION') {
    return 'This offer has changed since you opened it. Refresh the page to see the current version.';
  }
  if (status === 409) {
    return 'This offer can no longer be declined.';
  }
  if (status === 400) {
    return `Enter a reason of 1 to ${REASON_MAX_LENGTH} characters.`;
  }
  return 'Your decline could not be saved. Try again.';
}

interface DeclineOfferProps {
  offer: CandidateOffer;
  onDeclined: (offer: CandidateOffer) => void;
}

// AB#1234 (story: Candidate declines the offer with a reason), criteria 1 to 3: Decline opens a modal dialog with a labelled
// reason field and a character counter. The reason is required; the server checks it again.
function DeclineOffer({ offer, onDeclined }: DeclineOfferProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const versionNumber = offer.version.number;
  const reasonLength = Array.from(reason.trim()).length;

  function openDialog() {
    setReason('');
    setError('');
    dialogRef.current?.showModal();
    reasonRef.current?.focus();
  }

  function closeDialog() {
    dialogRef.current?.close();
  }

  function handleDialogClose() {
    openButtonRef.current?.focus();
  }

  async function submitDecline() {
    if (busy) {
      return;
    }
    const text = reason.trim();
    if (text.length === 0) {
      setError('Enter a reason for declining.');
      reasonRef.current?.focus();
      return;
    }
    if (Array.from(text).length > REASON_MAX_LENGTH) {
      setError(`Reason must be at most ${REASON_MAX_LENGTH} characters.`);
      reasonRef.current?.focus();
      return;
    }
    setBusy(true);
    setError('');
    let failure = 'Your decline could not be saved because the connection failed. Try again.';
    try {
      const res = await fetch('/api/candidate/offer/response', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'decline', versionNumber, text }),
      });
      const data = (await res.json().catch(() => null)) as (Partial<CandidateOffer> & { error?: string }) | null;
      if (res.ok && data && data.terms && data.version && typeof data.letterText === 'string') {
        setBusy(false);
        closeDialog();
        onDeclined(data as CandidateOffer);
        return;
      }
      failure = declineFailureMessage(res.status, data?.error);
    } catch {
      // The connection failed; the message above is shown.
    }
    setBusy(false);
    setError(failure);
    reasonRef.current?.focus();
  }

  return (
    <>
      <p>
        <button type="button" className="btn-warn" ref={openButtonRef} onClick={openDialog}>
          Decline offer
        </button>
      </p>
      <dialog ref={dialogRef} aria-labelledby="decline-offer-heading" onClose={handleDialogClose}>
        <h2 id="decline-offer-heading">Decline offer</h2>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submitDecline();
          }}
          noValidate
        >
          <p>
            <label htmlFor={REASON_ID}>Reason for declining (required)</label>
            <br />
            <textarea
              id={REASON_ID}
              ref={reasonRef}
              rows={5}
              cols={50}
              value={reason}
              disabled={busy}
              aria-required="true"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${REASON_COUNTER_ID} ${REASON_ERROR_ID}` : REASON_COUNTER_ID}
              onChange={(event) => setReason(event.target.value)}
            />
          </p>
          <p id={REASON_COUNTER_ID}>{`${reasonLength} of ${REASON_MAX_LENGTH} characters`}</p>
          {error && <p id={REASON_ERROR_ID} role="alert">{error}</p>}
          <p>
            <button type="submit" disabled={busy}>
              Confirm decline
            </button>{' '}
            <button type="button" onClick={closeDialog} disabled={busy}>
              Cancel
            </button>
          </p>
        </form>
      </dialog>
    </>
  );
}

// AB#1234 (story: Candidate requests corrections or accepts with conditions), criteria 3 to 6: the request's type decides its
// wording. Corrections and conditional acceptance are not a final acceptance; HR decides what happens next.
type RequestKind = 'corrections' | 'conditional';

const REQUEST_TEXT_MAX_LENGTH = 2000;

const REQUEST_COPY: Record<RequestKind, { open: string; heading: string; label: string; error: string }> = {
  corrections: {
    open: 'Request corrections',
    heading: 'Request corrections',
    label: 'What needs to be corrected (required)',
    error: 'Describe the corrections you need.',
  },
  conditional: {
    open: 'Accept with conditions',
    heading: 'Accept with conditions',
    label: 'Your conditions (required)',
    error: 'Describe the conditions you want to attach to your acceptance.',
  },
};

// AB#1234 (story: Candidate requests corrections or accepts with conditions), criterion 3: messages for a refused request.
function requestFailureMessage(status: number, error: string | undefined): string {
  if (status === 409 && error === 'STALE_VERSION') {
    return 'This offer has changed since you opened it. Refresh the page to see the current version.';
  }
  if (status === 409) {
    return 'This offer can no longer be responded to.';
  }
  if (status === 400) {
    return `Enter 1 to ${REQUEST_TEXT_MAX_LENGTH} characters.`;
  }
  return 'Your request could not be sent. Try again.';
}

interface RequestOfferProps {
  offer: CandidateOffer;
  kind: RequestKind;
  onSent: (offer: CandidateOffer) => void;
}

// AB#1234 (story: Candidate requests corrections or accepts with conditions), criteria 1 to 3 and 6: the button opens a modal
// dialog with a labelled text field and a character counter. Confirm sends the request; the server checks the text again.
function RequestOffer({ offer, kind, onSent }: RequestOfferProps) {
  const copy = REQUEST_COPY[kind];
  const textId = `${kind}-offer-text`;
  const counterId = `${kind}-offer-text-counter`;
  const errorId = `${kind}-offer-text-error`;
  const headingId = `${kind}-offer-heading`;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openButtonRef = useRef<HTMLButtonElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const versionNumber = offer.version.number;
  const textLength = Array.from(text.trim()).length;

  function openDialog() {
    setText('');
    setError('');
    dialogRef.current?.showModal();
    textRef.current?.focus();
  }

  function closeDialog() {
    dialogRef.current?.close();
  }

  function handleDialogClose() {
    openButtonRef.current?.focus();
  }

  async function submitRequest() {
    if (busy) {
      return;
    }
    const value = text.trim();
    if (value.length === 0) {
      setError(copy.error);
      textRef.current?.focus();
      return;
    }
    if (Array.from(value).length > REQUEST_TEXT_MAX_LENGTH) {
      setError(`Text must be at most ${REQUEST_TEXT_MAX_LENGTH} characters.`);
      textRef.current?.focus();
      return;
    }
    setBusy(true);
    setError('');
    let failure = 'Your request could not be sent because the connection failed. Try again.';
    try {
      const res = await fetch('/api/candidate/offer/response', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: kind, versionNumber, text: value }),
      });
      const data = (await res.json().catch(() => null)) as (Partial<CandidateOffer> & { error?: string }) | null;
      if (res.ok && data && data.terms && data.version && typeof data.letterText === 'string') {
        setBusy(false);
        closeDialog();
        onSent(data as CandidateOffer);
        return;
      }
      failure = requestFailureMessage(res.status, data?.error);
    } catch {
      // The connection failed; the message above is shown.
    }
    setBusy(false);
    setError(failure);
    textRef.current?.focus();
  }

  return (
    <>
      <p>
        <button type="button" ref={openButtonRef} onClick={openDialog}>
          {copy.open}
        </button>
      </p>
      <dialog ref={dialogRef} aria-labelledby={headingId} onClose={handleDialogClose}>
        <h2 id={headingId}>{copy.heading}</h2>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submitRequest();
          }}
          noValidate
        >
          <p>
            <label htmlFor={textId}>{copy.label}</label>
            <br />
            <textarea
              id={textId}
              ref={textRef}
              rows={5}
              cols={50}
              value={text}
              disabled={busy}
              aria-required="true"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${counterId} ${errorId}` : counterId}
              onChange={(event) => setText(event.target.value)}
            />
          </p>
          <p id={counterId}>{`${textLength} of ${REQUEST_TEXT_MAX_LENGTH} characters`}</p>
          {error && <p id={errorId} role="alert">{error}</p>}
          <p>
            <button type="submit" disabled={busy}>
              Confirm
            </button>{' '}
            <button type="button" onClick={closeDialog} disabled={busy}>
              Cancel
            </button>
          </p>
        </form>
      </dialog>
    </>
  );
}

function OfferDetails({ offer, onAccepted }: { offer: CandidateOffer; onAccepted: (offer: CandidateOffer) => void }) {
  const { terms, version } = offer;
  const releasedDate = version.releasedAt.slice(0, 10);
  const statusRef = useRef<HTMLParagraphElement>(null);
  // AB#1234 (story: Candidate views the current offer version), criterion 5: one status message for the offer's state.
  // AB#1234 (story: Candidate accepts the current offer version), criterion 7: an accepted offer shows its acceptance date.
  // AB#1234 (story: Candidate declines the offer with a reason), criterion 5: a declined offer shows its decline date.
  const acceptedDate = offer.acceptedAt === null ? null : offer.acceptedAt.slice(0, 10);
  const declinedDate = offer.declinedAt === null ? null : offer.declinedAt.slice(0, 10);
  let statusMessage = '';
  if (acceptedDate !== null) {
    statusMessage = `You accepted this offer on ${acceptedDate}`;
  } else if (declinedDate !== null) {
    statusMessage = `You declined this offer on ${declinedDate}`;
  } else if (offer.frozen) {
    // AB#1234 (story: Freeze and resume an offer with a reason), criterion 4.
    statusMessage = PAUSED_MESSAGE;
  } else if (offer.status === 'corrections_requested' || offer.status === 'conditionally_accepted') {
    // AB#1234 (story: Candidate requests corrections or accepts with conditions), criterion 4.
    statusMessage = WAITING_MESSAGE;
  } else if (!offer.isCurrent) {
    statusMessage = REVISING_MESSAGE;
  } else if (!offer.canRespond) {
    statusMessage = CANNOT_RESPOND_MESSAGE;
  }

  // The response buttons disappear after an acceptance or a decline, so focus moves to the status message.
  function handleResponded(updated: CandidateOffer) {
    onAccepted(updated);
    window.setTimeout(() => statusRef.current?.focus(), 0);
  }

  return (
    <section aria-labelledby="offer-heading">
      <h2 id="offer-heading">Your offer</h2>
      <p>{`Version ${version.number}, released ${releasedDate}`}</p>
      <p role="status" ref={statusRef} tabIndex={-1}>
        {statusMessage}
      </p>
      <dl>
        <dt>First name</dt>
        <dd>{terms.firstName}</dd>
        <dt>Last name</dt>
        <dd>{terms.lastName}</dd>
        <dt>Job title</dt>
        <dd>{terms.jobTitle ?? NOT_SET}</dd>
        <dt>Department</dt>
        <dd>{terms.department ?? NOT_SET}</dd>
        <dt>Joining date</dt>
        <dd>{terms.joiningDate ?? NOT_SET}</dd>
        <dt>Manager</dt>
        <dd>{terms.managerName ?? NOT_SET}</dd>
        <dt>Annual amount</dt>
        <dd>{terms.annualAmount === null ? NOT_SET : terms.annualAmount.toLocaleString('en-US')}</dd>
        <dt>Currency</dt>
        <dd>{terms.currency ?? NOT_SET}</dd>
      </dl>
      <h3>Letter</h3>
      <p style={{ whiteSpace: 'pre-wrap' }}>{offer.letterText}</p>
      <p>
        <a href={`/api/candidate/offer/versions/${version.number}/pdf`}>Download this version as a PDF</a>
      </p>
      {offer.canRespond && <AcceptOffer offer={offer} onAccepted={handleResponded} />}
      {offer.canRespond && <DeclineOffer offer={offer} onDeclined={handleResponded} />}
      {/* AB#1234 (story: Candidate requests corrections or accepts with conditions), criteria 1 to 3 and 6. */}
      {offer.canRespond && <RequestOffer offer={offer} kind="corrections" onSent={handleResponded} />}
      {offer.canRespond && <RequestOffer offer={offer} kind="conditional" onSent={handleResponded} />}
    </section>
  );
}

export function CandidatePage() {
  const [state, setState] = useState<CandidateState>({ status: 'loading' });
  const [offerState, setOfferState] = useState<OfferState>({ status: 'loading' });
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetch('/api/candidate/me')
      .then(async (res) => {
        if (cancelled) {
          return;
        }
        if (res.status === 401) {
          setState({ status: 'signed_out' });
          return;
        }
        const data = res.ok ? ((await res.json()) as { firstName?: unknown }) : null;
        if (cancelled) {
          return;
        }
        if (data && typeof data.firstName === 'string') {
          setState({ status: 'signed_in', firstName: data.firstName });
        } else {
          setState({ status: 'error' });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState({ status: 'error' });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // AB#1234 (story: Candidate views the current offer version), criteria 1 and 4: the offer is loaded once the candidate is
  // signed in. A 401 means the session has ended, so the page shows the signed-out message.
  useEffect(() => {
    if (state.status !== 'signed_in') {
      return;
    }
    let cancelled = false;
    fetch('/api/candidate/offer')
      .then(async (res) => {
        if (cancelled) {
          return;
        }
        if (res.status === 401) {
          setState({ status: 'signed_out' });
          return;
        }
        const data = res.ok ? ((await res.json()) as Partial<CandidateOffer>) : null;
        if (cancelled) {
          return;
        }
        if (data && data.terms && data.version && typeof data.letterText === 'string') {
          setOfferState({ status: 'ready', offer: data as CandidateOffer });
        } else {
          setOfferState({ status: 'error' });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setOfferState({ status: 'error' });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [state.status]);

  async function signOut() {
    setSigningOut(true);
    setSignOutError('');
    try {
      const res = await fetch('/api/candidate/logout', { method: 'POST' });
      if (res.ok || res.status === 401) {
        setState({ status: 'signed_out' });
      } else {
        setSignOutError('Sign out failed. Try again.');
      }
    } catch {
      setSignOutError('Sign out failed because the connection failed. Try again.');
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <section>
      {state.status === 'loading' && <p role="status">Loading…</p>}
      {state.status === 'signed_in' && (
        <>
          <h1>Welcome, {state.firstName}</h1>
          <p>
            <button type="button" onClick={() => void signOut()} disabled={signingOut}>
              Sign out
            </button>
          </p>
          {offerState.status === 'loading' && <p role="status">Loading your offer…</p>}
          {offerState.status === 'ready' && (
            <OfferDetails
              offer={offerState.offer}
              onAccepted={(offer) => setOfferState({ status: 'ready', offer })}
            />
          )}
          {offerState.status === 'error' && (
            <p role="alert">Your offer could not be loaded. Refresh the page to try again.</p>
          )}
        </>
      )}
      {state.status === 'signed_out' && <p role="status">Please use the link in your invitation email.</p>}
      {state.status === 'error' && (
        <p role="alert">Your sign-in could not be checked. Refresh the page to try again.</p>
      )}
      {signOutError && <p role="alert">{signOutError}</p>}
    </section>
  );
}
