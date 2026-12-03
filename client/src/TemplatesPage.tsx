import { useEffect, useRef, useState, type FormEvent } from 'react';
import { apiFetch, readJson, sendJson, type OfferErrorBody, type Role, type Template } from './api';

// AB#1234 (story: Maintain offer letter templates and preview the letter), criteria 1 to 4 and 8: /templates for sys_admin.
// Lists every template with its status, creates and edits them, and deactivates or reactivates them. Nothing is deleted.
const PLACEHOLDER_NAMES = 'firstName, lastName, jobTitle, department, requisitionNumber, joiningDate, managerName, annualAmount, currency';
const NAME_ID = 'template-name';
const BODY_ID = 'template-body';

type LoadState = 'loading' | 'ready' | 'error';
type TemplateErrors = Partial<Record<'name' | 'body', string>>;
type TemplateBody = Partial<Template> & OfferErrorBody;

export interface TemplatesPageProps {
  role: Role;
}

export function TemplatesPage({ role }: TemplatesPageProps) {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [reloadKey, setReloadKey] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  // Null while creating a new template; otherwise the id of the template being edited.
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [body, setBody] = useState('');
  const [errors, setErrors] = useState<TemplateErrors>({});
  const [formError, setFormError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [listError, setListError] = useState('');
  const [saving, setSaving] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadState('loading');
    apiFetch('/api/templates', role)
      .then(async (res) => {
        const data = res.ok ? await readJson<{ items: Template[] }>(res) : null;
        if (cancelled) {
          return;
        }
        if (data) {
          setTemplates(data.items);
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
  }, [role, reloadKey]);

  // Focus moves to the name field when the form opens.
  useEffect(() => {
    if (formOpen) {
      nameRef.current?.focus();
    }
  }, [formOpen, editingId]);

  function openCreate() {
    setEditingId(null);
    setName('');
    setBody('');
    setErrors({});
    setFormError('');
    setFormOpen(true);
  }

  function openEdit(template: Template) {
    setEditingId(template.id);
    setName(template.name);
    setBody(template.body);
    setErrors({});
    setFormError('');
    setFormOpen(true);
  }

  function closeForm() {
    setErrors({});
    setFormError('');
    setFormOpen(false);
    setEditingId(null);
  }

  // AB#1234, criterion 2: errors are shown next to their fields; focus moves to the first field with an error.
  function handleFailure(status: number, data: TemplateBody | null) {
    const serverErrors = data?.errors;
    if (status === 400 && serverErrors) {
      const fieldErrors: TemplateErrors = { name: serverErrors.name, body: serverErrors.body };
      setErrors(fieldErrors);
      setFormError('Check the highlighted fields. Your changes are still here.');
      if (fieldErrors.name) {
        nameRef.current?.focus();
      } else if (fieldErrors.body) {
        bodyRef.current?.focus();
      }
      return;
    }
    if (status === 403) {
      setFormError('You do not have permission to change templates.');
      return;
    }
    if (status === 404) {
      setFormError('This template could not be found.');
      return;
    }
    setFormError('The template could not be saved because of a server error. Your changes are still here; try again.');
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) {
      return;
    }
    const creating = editingId === null;
    setSaving(true);
    setErrors({});
    setFormError('');
    setStatusMessage(creating ? 'Creating template…' : 'Saving template…');
    try {
      const res = creating
        ? await sendJson('/api/templates', role, 'POST', { name, body })
        : await sendJson(`/api/templates/${editingId}`, role, 'PUT', { name, body });
      const data = await readJson<TemplateBody>(res);
      if (res.ok && data && typeof data.id === 'number') {
        setStatusMessage(creating ? 'Template created.' : 'Template saved.');
        closeForm();
        setReloadKey((key) => key + 1);
        return;
      }
      setStatusMessage('');
      handleFailure(res.status, data);
    } catch {
      setStatusMessage('');
      setFormError('The template could not be saved because the connection failed. Your changes are still here; try again.');
    } finally {
      setSaving(false);
    }
  }

  // AB#1234, criterion 3: deactivating sends {"active":false}; reactivating sends {"active":true}. Nothing is deleted.
  async function setActive(template: Template) {
    setListError('');
    setStatusMessage(template.active ? 'Deactivating template…' : 'Activating template…');
    try {
      const res = await sendJson(`/api/templates/${template.id}`, role, 'PUT', { active: !template.active });
      if (res.ok) {
        setStatusMessage(template.active ? 'Template deactivated.' : 'Template activated.');
        setReloadKey((key) => key + 1);
        return;
      }
      setStatusMessage('');
      setListError(
        res.status === 403
          ? 'You do not have permission to change templates.'
          : 'The template status could not be changed. Try again.',
      );
    } catch {
      setStatusMessage('');
      setListError('The template status could not be changed because the connection failed. Try again.');
    }
  }

  return (
    <section>
      <h1>Offer letter templates</h1>
      <p>
        Templates are plain text. Allowed placeholders, written inside double curly braces: {PLACEHOLDER_NAMES}.
      </p>
      <p>
        <button type="button" onClick={openCreate}>
          New template
        </button>
      </p>
      <p role="status">{statusMessage}</p>
      {listError && <p role="alert">{listError}</p>}

      {loadState === 'loading' && <p role="status">Loading templates…</p>}
      {loadState === 'error' && (
        <p role="alert">The templates could not be loaded. Refresh the page to try again.</p>
      )}
      {loadState === 'ready' && templates.length === 0 && <p>No templates yet.</p>}
      {loadState === 'ready' && templates.length > 0 && (
        <table>
          <caption>Templates</caption>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Status</th>
              <th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {templates.map((template) => (
              <tr key={template.id}>
                <td>{template.name}</td>
                <td>{template.active ? 'Active' : 'Inactive'}</td>
                <td>
                  <button type="button" aria-label={`Edit ${template.name}`} onClick={() => openEdit(template)}>
                    Edit
                  </button>{' '}
                  <button
                    type="button"
                    aria-label={`${template.active ? 'Deactivate' : 'Activate'} ${template.name}`}
                    onClick={() => setActive(template)}
                  >
                    {template.active ? 'Deactivate' : 'Activate'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {formOpen && (
        <form onSubmit={handleSubmit} noValidate aria-labelledby="template-form-heading">
          <h2 id="template-form-heading">{editingId === null ? 'New template' : 'Edit template'}</h2>
          {formError && <p role="alert">{formError}</p>}
          <div>
            <label htmlFor={NAME_ID}>Name (1 to 100 characters, must be unique)</label>
            <br />
            <input
              id={NAME_ID}
              ref={nameRef}
              type="text"
              value={name}
              disabled={saving}
              aria-required={true}
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? `${NAME_ID}-error` : undefined}
              onChange={(event) => setName(event.target.value)}
            />
            {errors.name && <p id={`${NAME_ID}-error`}>{errors.name}</p>}
          </div>
          <div>
            <label htmlFor={BODY_ID}>Body (1 to 20000 characters)</label>
            <br />
            <textarea
              id={BODY_ID}
              ref={bodyRef}
              rows={14}
              cols={80}
              value={body}
              disabled={saving}
              aria-required={true}
              aria-invalid={errors.body ? true : undefined}
              aria-describedby={errors.body ? `${BODY_ID}-error` : undefined}
              onChange={(event) => setBody(event.target.value)}
            />
            {errors.body && <p id={`${BODY_ID}-error`}>{errors.body}</p>}
          </div>
          <p>
            <button type="submit" disabled={saving}>
              {editingId === null ? 'Create template' : 'Save template'}
            </button>{' '}
            <button type="button" onClick={closeForm} disabled={saving}>
              Cancel
            </button>
          </p>
        </form>
      )}
    </section>
  );
}
