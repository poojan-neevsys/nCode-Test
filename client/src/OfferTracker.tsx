import { useEffect, useState } from 'react';
import { fetchOfferTimeline, type OfferTimeline, type Role, type TimelineMarker, type TimelineStage } from './api';

// AB#1234 (story: Show a lifecycle tracker on each offer), criteria 4 to 6: the lifecycle tracker on /offers/:id.
// The stages are an ordered list; the current stage has aria-current="step". Each stage's state is written as text
// as well as shown with colour. A frozen or reverted offer shows a badge with its reason at the current stage.
type LoadState = 'loading' | 'ready' | 'error';

const STATE_LABELS: Record<TimelineStage['state'], string> = {
  done: 'Done',
  current: 'Current',
  upcoming: 'Upcoming',
};

const ACTION_LABELS: Record<string, string> = {
  // The only action the timeline lists (criterion 1).
  status_changed: 'Status changed',
};

function formatDateTime(value: string | null): string {
  if (value === null) {
    return '';
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export interface OfferTrackerProps {
  role: Role;
  offerId: number;
}

export function OfferTracker({ role, offerId }: OfferTrackerProps) {
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [timeline, setTimeline] = useState<OfferTimeline | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    fetchOfferTimeline(role, offerId)
      .then((data) => {
        if (!cancelled) {
          setTimeline(data);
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
  }, [role, offerId]);

  // Criterion 5: the badge text and the reason (and time) of the marker, as plain text.
  function renderMarker(label: 'Frozen' | 'Reverted', marker: TimelineMarker) {
    return (
      <p>
        <span className="badge">{label}</span>{' '}
        <span>{marker.reason ?? ''}</span>
        {marker.time && (
          <>
            {' '}
            <time dateTime={marker.time}>({formatDateTime(marker.time)})</time>
          </>
        )}
      </p>
    );
  }

  return (
    <section aria-labelledby="offer-tracker-heading">
      <h2 id="offer-tracker-heading">Lifecycle</h2>
      {loadState === 'loading' && <p role="status">Loading lifecycle…</p>}
      {loadState === 'error' && <p role="alert">The lifecycle could not be loaded. Refresh the page to try again.</p>}
      {loadState === 'ready' && timeline && (
        <>
          <ol>
            {timeline.stages.map((stage) => {
              const isCurrent = stage.state === 'current';
              return (
                // AB#1234, criterion 4: each stage carries a state class (colour) as well as its state text.
                <li
                  key={stage.name}
                  className={`tracker-stage tracker-${stage.state}`}
                  aria-current={isCurrent ? 'step' : undefined}
                >
                  <strong>{stage.name}</strong> <span>({STATE_LABELS[stage.state]})</span>
                  {isCurrent && timeline.frozen && renderMarker('Frozen', timeline.frozen)}
                  {isCurrent && timeline.reverted && renderMarker('Reverted', timeline.reverted)}
                </li>
              );
            })}
          </ol>
          <h3 id="offer-events-heading">Status history</h3>
          {timeline.events.length === 0 ? (
            <p>No status changes yet.</p>
          ) : (
            <ul aria-labelledby="offer-events-heading">
              {timeline.events.map((event, index) => (
                <li key={`${event.time}-${index}`}>
                  <time dateTime={event.time}>{formatDateTime(event.time)}</time>, {event.actor},{' '}
                  {ACTION_LABELS[event.action] ?? event.action}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
