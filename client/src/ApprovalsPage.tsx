import { useEffect, useState } from 'react';
import { apiFetch, readJson, type Offer, type Role } from './api';

// AB#1234 (story: Submit an offer for approval, then approve it or request changes), criterion 8: the approver's list of
// offers in pending_approval, oldest first. Each row links to the offer page.
type LoadState = 'loading' | 'ready' | 'error';

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export interface ApprovalsPageProps {
  role: Role;
}

export function ApprovalsPage({ role }: ApprovalsPageProps) {
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [offers, setOffers] = useState<Offer[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    apiFetch('/api/approvals', role)
      .then(async (res) => {
        const data = res.ok ? await readJson<{ items: Offer[] }>(res) : null;
        if (cancelled) {
          return;
        }
        if (!data) {
          setLoadState('error');
          return;
        }
        setOffers(data.items);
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
  }, [role]);

  return (
    <section>
      <h1>Approvals</h1>
      {loadState === 'loading' && <p role="status">Loading approvals…</p>}
      {loadState === 'error' && <p role="alert">Approvals could not be loaded. Refresh the page to try again.</p>}
      {loadState === 'ready' && offers.length === 0 && <p>No offers are waiting for approval.</p>}
      {loadState === 'ready' && offers.length > 0 && (
        <table>
          <caption>Offers waiting for approval, oldest first</caption>
          <thead>
            <tr>
              <th scope="col">Candidate</th>
              <th scope="col">Email</th>
              <th scope="col">Waiting since</th>
            </tr>
          </thead>
          <tbody>
            {offers.map((offer) => (
              <tr key={offer.id}>
                <td>
                  <a href={`/offers/${offer.id}`}>
                    {offer.firstName} {offer.lastName}
                  </a>
                </td>
                <td>{offer.email}</td>
                <td>{formatDateTime(offer.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
