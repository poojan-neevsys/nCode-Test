import { useEffect, useState } from 'react';

// AB#1234 (story: Candidate signs in securely from the invitation link), criteria 6 and 7: /candidate greets a signed-in
// candidate with a Sign out button. Without a session it asks the candidate to use the link in the invitation email.
// The page does not use the staff role header.
type CandidateState =
  | { status: 'loading' }
  | { status: 'signed_in'; firstName: string }
  | { status: 'signed_out' }
  | { status: 'error' };

export function CandidatePage() {
  const [state, setState] = useState<CandidateState>({ status: 'loading' });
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
