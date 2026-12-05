import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { IconBook, IconPlus, IconX, IconExternalLink, IconMapPin, IconShieldCheck, IconEye, IconCheck, IconMessageExclamation } from '@tabler/icons-react';
import AdminLayout from '../components/AdminLayout';
import AdminTopBar from '../components/AdminTopBar';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';
import { showToast } from '../utils/toast';
import { playHover, playClick } from '../utils/sound';
import { RESOURCE_CATEGORIES } from '../data/resourceCategories';
import { TYPE_META } from '../utils/resourceApi';
import RichText from '../components/resources/RichText';
import { categoryByName } from '../data/resourceCategories';

const TODAY = () => new Date().toISOString().slice(0, 10);
const ACTIVITY_OPTIONS = [['', 'None'], ['breathing-478', 'Guided 4-7-8 breathing'], ['grounding-54321', 'Guided 5-4-3-2-1 grounding']];
const DIR_TYPES = [['crisis_hotline', 'Crisis hotline'], ['hospital', 'Hospital'], ['clinic', 'Clinic / facility'], ['online', 'Online counseling'], ['government_service', 'Government service'], ['organization', 'Organization']];
const DIR_CLASSES = [['government', 'Government'], ['private', 'Private'], ['non_profit', 'Non-profit'], ['foundation', 'Foundation']];
const DIR_MODES = [['face_to_face', 'Face-to-face'], ['online', 'Online'], ['hybrid', 'Online & face-to-face'], ['phone', 'By phone']];

const EMPTY_RESOURCE = {
  title: '', description: '', category: RESOURCE_CATEGORIES[0].name, resource_type: 'article', body: '', external_url: '', embed_url: '', activity_key: '',
  source_name: '', source_url: '', author: '', published_on: '', reading_minutes: '', tags: '', sort_order: 100, file: null,
};
const EMPTY_PROVIDER = {
  name: '', categories: [], classification: 'private', mode: 'face_to_face', is_free: false, payment: '', services: '', region: '', province: '', city: '', address: '',
  phones: '', email: '', website: '', facebook: '', hours: '', notes: '', source_name: '', source_url: '', last_verified: TODAY(),
};

