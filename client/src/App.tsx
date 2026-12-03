import { useEffect, useState, type ChangeEvent } from 'react';
import { ROLES, fetchMe, getStoredRole, isRole, storeRole, type Me, type Role } from './api';
import { OfferForm } from './OfferForm';
import { OffersListPage } from './OffersListPage';
import { AuditPage } from './AuditPage';
import { TemplatesPage } from './TemplatesPage';
import { NotificationsPage } from './NotificationsPage';
import { ApprovalsPage } from './ApprovalsPage';
import { CandidatePage } from './CandidatePage';

const PAGE_LABELS: Record<string, string> = {
  '/': 'Home',
  '/offers': 'Offers',
  '/offers/new': 'New offer',
  // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 8.
  '/approvals': 'Approvals',
  '/audit': 'Audit log',
  '/templates': 'Templates',
  '/notifications': 'Notifications',
};

type LoadState = 'loading' | 'ready' | 'error';

// AB#1234, criterion 4 and AB#1234 (offers): a page from /api/me matches the real path. A ":id" segment
// matches a numeric id only, so "/offers/new" is never treated as an offer id.
export function isPageAllowed(pages: string[], pathname: string): boolean {
  return pages.some((page) => {
    if (!page.includes(':')) {
      return page === pathname;
    }
    const pattern = new RegExp(`^${page.replace(/:[A-Za-z]+/g, '\\d+')}$`);
    return pattern.test(pathname);
  });
}

export default function App() {
  const [role, setRole] = useState<Role>(getStoredRole);
  const [me, setMe] = useState<Me | null>(null);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [path, setPath] = useState(window.location.pathname);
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

  // AB#1234, criterion 6: back and forward buttons update the page.
  useEffect(() => {
    function handlePopState() {
      setPath(window.location.pathname);
    }
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  // AB#1234, criterion 6: client-side navigation; state carries the warnings from a create to the offer page.
  function navigate(to: string, state: unknown = null) {
    window.history.pushState(state, '', to);
    setPath(to);
  }

  // AB#1234, criterion 5: the choice is kept in localStorage and sent on every API call.
  function handleRoleChange(event: ChangeEvent<HTMLSelectElement>) {
    const next = event.target.value;
    if (!isRole(next)) {
      return;
    }
    storeRole(next);
    setRole(next);
  }

  function renderPage(current: Me) {
    if (path === '/') {
      return (
        <section>
          <h1>NeevSys HR Onboarding Portal</h1>
          <p>The project foundation is in place.</p>
        </section>
      );
    }
    if (path === '/offers') {
      return <OffersListPage role={role} canCreate={current.pages.includes('/offers/new')} />;
    }
    // AB#1234 audit log story, criterion 7: the audit lookup page is shown only when /api/me lists it.
    if (path === '/audit') {
      return <AuditPage role={role} />;
    }
    // AB#1234 (story: Maintain offer letter templates and preview the letter), criterion 8: shown only when /api/me lists it.
    if (path === '/templates') {
      return <TemplatesPage role={role} />;
    }
    // AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 8: shown only when /api/me lists it.
    if (path === '/approvals') {
      return <ApprovalsPage role={role} />;
    }
    // Notifications story, criterion 8: shown only when /api/me lists it.
    if (path === '/notifications') {
      return <NotificationsPage role={role} />;
    }
    if (path === '/offers/new') {
      return <OfferForm key="new-offer" role={role} offerId={null} navigate={navigate} />;
    }
    const match = /^\/offers\/(\d+)$/.exec(path);
    if (match) {
      const offerId = Number(match[1]);
      return <OfferForm key={`offer-${offerId}`} role={role} offerId={offerId} navigate={navigate} />;
    }
    return null;
  }

  // AB#1234 (story: Candidate signs in securely from the invitation link), criteria 6 and 7: the candidate page has its
  // own session check and shows no staff navigation.
  // AB#1234 (story: Apply the portal look and feel), criterion 7: /candidate and /invite show the top bar with only the
  // product name and no navigation or role switcher; the candidate content is narrower.
  if (path === '/candidate' || isCandidatePath) {
    return (
      <>
        <header className="site-header">
          <span className="brand">NeevSys HR</span>
        </header>
        <main className="candidate-main">
          <CandidatePage />
        </main>
      </>
    );
  }

  // AB#1234 (story: Apply the portal look and feel), criterion 2: an offer detail path (/offers/123) marks the /offers link.
  const navPath = /^\/offers\/\d+$/.test(path) ? '/offers' : path;

  return (
    <>
      <header className="site-header">
        <span className="brand">NeevSys HR</span>
        {loadState === 'ready' && me && (
          <nav aria-label="Main">
            <ul>
              {me.pages
                .filter((page) => !page.includes(':'))
                .map((page) => (
                  // AB#1234 (story: Apply the portal look and feel), criterion 2: the link for the current path is marked.
                  <li key={page}>
                    <a href={page} aria-current={page === navPath ? 'page' : undefined}>
                      {PAGE_LABELS[page] ?? page}
                    </a>
                  </li>
                ))}
            </ul>
          </nav>
        )}
        <div className="header-role">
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
        </div>
      </header>
      <main>
        {loadState === 'loading' && <p role="status">Loading your access…</p>}
        {loadState === 'error' && (
          <p role="alert">Your access could not be loaded. Refresh the page to try again.</p>
        )}
        {loadState === 'ready' && me && !isCandidatePath && !isPageAllowed(me.pages, path) && (
          <section>
            <h1>You do not have access to this page</h1>
            <p>
              <a href="/">Go to the home page</a>
            </p>
          </section>
        )}
        {loadState === 'ready' && me && isPageAllowed(me.pages, path) && renderPage(me)}
      </main>
    </>
  );
}
