import { useEffect, useState, type ChangeEvent } from 'react';
import { ROLES, fetchMe, getStoredRole, isRole, storeRole, type Me, type Role } from './api';

const PAGE_LABELS: Record<string, string> = {
  '/': 'Home',
};

type LoadState = 'loading' | 'ready' | 'error';

export default function App() {
  const [role, setRole] = useState<Role>(getStoredRole);
  const [me, setMe] = useState<Me | null>(null);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const path = window.location.pathname;
  // AB#1234, criterion 6: candidate invitation pages use their own sign-in (story 12) and are not
  // covered by the staff page check.
  const isCandidatePath = path === '/invite' || path.startsWith('/invite/');

  // AB#1234, criterion 5: the navigation is rebuilt from GET /api/me whenever the role changes.
  useEffect(() => {
    let cancelled = false;
    setMe(null);
    setLoadState('loading');
    fetchMe(role)
      .then((data) => {
        if (!cancelled) {
          setMe(data);
          setLoadState('ready');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadState('error');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [role]);

  // AB#1234, criterion 5: the choice is kept in localStorage and sent on every API call.
  function handleRoleChange(event: ChangeEvent<HTMLSelectElement>) {
    const next = event.target.value;
    if (!isRole(next)) {
      return;
    }
    storeRole(next);
    setRole(next);
  }

  return (
    <>
      <header>
        <p>
          <span>Current role: </span>
          <strong>{role}</strong>
        </p>
        <div>
          <label htmlFor="role-switcher">Role</label>{' '}
          <select id="role-switcher" value={role} onChange={handleRoleChange}>
            {ROLES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>{' '}
          <span>Development sign-in</span>
        </div>
        {loadState === 'ready' && me && (
          <nav aria-label="Main">
            <ul>
              {me.pages.map((page) => (
                <li key={page}>
                  <a href={page}>{PAGE_LABELS[page] ?? page}</a>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </header>
      <main>
        {loadState === 'loading' && <p role="status">Loading your access…</p>}
        {loadState === 'error' && (
          <p role="alert">Your access could not be loaded. Refresh the page to try again.</p>
        )}
        {loadState === 'ready' && me && !isCandidatePath && !me.pages.includes(path) && (
          <section>
            <h1>You do not have access to this page</h1>
            <p>
              <a href="/">Go to the home page</a>
            </p>
          </section>
        )}
        {loadState === 'ready' && me && me.pages.includes(path) && path === '/' && (
          <section>
            <h1>NeevSys HR Onboarding Portal</h1>
            <p>The project foundation is in place.</p>
          </section>
        )}
      </main>
    </>
  );
}
