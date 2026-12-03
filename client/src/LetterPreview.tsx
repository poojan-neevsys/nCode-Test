import { useState } from 'react';
import { apiFetch, readJson, type LetterPreview as LetterPreviewBody, type Role } from './api';

// AB#1234 (story: Maintain offer letter templates and preview the letter), criteria 5 to 8: the Preview action on /offers/:id.
export interface LetterPreviewProps {
  role: Role;
  offerId: number;
  // Runs before the preview is requested, so a template picked on the form is saved first. Resolves false when that failed.
  prepare: () => Promise<boolean>;
}

export function LetterPreview({ role, offerId, prepare }: LetterPreviewProps) {
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [preview, setPreview] = useState<LetterPreviewBody | null>(null);

  async function handlePreview() {
    if (busy) {
      return;
    }
    setBusy(true);
    setErrorMessage('');
    setStatusMessage('Loading preview…');
    try {
      const ready = await prepare();
      if (!ready) {
        setStatusMessage('');
        return;
      }
      const res = await apiFetch(`/api/offers/${offerId}/preview`, role);
      if (res.status === 409) {
        setPreview(null);
        setStatusMessage('');
        setErrorMessage('This offer has no template. Choose a template, then preview again.');
        return;
      }
      const data = res.ok ? await readJson<LetterPreviewBody>(res) : null;
      if (!data) {
        setPreview(null);
        setStatusMessage('');
        setErrorMessage('The preview could not be loaded. Try again.');
        return;
      }
      setPreview(data);
      setStatusMessage('Preview loaded.');
    } catch {
      setPreview(null);
      setStatusMessage('');
      setErrorMessage('The preview could not be loaded because the connection failed. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="letter-heading">
      <h2 id="letter-heading">Offer letter</h2>
      <p>
        <button type="button" onClick={handlePreview} disabled={busy}>
          Preview
        </button>
      </p>
      <p role="status">{statusMessage}</p>
      {errorMessage && <p role="alert">{errorMessage}</p>}
      {preview && (
        <>
          {/* The letter is set as text content, so line breaks are kept and no markup in the template is rendered. */}
          <pre tabIndex={0} aria-label="Letter preview">
            {preview.text}
          </pre>
          {preview.missing.length > 0 && (
            <section aria-labelledby="complete-heading">
              <h3 id="complete-heading">Complete before submitting</h3>
              <ul>
                {preview.missing.map((name) => (
                  <li key={name}>{name}</li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </section>
  );
}
