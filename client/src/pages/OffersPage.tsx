import { useEffect, useState } from 'react';
import { apiRequest, type Offer, type PortalRole } from '../api';

interface OffersPageProps {
  role: PortalRole;
}

export default function OffersPage({ role }: OffersPageProps) {
  const [items, setItems] = useState<Offer[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    apiRequest<{ items: Offer[] }>('GET', '/api/offers')
      .then((data) => {
        if (active) {
          setItems(data.items);
        }
      })
      .catch(() => {
        if (active) {
          setError('The offers could not be loaded. Try again later.');
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <section>
      <h2>Offers</h2>
      {role === 'hr_admin' && (
        <p>
          <a href="/offers/new">New offer</a>
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {!error && items === null && <p role="status">Loading offers…</p>}
      {items !== null && items.length === 0 && <p>No offers yet.</p>}
      {items !== null && items.length > 0 && (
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
            {items.map((offer) => (
              <tr key={offer.id}>
                <td>
                  <a href={`/offers/${offer.id}`}>
                    {offer.firstName} {offer.lastName}
                  </a>
                </td>
                <td>{offer.email}</td>
                <td>{offer.status}</td>
                <td>{new Date(offer.updatedAt).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
