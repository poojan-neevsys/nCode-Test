import { useEffect, useState } from 'react';
import type { CandidateOffer } from './api';

// AB#1234 (story: Candidate signs in securely from the invitation link), criteria 6 and 7: /candidate greets a signed-in
// candidate with a Sign out button. Without a session it asks the candidate to use the link in the invitation email.
// The page does not use the staff role header.
// AB#1234 (story: Candidate views the current offer version), criteria 1 to 5: a signed-in candidate also sees the terms
// and letter of the offer, with one status message for the offer's state.
type CandidateState =
  | { status: 'loading' }
  | { status: 'signed_in'; firstName: string }
  | { status: 'signed_out' }
  | { status: 'error' };

type OfferState = { status: 'loading' } | { status: 'ready'; offer: CandidateOffer } | { status: 'error' };

const NOT_SET = 'Not set';
const REVISING_MESSAGE = 'HR is revising your offer. You will get an email when it is ready.';
const CANNOT_RESPOND_MESSAGE = 'This offer cannot be responded to right now';

function OfferDetails({ offer }: { offer: CandidateOffer }) {
  const { terms, version } = offer;
  const releasedDate = version.releasedAt.slice(0, 10);
  // AB#1234 (story: Candidate views the current offer version), criterion 5: one status message for the offer's state.
  let statusMessage: string | null = null;
  if (!offer.isCurrent) {
    statusMessage = REVISING_MESSAGE;
  } else if (!offer.canRespond) {
    statusMessage = CANNOT_RESPOND_MESSAGE;
  }
  return (
    <section aria-labelledby="offer-heading">
      <h2 id="offer-heading">Your offer</h2>
      <p>{`Version ${version.number}, released ${releasedDate}`}</p>
      {statusMessage !== null && <p role="status">{statusMessage}</p>}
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
          {offerState.status === 'ready' && <OfferDetails offer={offerState.offer} />}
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
