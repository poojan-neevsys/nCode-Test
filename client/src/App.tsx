import { useEffect, useState, type ReactNode } from 'react';
import { apiRequest, type PortalRole } from './api';
import OfferFormPage from './pages/OfferFormPage';
import OffersPage from './pages/OffersPage';

// Returned by GET /api/me. The role comes from the server's identity check, not from the browser.
interface Me {
  role: PortalRole | null;
  pages: string[];
}

function usePathname(): string {
  const [pathname, setPathname] = useState(window.location.pathname);
  useEffect(() => {
    const onChange = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onChange);
    return () => window.removeEventListener('popstate', onChange);
  }, []);
  return pathname;
}

const KNOWN_PAGES = ['/offers', '/offers/new', '/offers/:id'];

// Maps a concrete path to the route pattern used by GET /api/me (for example /offers/12 -> /offers/:id).
function routePattern(pathname: string): string {
  if (pathname === '/') {
    return '/offers';
  }
  if (/^\/offers\/\d+$/.test(pathname)) {
    return '/offers/:id';
  }
  return pathname;
}

function renderPage(pathname: string, me: Me) {
  const role = me.role;
  if (role === null) {
    return <p role="alert">You do not have access to this portal.</p>;
  }
  const pattern = routePattern(pathname);
  if (!me.pages.includes(pattern)) {
    return KNOWN_PAGES.includes(pattern) ? <p>This page is not available for your role.</p> : <p>Page not found.</p>;
  }
  if (pathname === '/' || pathname === '/offers') {
    return <OffersPage key={role} role={role} />;
  }
  if (pathname === '/offers/new') {
    return <OfferFormPage key={`${role}:new`} offerId={null} role={role} />;
  }
  const match = /^\/offers\/(\d+)$/.exec(pathname);
  if (match) {
    return <OfferFormPage key={`${role}:${pathname}`} offerId={Number(match[1])} role={role} />;
  }
  return <p>Page not found.</p>;
}

export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [meFailed, setMeFailed] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    let active = true;
    apiRequest<Me>('GET', '/api/me')
      .then((data) => {
        if (active) {
          setMe(data);
        }
      })
      .catch(() => {
        if (active) {
          setMeFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  let content: ReactNode;
  if (meFailed) {
    content = <p role="alert">The portal could not load your access details. Try again later.</p>;
  } else if (me === null) {
    content = <p role="status">Loading…</p>;
  } else {
    content = renderPage(pathname, me);
  }

  return (
    <main>
      <header>
        <h1>NeevSys HR Onboarding Portal</h1>
        <nav aria-label="Main">
          <a href="/offers">Offers</a>
        </nav>
      </header>
      {content}
    </main>
  );
}
