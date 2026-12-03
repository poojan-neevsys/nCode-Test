import { useEffect, useState } from 'react';
import { fetchNotifications, type NotificationItem, type Role } from './api';

// Notifications story, criterion 8: sys_admin lists notifications with a status filter. Failed ones show the word
// "Failed" and their last error. The body is never shown.
const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'queued', label: 'Queued' },
  { value: 'sent', label: 'Sent' },
  { value: 'failed', label: 'Failed' },
];

const STATUS_LABELS: Record<string, string> = {
  queued: 'Queued',
  sent: 'Sent',
  failed: 'Failed',
};

type LoadState = 'loading' | 'ready' | 'error';

export interface NotificationsPageProps {
  role: Role;
}

export function NotificationsPage({ role }: NotificationsPageProps) {
  const [status, setStatus] = useState('');
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loadState, setLoadState] = useState<LoadState>('loading');

  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    fetchNotifications(role, status)
      .then((data) => {
        if (!cancelled) {
          setItems(data);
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
  }, [role, status]);

  return (
    <section>
      <h1>Notifications</h1>
      <div>
        <label htmlFor="notification-status">Status</label>{' '}
        <select id="notification-status" value={status} onChange={(event) => setStatus(event.target.value)}>
          {STATUS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
      {loadState === 'loading' && <p role="status">Loading notifications…</p>}
      {loadState === 'error' && <p role="alert">Notifications could not be loaded. Change the filter to try again.</p>}
      {loadState === 'ready' && items.length === 0 && <p role="status">No notifications match this status.</p>}
      {loadState === 'ready' && items.length > 0 && (
        <table>
          <caption>Notifications, newest first (at most 100)</caption>
          <thead>
            <tr>
              <th scope="col">Id</th>
              <th scope="col">Recipient</th>
              <th scope="col">Event</th>
              <th scope="col">Subject</th>
              <th scope="col">Status</th>
              <th scope="col">Attempts</th>
              <th scope="col">Last error</th>
              <th scope="col">Created</th>
              <th scope="col">Sent</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td>{item.id}</td>
                <td>
                  {item.recipientType === 'staff_role' ? `Staff role: ${item.recipientValue}` : item.recipientValue}
                </td>
                <td>{item.event}</td>
                <td>{item.subject}</td>
                <td>{STATUS_LABELS[item.status] ?? item.status}</td>
                <td>{item.attempts}</td>
                <td>{item.lastError ?? ''}</td>
                <td>{item.createdAt}</td>
                <td>{item.sentAt ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
