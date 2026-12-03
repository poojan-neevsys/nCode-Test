import { useEffect, useState } from 'react';
import { apiFetch, readJson, type Role } from './api';

// AB#1234 (story: Download each released offer version as a PDF), criteria 1 and 5: the Versions section of an offer.
// Lists each released version and downloads its PDF. The role travels in a header, so the PDF is fetched with it and
// saved from a blob; a plain link would not send the header.

interface OfferVersionItem {
  number: number;
  status: 'current' | 'superseded';
  releasedAt: string;
}

export interface VersionsSectionProps {
  role: Role;
  offerId: number;
  // The current version number; a change (a new release) reloads the list.
  currentVersion: number | null;
}

const STATUS_LABELS: Record<OfferVersionItem['status'], string> = {
  current: 'Current',
  superseded: 'Superseded',
};

type LoadState = 'loading' | 'ready' | 'error';

export function VersionsSection({ role, offerId, currentVersion }: VersionsSectionProps) {
  const [versions, setVersions] = useState<OfferVersionItem[]>([]);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [downloadMessage, setDownloadMessage] = useState('');
  const [downloadError, setDownloadError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    apiFetch(`/api/offers/${offerId}/versions`, role)
      .then(async (res) => {
        const data = res.ok ? await readJson<{ items: OfferVersionItem[] }>(res) : null;
        if (cancelled) {
          return;
        }
        if (data) {
          setVersions(data.items);
          setLoadState('ready');
        } else {
          setLoadState('error');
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
  }, [offerId, role, currentVersion]);

  async function downloadPdf(number: number) {
    const filename = `offer-${offerId}-v${number}.pdf`;
    setDownloadError('');
    setDownloadMessage(`Preparing ${filename}…`);
    try {
      const res = await apiFetch(`/api/offers/${offerId}/versions/${number}/pdf`, role);
      if (!res.ok) {
        setDownloadMessage('');
        setDownloadError(`The PDF for version ${number} could not be downloaded. Try again.`);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
      setDownloadMessage(`Downloaded ${filename}.`);
    } catch {
      setDownloadMessage('');
      setDownloadError(`The PDF for version ${number} could not be downloaded. Try again.`);
    }
  }

  return (
    <section aria-labelledby="versions-heading">
      <h2 id="versions-heading">Versions</h2>
      {loadState === 'loading' && <p role="status">Loading versions…</p>}
      {loadState === 'error' && <p role="alert">The versions could not be loaded. Refresh the page to try again.</p>}
      {loadState === 'ready' && versions.length === 0 && <p>No versions have been released yet.</p>}
      {loadState === 'ready' && versions.length > 0 && (
        <table>
          <thead>
            <tr>
              <th scope="col">Version</th>
              <th scope="col">Status</th>
              <th scope="col">Released</th>
              <th scope="col">PDF</th>
            </tr>
          </thead>
          <tbody>
            {versions.map((version) => (
              <tr key={version.number}>
                <td>{version.number}</td>
                <td>{STATUS_LABELS[version.status] ?? version.status}</td>
                <td>{version.releasedAt.slice(0, 10)}</td>
                <td>
                  <a
                    href={`/api/offers/${offerId}/versions/${version.number}/pdf`}
                    aria-label={`Download PDF for version ${version.number}`}
                    onClick={(event) => {
                      event.preventDefault();
                      void downloadPdf(version.number);
                    }}
                  >
                    Download PDF
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p role="status">{downloadMessage}</p>
      {downloadError && <p role="alert">{downloadError}</p>}
    </section>
  );
}
