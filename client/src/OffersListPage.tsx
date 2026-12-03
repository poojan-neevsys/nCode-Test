import { useEffect, useState } from 'react';
import { apiFetch, readJson, type Offer, type Role } from './api';
import { StatusBadge } from './StatusBadge';

// AB#1234, criterion 7: the /offers page lists each offer's candidate name, email, status and last update.
type LoadState = 'loading' | 'ready' | 'error';

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export interface OffersListPageProps {
  role: Role;
  canCreate: boolean;
}

export function OffersListPage({ role, canCreate }: OffersListPageProps) {
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [offers, setOffers] = useState<Offer[]>([]);

  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    apiFetch('/api/offers', role)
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
      <h1>Offers</h1>
      {canCreate && (
        <p>
          <a href="/offers/new">New offer</a>
        </p>
      )}
      {loadState === 'loading' && <p role="status">Loading offers…</p>}
      {loadState === 'error' && <p role="alert">Offers could not be loaded. Refresh the page to try again.</p>}
      {loadState === 'ready' && offers.length === 0 && <p>No offers yet.</p>}
      {loadState === 'ready' && offers.length > 0 && (
        <table>
          <caption>Offers, most recently updated first</caption>
          <thead>
            <tr>
              <th scope="col">Candidate</th>
              <th scope="col">Email</th>
              <th scope="col">Status</th>
              <th scope="col">Last updated</th>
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
                <td>
                  <StatusBadge status={offer.status} />
                </td>
                <td>{formatDateTime(offer.updatedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