async function api(path, { method = 'GET', body, form } = {}) {
  try {
    const res = await fetch(`${API_URL}${path}`, {
      method,
      headers: { ...authHeader(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: form || (body ? JSON.stringify(body) : undefined),
    });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { data } : { error: data.error || 'Something went wrong.' };
  } catch {
    return { error: 'Could not reach the server.' };
  }
}

const inputCls = 'w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-primary/40';
function Field({ label, hint, children, wide }) {
  return (
    <label className={`block ${wide ? 'sm:col-span-2' : ''}`}>
      <span className="text-xs font-medium text-brand-ink/60 block mb-1">{label}</span>
      {children}
      {hint && <span className="text-[11px] text-brand-ink/40 block mt-1">{hint}</span>}
    </label>
  );
}

function Modal({ title, onClose, children }) {
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-start sm:items-center justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-brand-surface rounded-2xl shadow-xl w-full max-w-2xl my-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 pt-5 pb-3 border-b border-brand-ink/[0.06]">
          <p className="font-display text-lg font-semibold">{title}</p>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 rounded-full text-brand-ink/40 hover:text-brand-ink/70 hover:bg-brand-ink/5"><IconX size={18} /></button>
        </div>
        <div className="px-6 py-5 max-h-[75vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

// ---------------- Resources tab ----------------
function ResourceForm({ initial, onClose, onSaved }) {
  const editing = !!initial?.resource_id;
  const [f, setF] = useState(() => (editing ? {
    ...EMPTY_RESOURCE, ...Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, v ?? ''])),
    tags: (initial.tags || []).join(', '), file: null,
  } : EMPTY_RESOURCE));
  const [error, setError] = useState('');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e?.target ? (e.target.type === 'file' ? e.target.files[0] : e.target.value) : e }));

  const fields = ['title', 'description', 'category', 'resource_type', 'body', 'external_url', 'embed_url', 'activity_key', 'source_name', 'source_url', 'author', 'published_on', 'reading_minutes', 'tags', 'sort_order'];

  const save = async () => {
    setError('');
    if (editing) {
      const body = Object.fromEntries(fields.map((k) => [k, f[k]]));
      const r = await api(`/admin/resources/${initial.resource_id}`, { method: 'PATCH', body });
      if (r.error) return { error: r.error };
      if (f.file) {
        const form = new FormData(); form.append('file', f.file);
        const up = await api(`/admin/resources/${initial.resource_id}/file`, { method: 'POST', form });
        if (up.error) return { error: `Details saved, but the file upload failed: ${up.error}` };
      }
    } else {
      const form = new FormData();
      fields.forEach((k) => form.append(k, f[k] ?? ''));
      if (f.file) form.append('file', f.file);
      const r = await api('/admin/resources', { method: 'POST', form });
      if (r.error) return { error: r.error };
    }
    onSaved(editing ? 'Resource updated.' : 'Resource added as a draft.');
    return undefined;
  };

  const submit = (e) => {
    e.preventDefault();
    confirmAction({
      title: editing ? 'Save Resource Changes' : 'Add Wellness Resource',
      message: editing ? (initial.is_published ? 'Residents will see the updated resource right away.' : 'The resource stays a draft until you publish it.') : 'It will be saved as a draft. Publish it from the list when it is ready for residents.',
      question: editing ? 'Are you sure you want to save these changes?' : 'Are you sure you want to add this resource?',
      cancelLabel: 'Go Back', confirmLabel: editing ? 'Yes, Save Changes' : 'Yes, Add Resource', tone: 'neutral',
      onConfirm: async () => { const r = await save(); if (r?.error) setError(r.error); return r; },
    });
  };

  return (
    <Modal title={editing ? 'Edit Resource' : 'Add Resource'} onClose={onClose}>
      {error && <p className="text-sm text-red-600 mb-3">{error}</p>}
      <form onSubmit={submit} className="grid sm:grid-cols-2 gap-3">
        <Field label="Title" wide><input required value={f.title} onChange={set('title')} className={inputCls} /></Field>
        <Field label="Category">
          <select value={f.category} onChange={set('category')} className={inputCls}>
            {RESOURCE_CATEGORIES.map((c) => <option key={c.slug} value={c.name}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="Type">
          <select value={f.resource_type} onChange={set('resource_type')} className={inputCls}>
            {Object.entries(TYPE_META).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
          </select>
        </Field>
        <Field label="Short description" wide><textarea value={f.description} onChange={set('description')} rows={2} className={`${inputCls} resize-none`} /></Field>
        <Field label="Article text" wide hint="Formatting: ## Heading, - bullet, 1. step, > note, **bold**, [link text](https://... or /in-app-path). Write original summaries; don't paste whole articles from other sites.">
          <textarea value={f.body} onChange={set('body')} rows={8} className={`${inputCls} font-mono text-[13px]`} />
        </Field>
        <Field label="Link to original (optional)" hint="https://... or an in-app path like /group-counseling"><input value={f.external_url} onChange={set('external_url')} className={inputCls} /></Field>
        <Field label="YouTube video (optional)" hint="Shown with YouTube's privacy-enhanced player"><input value={f.embed_url} onChange={set('embed_url')} className={inputCls} /></Field>
        <Field label="Guided activity (optional)">
          <select value={f.activity_key} onChange={set('activity_key')} className={inputCls}>
            {ACTIVITY_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label={editing ? (initial.has_download ? 'Replace file (optional)' : 'Add a downloadable file (optional)') : 'Downloadable file (optional)'}>
          <input type="file" onChange={set('file')} className="w-full text-sm" />
        </Field>
        <Field label="Source / organization" hint="Shown to residents, e.g. World Health Organization"><input value={f.source_name} onChange={set('source_name')} className={inputCls} /></Field>
        <Field label="Source link"><input value={f.source_url} onChange={set('source_url')} placeholder="https://" className={inputCls} /></Field>
        <Field label="Author"><input value={f.author} onChange={set('author')} className={inputCls} /></Field>
        <Field label="Publication date"><input type="date" value={f.published_on || ''} onChange={set('published_on')} className={inputCls} /></Field>
        <Field label="Reading time (minutes)" hint="Leave blank to estimate from the text"><input type="number" min="1" max="239" value={f.reading_minutes} onChange={set('reading_minutes')} className={inputCls} /></Field>
        <Field label="Display order" hint="Lower numbers appear first"><input type="number" value={f.sort_order} onChange={set('sort_order')} className={inputCls} /></Field>
        <Field label="Topics / keywords" wide hint="Comma-separated, e.g. sleep, stress, students"><input value={f.tags} onChange={set('tags')} className={inputCls} /></Field>
        <div className="sm:col-span-2 flex gap-2 pt-2">
          <button type="button" onClick={onClose} className="interactive flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20">Cancel</button>
          <button type="submit" className="interactive flex-1 text-sm font-medium py-2.5 rounded-full bg-brand-primary text-white">{editing ? 'Save changes' : 'Add resource'}</button>
        </div>
      </form>
    </Modal>
  );
}

function ResourcesTab({ search, adding, setAdding }) {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [category, setCategory] = useState('');
  const [form, setForm] = useState(null);
  const [params] = useSearchParams();
  const [view, setView] = useState(params.get('review') ? 'review' : 'all');
  const [preview, setPreview] = useState(null);
  const [changes, setChanges] = useState(null);
  const [note, setNote] = useState('');

  const load = () => api('/admin/resources').then(({ data, error: e }) => (e ? setError(e) : setRows(data)));
  useEffect(() => { load(); }, []);

  const togglePublish = (r) => confirmAction({
    title: r.is_published ? 'Unpublish Resource' : 'Publish Resource',
    message: r.is_published ? 'Residents will no longer see it. Saved copies disappear from their lists until it is published again.' : 'Residents will be able to find and read it right away.',
    question: `Are you sure you want to ${r.is_published ? 'unpublish' : 'publish'} "${r.title}"?`,
    cancelLabel: 'Cancel', confirmLabel: r.is_published ? 'Yes, Unpublish' : 'Yes, Publish', tone: 'neutral',
    onConfirm: async () => {
      const res = await api(`/admin/resources/${r.resource_id}`, { method: 'PATCH', body: { is_published: !r.is_published } });
      if (res.error) return { error: res.error };
      showToast(r.is_published ? 'Resource unpublished.' : 'Resource published.');
      load();
      return undefined;
    },
  });

  // Psychologist submissions: approve (publishes + notifies the author) or send back with a note.
  const approve = (r) => confirmAction({
    title: 'Approve & Publish Article',
    message: 'Residents will be able to read it right away. The author is notified.',
    details: [{ label: 'Article', value: r.title }, { label: 'Author', value: r.author || r.submitted_by_name || 'Psychologist' }],
    question: 'Have you reviewed this article for accuracy, safety and respectful language?',
    cancelLabel: 'Not Yet', confirmLabel: 'Yes, Approve & Publish', tone: 'neutral',
    onConfirm: async () => {
      const res = await api(`/admin/resources/${r.resource_id}/approve`, { method: 'POST' });
      if (res.error) return { error: res.error };
      showToast('Article approved and published.'); setPreview(null); load();
      return undefined;
    },
  });
  const sendBack = () => confirmAction({
    title: 'Request Changes',
    message: 'The article goes back to the author with your note. It stays hidden from residents.',
    question: `Send "${changes.title}" back to the author?`,
    cancelLabel: 'Go Back', confirmLabel: 'Yes, Send Back', tone: 'neutral',
    onConfirm: async () => {
      const res = await api(`/admin/resources/${changes.resource_id}/request-changes`, { method: 'POST', body: { note } });
      if (res.error) return { error: res.error };
      showToast('Sent back to the author.'); setChanges(null); setNote(''); setPreview(null); load();
      return undefined;
    },
  });
  const isSubmission = (r) => !!r.submitted_by;
  const pendingCount = rows.filter((r) => isSubmission(r) && r.review_status === 'pending').length;

  const remove = (r) => confirmAction({
    title: 'Delete Resource',
    message: `This permanently deletes "${r.title}"${r.has_download ? ' and its file' : ''}, and removes it from residents' saved lists. To hide it instead, unpublish it.`,
    question: 'Are you sure you want to permanently delete this resource? This action cannot be undone.',
    cancelLabel: 'Cancel', confirmLabel: 'Yes, Delete', tone: 'destructive',
    onConfirm: async () => {
      const res = await api(`/admin/resources/${r.resource_id}`, { method: 'DELETE' });
      if (res.error) return { error: res.error };
      showToast('Resource deleted.');
      load();
      return undefined;
    },
  });

  const needle = search.toLowerCase();
  const visible = rows.filter((r) => (view !== 'review' || (isSubmission(r) && r.review_status === 'pending')) && (!category || r.category === category) && (!needle || `${r.title} ${r.description || ''} ${r.source_name || ''} ${r.submitted_by_name || ''}`.toLowerCase().includes(needle)));

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 mt-5">
        {[['all', 'All resources'], ['review', `Awaiting review (${pendingCount})`]].map(([k, l]) => (
          <button key={k} type="button" onClick={() => setView(k)} aria-pressed={view === k}
            className={`text-sm font-medium px-3.5 py-1.5 rounded-full transition-colors ${view === k ? 'bg-brand-primary text-white' : 'border border-brand-ink/15 hover:bg-brand-primary/5'} ${k === 'review' && pendingCount && view !== k ? 'border-amber-300 text-amber-800 bg-amber-50' : ''}`}>{l}</button>
        ))}
        <select value={category} onChange={(e) => setCategory(e.target.value)} className="border border-brand-ink/15 rounded-full px-3 py-1.5 text-sm bg-white">
          <option value="">All categories ({rows.length})</option>
          {RESOURCE_CATEGORIES.map((c) => <option key={c.slug} value={c.name}>{c.name} ({rows.filter((r) => r.category === c.name).length})</option>)}
        </select>
        <span className="text-xs text-brand-ink/45">{rows.filter((r) => r.is_published).length} published · {rows.filter((r) => !r.is_published).length} drafts</span>
      </div>
      {error && <p className="text-sm text-red-600 mt-4">{error}</p>}
      {visible.length === 0 ? <p className="text-sm text-brand-ink/50 mt-6">{view === 'review' ? 'No articles are waiting for review.' : 'No resources found.'}</p> : (
        <div className="space-y-3 mt-4">
          {visible.map((r) => (
            <div key={r.resource_id} className="bg-brand-surface rounded-2xl shadow-sm p-5 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  {r.category && <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-brand-primary/10 text-brand-primary uppercase tracking-wide">{r.category}</span>}
                  <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-brand-ink/5 text-brand-ink/60">{TYPE_META[r.resource_type]?.label || 'Article'}</span>
                  {isSubmission(r) && r.review_status === 'pending' ? <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">Awaiting review</span>
                    : isSubmission(r) && r.review_status === 'changes_requested' ? <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-rose-50 text-rose-700">Returned to author</span>
                      : <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full ${r.is_published ? 'bg-green-100 text-green-700' : 'bg-amber-50 text-amber-700'}`}>{r.is_published ? 'Published' : 'Draft'}</span>}
                </div>
                <p className="font-medium mt-1">{r.title}</p>
                {r.description && <p className="text-sm text-brand-ink/60 mt-1 line-clamp-2">{r.description}</p>}
                {isSubmission(r) && <p className="text-xs text-brand-ink/55 mt-1">Written by {r.submitted_by_name || r.author || 'a psychologist'}{r.submitted_at ? ` · submitted ${new Date(r.submitted_at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}` : ''}</p>}
                {isSubmission(r) && r.review_status === 'changes_requested' && r.review_note && <p className="text-xs text-rose-700 mt-1">Your note: {r.review_note}</p>}
                <div className="flex flex-wrap gap-x-3 gap-y-1 mt-2 text-xs">
                  {r.source_name && <span className="text-brand-ink/50">Source: {r.source_name}</span>}
                  {r.is_published && r.slug && <a href={`/resources/r/${r.slug}`} target="_blank" rel="noreferrer" className="text-brand-primary flex items-center gap-1 hover:underline"><IconExternalLink size={12} /> View as resident</a>}
                  {r.has_download && <a href={r.file_url} target="_blank" rel="noreferrer" className="text-brand-primary flex items-center gap-1 hover:underline"><IconExternalLink size={12} /> File</a>}
                  {r.source_url && <a href={r.source_url} target="_blank" rel="noreferrer" className="text-brand-primary flex items-center gap-1 hover:underline"><IconExternalLink size={12} /> Check source link</a>}
                </div>
              </div>
              <div className="flex flex-col gap-1.5 shrink-0">
                {isSubmission(r) && r.review_status === 'pending' ? (
                  <>
                    <button onClick={() => { playClick(); setPreview(r); }} onMouseEnter={playHover} className="interactive inline-flex items-center justify-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/20"><IconEye size={13} /> Preview</button>
                    <button onClick={() => { playClick(); approve(r); }} onMouseEnter={playHover} className="interactive inline-flex items-center justify-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full text-white" style={{ backgroundColor: '#2b4d3f' }}><IconCheck size={13} /> Approve & Publish</button>
                    <button onClick={() => { playClick(); setChanges(r); setNote(''); }} onMouseEnter={playHover} className="interactive inline-flex items-center justify-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-amber-300 text-amber-800"><IconMessageExclamation size={13} /> Request changes</button>
                  </>
                ) : isSubmission(r) && r.review_status === 'changes_requested' ? null : (
                  <button onClick={() => { playClick(); togglePublish(r); }} onMouseEnter={playHover} className="interactive text-xs font-medium px-3 py-1.5 rounded-full text-white" style={{ backgroundColor: r.is_published ? '#6b7280' : '#2b4d3f' }}>
                    {r.is_published ? 'Unpublish' : 'Publish'}
                  </button>
                )}
                <button onClick={() => { playClick(); setForm(r); }} onMouseEnter={playHover} className="interactive text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/20">Edit</button>
                <button onClick={() => { playClick(); remove(r); }} onMouseEnter={playHover} className="interactive text-xs font-medium px-3 py-1.5 rounded-full border border-red-300 text-red-600">Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {(form || adding) && <ResourceForm initial={form?.resource_id ? form : null} onClose={() => { setForm(null); setAdding(false); }} onSaved={(msg) => { setForm(null); setAdding(false); showToast(msg); load(); }} />}
      {preview && (
        <Modal title="Review article" onClose={() => setPreview(null)}>
          <p className="text-xs text-brand-ink/50">{preview.category} · {TYPE_META[preview.resource_type]?.label} · by {preview.author || preview.submitted_by_name}</p>
          <h2 className="font-display text-2xl font-semibold mt-1">{preview.title}</h2>
          {preview.description && <p className="text-brand-ink/65 mt-1.5">{preview.description}</p>}
          {preview.embed_url && <p className="text-xs mt-2"><a href={preview.embed_url} target="_blank" rel="noreferrer" className="text-brand-primary hover:underline">Video: {preview.embed_url}</a></p>}
          <div className="mt-5"><RichText text={preview.body} accent={categoryByName(preview.category)?.accent} /></div>
          {(preview.source_name || preview.source_url) && <p className="text-xs text-brand-ink/55 mt-5">Source: {preview.source_name} {preview.source_url && <a href={preview.source_url} target="_blank" rel="noreferrer" className="text-brand-primary hover:underline">{preview.source_url}</a>}</p>}
          <div className="flex gap-2 mt-6 sticky bottom-0 bg-brand-surface pt-3">
            <button type="button" onClick={() => { setChanges(preview); setNote(''); }} className="interactive flex-1 text-sm font-medium py-2.5 rounded-full border border-amber-300 text-amber-800">Request changes</button>
            <button type="button" onClick={() => approve(preview)} className="interactive flex-1 text-sm font-medium py-2.5 rounded-full bg-brand-primary text-white">Approve & Publish</button>
          </div>
        </Modal>
      )}
      {changes && (
        <Modal title="Request changes" onClose={() => setChanges(null)}>
          <p className="text-sm text-brand-ink/65">Tell <b>{changes.submitted_by_name || 'the author'}</b> what to change in "{changes.title}". They'll see this note and can resubmit.</p>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={5} maxLength={2000} autoFocus className={`${inputCls} mt-3`} placeholder="e.g. Please add a source for the statistic in the second section, and soften the wording about medication." />
          <div className="flex gap-2 mt-4">
            <button type="button" onClick={() => setChanges(null)} className="interactive flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20">Cancel</button>
            <button type="button" disabled={note.trim().length < 5} onClick={sendBack} className="interactive flex-1 text-sm font-medium py-2.5 rounded-full bg-brand-primary text-white disabled:opacity-50">Send back to author</button>
          </div>
        </Modal>
      )}
    </>
  );
}

// ---------------- Support directory tab ----------------
function ProviderForm({ initial, onClose, onSaved }) {
  const editing = !!initial?.provider_id;
  const [f, setF] = useState(() => (editing ? {
    ...EMPTY_PROVIDER, ...Object.fromEntries(Object.entries(initial).map(([k, v]) => [k, v ?? ''])),
    payment: (initial.payment || []).join(', '), services: (initial.services || []).join(', '), phones: (initial.phones || []).join(', '), categories: initial.categories || [],
  } : EMPTY_PROVIDER));
  const [error, setError] = useState('');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const toggleType = (t) => setF((x) => ({ ...x, categories: x.categories.includes(t) ? x.categories.filter((c) => c !== t) : [...x.categories, t] }));

  const submit = (e) => {
    e.preventDefault();
    confirmAction({
      title: editing ? 'Save Listing' : 'Add Verified Listing',
      message: 'Only add services you have verified from an official or trusted source. Residents will see the source and the verification date.',
      question: editing ? 'Are you sure you want to save these changes?' : 'Are you sure you want to add this listing?',
      cancelLabel: 'Go Back', confirmLabel: editing ? 'Yes, Save' : 'Yes, Add Listing', tone: 'neutral',
      onConfirm: async () => {
        const body = { ...f };
        delete body.provider_id; delete body.created_at; delete body.updated_at;
        const r = editing ? await api(`/admin/support-directory/${initial.provider_id}`, { method: 'PATCH', body }) : await api('/admin/support-directory', { method: 'POST', body });
        if (r.error) { setError(r.error); return { error: r.error }; }
        onSaved(editing ? 'Listing updated.' : 'Listing added.');
        return undefined;
      },
    });
  };

  return (
    <Modal title={editing ? 'Edit Listing' : 'Add Listing'} onClose={onClose}>
      {error && <p className="text-sm text-red-600 mb-3">{error}</p>}
      <form onSubmit={submit} className="grid sm:grid-cols-2 gap-3">
        <Field label="Name" wide><input required value={f.name} onChange={set('name')} className={inputCls} /></Field>
        <div className="sm:col-span-2">
          <span className="text-xs font-medium text-brand-ink/60 block mb-1">Type of service</span>
          <div className="flex flex-wrap gap-2">
            {DIR_TYPES.map(([v, l]) => (
              <label key={v} className={`text-xs px-3 py-1.5 rounded-full border cursor-pointer ${f.categories.includes(v) ? 'bg-brand-primary text-white border-brand-primary' : 'border-brand-ink/15 hover:bg-brand-primary/5'}`}>
                <input type="checkbox" className="sr-only" checked={f.categories.includes(v)} onChange={() => toggleType(v)} /> {l}
              </label>
            ))}
          </div>
        </div>
        <Field label="Government or private"><select value={f.classification} onChange={set('classification')} className={inputCls}>{DIR_CLASSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <Field label="Delivery"><select value={f.mode} onChange={set('mode')} className={inputCls}>{DIR_MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={!!f.is_free} onChange={set('is_free')} /> Free of charge (as stated by the source)</label>
        <Field label="Payment, as stated by the source" hint="Comma-separated, e.g. Out of pocket, PhilHealth Accredited, HMO"><input value={f.payment} onChange={set('payment')} className={inputCls} /></Field>
        <Field label="Services" hint="Comma-separated"><input value={f.services} onChange={set('services')} className={inputCls} /></Field>
        <Field label="Region" hint="e.g. Region VII – Central Visayas, or Nationwide"><input value={f.region} onChange={set('region')} className={inputCls} /></Field>
        <Field label="Province"><input value={f.province} onChange={set('province')} className={inputCls} /></Field>
        <Field label="City / municipality"><input value={f.city} onChange={set('city')} className={inputCls} /></Field>
        <Field label="Hours"><input value={f.hours} onChange={set('hours')} placeholder="e.g. 24/7" className={inputCls} /></Field>
        <Field label="Address" wide><input value={f.address} onChange={set('address')} className={inputCls} /></Field>
        <Field label="Phone numbers" hint="Comma-separated. Only numbers confirmed by the source."><input value={f.phones} onChange={set('phones')} className={inputCls} /></Field>
        <Field label="Email"><input value={f.email} onChange={set('email')} className={inputCls} /></Field>
        <Field label="Website"><input value={f.website} onChange={set('website')} placeholder="https://" className={inputCls} /></Field>
        <Field label="Facebook page"><input value={f.facebook} onChange={set('facebook')} placeholder="https://" className={inputCls} /></Field>
        <Field label="Notes for residents" wide><textarea value={f.notes} onChange={set('notes')} rows={2} className={`${inputCls} resize-none`} /></Field>
        <Field label="Verified from (source name)"><input required value={f.source_name} onChange={set('source_name')} className={inputCls} /></Field>
        <Field label="Source link"><input required value={f.source_url} onChange={set('source_url')} placeholder="https://" className={inputCls} /></Field>
        <Field label="Date verified"><input required type="date" value={f.last_verified || ''} onChange={set('last_verified')} className={inputCls} /></Field>
        <div className="sm:col-span-2 flex gap-2 pt-2">
          <button type="button" onClick={onClose} className="interactive flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20">Cancel</button>
          <button type="submit" className="interactive flex-1 text-sm font-medium py-2.5 rounded-full bg-brand-primary text-white">{editing ? 'Save changes' : 'Add listing'}</button>
        </div>
      </form>
    </Modal>
  );
}

function DirectoryTab({ search, adding, setAdding }) {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null);
  const [now] = useState(() => Date.now());
  const load = () => api('/admin/support-directory').then(({ data, error: e }) => (e ? setError(e) : (setError(''), setRows(data))));
  useEffect(() => { load(); }, []);

  const togglePublish = (p) => confirmAction({
    title: p.is_published ? 'Hide Listing' : 'Show Listing',
    message: p.is_published ? 'Residents will no longer see this service.' : 'Residents will see this service in Find Mental Health Support.',
    question: `Are you sure you want to ${p.is_published ? 'hide' : 'show'} "${p.name}"?`,
    cancelLabel: 'Cancel', confirmLabel: p.is_published ? 'Yes, Hide' : 'Yes, Show', tone: 'neutral',
    onConfirm: async () => {
      const r = await api(`/admin/support-directory/${p.provider_id}`, { method: 'PATCH', body: { is_published: !p.is_published } });
      if (r.error) return { error: r.error };
      load(); return undefined;
    },
  });
  const remove = (p) => confirmAction({
    title: 'Delete Listing', message: `This permanently removes "${p.name}" from the directory. To hide it instead, use Hide.`,
    question: 'Are you sure you want to delete this listing? This action cannot be undone.',
    cancelLabel: 'Cancel', confirmLabel: 'Yes, Delete', tone: 'destructive',
    onConfirm: async () => {
      const r = await api(`/admin/support-directory/${p.provider_id}`, { method: 'DELETE' });
      if (r.error) return { error: r.error };
      showToast('Listing deleted.'); load(); return undefined;
    },
  });

  const needle = search.toLowerCase();
  const visible = rows.filter((p) => !needle || `${p.name} ${p.city || ''} ${p.province || ''} ${p.region || ''}`.toLowerCase().includes(needle));
  const stale = (d) => d && (now - new Date(d).getTime()) / 864e5 > 180;

  return (
    <>
      <p className="text-xs text-brand-ink/50 mt-5 flex items-center gap-1.5"><IconShieldCheck size={14} className="text-emerald-600" /> Only verified services. Every listing keeps its source and verification date. Re-check listings older than 6 months.</p>
      {error && <p className="text-sm text-red-600 mt-4">{error}</p>}
      {!error && visible.length === 0 && <p className="text-sm text-brand-ink/50 mt-6">No listings found.</p>}
      <div className="space-y-3 mt-4">
        {visible.map((p) => (
          <div key={p.provider_id} className="bg-brand-surface rounded-2xl shadow-sm p-5 flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap text-[10px] font-medium">
                {(p.categories || []).map((c) => <span key={c} className="px-2 py-0.5 rounded-full bg-[#E6F0FA] text-[#2F6FA8] uppercase tracking-wide">{DIR_TYPES.find(([v]) => v === c)?.[1] || c}</span>)}
                <span className={`px-2 py-0.5 rounded-full ${p.is_published ? 'bg-green-100 text-green-700' : 'bg-brand-ink/5 text-brand-ink/50'}`}>{p.is_published ? 'Visible' : 'Hidden'}</span>
                {stale(p.last_verified) && <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">Re-verify</span>}
              </div>
              <p className="font-medium mt-1">{p.name}</p>
              <p className="text-sm text-brand-ink/60 mt-0.5 flex items-center gap-1"><IconMapPin size={14} /> {[p.city, p.province, p.region].filter(Boolean).join(', ')}</p>
              <p className="text-xs text-brand-ink/45 mt-1.5">Verified {p.last_verified} · {p.source_name} · <a href={p.source_url} target="_blank" rel="noreferrer" className="text-brand-primary hover:underline">source</a></p>
            </div>
            <div className="flex flex-col gap-1.5 shrink-0">
              <button onClick={() => { playClick(); togglePublish(p); }} onMouseEnter={playHover} className="interactive text-xs font-medium px-3 py-1.5 rounded-full text-white" style={{ backgroundColor: p.is_published ? '#6b7280' : '#2b4d3f' }}>{p.is_published ? 'Hide' : 'Show'}</button>
              <button onClick={() => { playClick(); setForm(p); }} onMouseEnter={playHover} className="interactive text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/20">Edit</button>
              <button onClick={() => { playClick(); remove(p); }} onMouseEnter={playHover} className="interactive text-xs font-medium px-3 py-1.5 rounded-full border border-red-300 text-red-600">Delete</button>
            </div>
          </div>
        ))}
      </div>
      {(form || adding) && <ProviderForm initial={form?.provider_id ? form : null} onClose={() => { setForm(null); setAdding(false); }} onSaved={(msg) => { setForm(null); setAdding(false); showToast(msg); load(); }} />}
    </>
  );
}

function AdminResources() {
  const [tab, setTab] = useState('resources');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);

  return (
    <AdminLayout>
      <div className="flex items-start justify-between gap-4 mb-1 flex-wrap">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
            <IconBook size={22} className="text-brand-primary" /> Resources
          </h1>
          <p className="text-brand-ink/60 text-sm">Wellness Resources and the support directory residents see.</p>
        </div>
        <div className="flex items-center gap-3">
          <AdminTopBar search={search} onSearchChange={setSearch} searchPlaceholder={tab === 'resources' ? 'Search resources...' : 'Search listings...'} />
          <button
            onClick={() => { playClick(); setAdding(true); }}
            onMouseEnter={playHover}
            className="interactive flex items-center gap-1.5 text-sm font-medium px-4 py-2.5 rounded-full text-white whitespace-nowrap"
            style={{ backgroundColor: '#2b4d3f' }}
          >
            <IconPlus size={16} /> {tab === 'resources' ? 'Add Resource' : 'Add Listing'}
          </button>
        </div>
      </div>

      <div className="flex gap-1 mt-4 border-b border-brand-ink/10" role="tablist">
        {[['resources', 'Resources'], ['directory', 'Support Directory']].map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setAdding(false); }}
            className={`text-sm font-medium px-4 py-2 -mb-px border-b-2 transition-colors ${tab === k ? 'border-brand-primary text-brand-primary' : 'border-transparent text-brand-ink/55 hover:text-brand-ink'}`}>{l}</button>
        ))}
      </div>

      {tab === 'resources' ? <ResourcesTab search={search} adding={adding} setAdding={setAdding} /> : <DirectoryTab search={search} adding={adding} setAdding={setAdding} />}
    </AdminLayout>
  );
}

export default AdminResources;
