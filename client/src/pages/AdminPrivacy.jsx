import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  IconShieldLock, IconFileText, IconInbox, IconListDetails, IconPlus, IconPencil, IconTrash, IconSend, IconRefresh,
} from '@tabler/icons-react';
import AdminLayout from '../components/AdminLayout';
import PolicyContent from '../components/PolicyContent';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';
import { showToast } from '../utils/toast';

const fmt = (iso) => (iso ? new Date(iso).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const fmtDay = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-PH', { dateStyle: 'medium' }) : '—');

async function send(path, method, body) {
  try {
    const res = await fetch(`${API_URL}${path}`, {
      method, headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { error: data.error || 'Something went wrong.' };
    return { data };
  } catch {
    return { error: 'Could not reach the server.' };
  }
}

function useList(path) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    fetch(`${API_URL}${path}`, { headers: authHeader() })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => { if (ok) { setRows(d); setError(''); } else { setRows([]); setError(d.error || 'Could not load.'); } })
      .catch(() => { setRows([]); setError('Could not reach the server.'); });
  }, [path]);
  useEffect(() => { load(); }, [load]);
  return { rows, error, load };
}

// ---------------------------------------------------------------------------
// Policy versions
// ---------------------------------------------------------------------------
const EMPTY_DRAFT = { version: '', title: 'OpenUp Privacy Policy', summary_of_changes: '', effective_date: '', requires_reconsent: true, content: '', audience: 'general' };
// Who agrees to a version: residents & psychologists, or Barangay Administrators.
const AUDIENCE_LABEL = { general: 'Residents & Psychologists', lgu: 'Barangay Administrators' };
const AUDIENCE_TITLE = { general: 'OpenUp Privacy Policy', lgu: 'Barangay Administrator Privacy & Confidentiality Agreement' };
const STATUS_PILL = { draft: 'bg-amber-50 text-amber-800', published: 'bg-emerald-50 text-emerald-800', archived: 'bg-brand-ink/5 text-brand-ink/60' };

function VersionEditor({ initial, onClose, onSaved }) {
  const [form, setForm] = useState(initial);
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const body = { ...form, effective_date: form.effective_date || null };
    const r = initial.version_id
      ? await send(`/admin/privacy/versions/${initial.version_id}`, 'PATCH', body)
      : await send('/admin/privacy/versions', 'POST', body);
    setBusy(false);
    if (r.error) { setError(r.error); return; }
    showToast('Draft saved.');
    onSaved();
  };

  const input = 'mt-1 w-full rounded-xl border border-brand-ink/15 bg-white px-3 py-2.5 text-sm';
  return (
    <form onSubmit={save} className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6 space-y-4">
      <h2 className="font-display text-lg font-semibold">{initial.version_id ? `Edit draft ${initial.version}` : 'New policy version'}</h2>
      <div className="grid sm:grid-cols-3 gap-3">
        <label className="block sm:col-span-3"><span className="text-xs font-medium text-brand-ink/60">Who agrees to this policy</span>
          <select value={form.audience || 'general'} onChange={set('audience')} disabled={Boolean(initial.version_id)} className={input}>
            {Object.entries(AUDIENCE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select></label>
        <label className="block"><span className="text-xs font-medium text-brand-ink/60">Version number</span>
          <input required value={form.version} onChange={set('version')} placeholder={form.audience === 'lgu' ? 'e.g. LGU-1.1' : 'e.g. 2.1'} className={input} /></label>
        <label className="block sm:col-span-2"><span className="text-xs font-medium text-brand-ink/60">Title</span>
          <input value={form.title} onChange={set('title')} className={input} /></label>
        <label className="block"><span className="text-xs font-medium text-brand-ink/60">Effective date</span>
          <input type="date" value={form.effective_date || ''} onChange={set('effective_date')} className={input} /></label>
        <label className="block sm:col-span-2"><span className="text-xs font-medium text-brand-ink/60">Summary of changes (shown to users)</span>
          <input value={form.summary_of_changes || ''} onChange={set('summary_of_changes')} className={input} /></label>
      </div>
      <label className="flex items-start gap-2.5 text-sm cursor-pointer">
        <input type="checkbox" checked={form.requires_reconsent} onChange={set('requires_reconsent')} className="mt-0.5 accent-brand-primary" />
        <span><span className="font-medium">Significant change: ask everyone to agree again.</span>
          <span className="block text-xs text-brand-ink/55">Leave unchecked for small wording fixes; users keep their current consent.</span></span>
      </label>
      <div>
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-brand-ink/60">Policy text — "## " for a heading, "- " for a bullet</span>
          <button type="button" onClick={() => setPreview(!preview)} className="text-xs font-medium text-brand-primary hover:underline">{preview ? 'Edit' : 'Preview'}</button>
        </div>
        {preview ? (
          <div className="mt-1 rounded-xl border border-brand-ink/15 bg-white p-4 max-h-[50vh] overflow-y-auto"><PolicyContent content={form.content} /></div>
        ) : (
          <textarea required value={form.content} onChange={set('content')} rows={16} className={`${input} font-mono text-xs`} />
        )}
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="text-sm font-semibold px-4 py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark disabled:opacity-60">{busy ? 'Saving…' : 'Save draft'}</button>
        <button type="button" onClick={onClose} className="text-sm font-medium px-4 py-2.5 rounded-full border border-brand-ink/15">Cancel</button>
      </div>
    </form>
  );
}

function PolicyVersions() {
  const { rows, error, load } = useList('/admin/privacy/versions');
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);

  const newDraft = (audience) => {
    const current = rows?.find((v) => v.is_current && (v.audience || 'general') === audience);
    setEditing({ ...EMPTY_DRAFT, audience, title: AUDIENCE_TITLE[audience], content: current?.content || '' });
  };

  const publish = (v) => confirmAction({
    title: `Publish version ${v.version}?`,
    message: `This becomes the current policy for ${AUDIENCE_LABEL[v.audience || 'general']}. ${v.requires_reconsent
      ? 'Each of them will be asked to review and agree again before continuing.'
      : 'They keep their current consent (marked as a minor change).'}`,
    details: [{ label: 'Version', value: v.version }, { label: 'For', value: AUDIENCE_LABEL[v.audience || 'general'] }, { label: 'Asks them to agree again', value: v.requires_reconsent ? 'Yes' : 'No' }],
    question: 'Published versions cannot be edited or deleted. Continue?',
    confirmLabel: 'Publish',
    tone: 'warning',
    successMessage: `Version ${v.version} is now the current Privacy Policy.`,
    onConfirm: async () => {
      const r = await send(`/admin/privacy/versions/${v.version_id}/publish`, 'POST', { confirm: true });
      if (!r.error) load();
      return r;
    },
  });

  const discard = (v) => confirmAction({
    title: `Delete draft ${v.version}?`,
    message: 'The draft text will be removed. Published versions are not affected.',
    confirmLabel: 'Delete draft',
    tone: 'destructive',
    successMessage: 'Draft deleted.',
    onConfirm: async () => {
      const r = await send(`/admin/privacy/versions/${v.version_id}`, 'DELETE');
      if (!r.error) load();
      return r;
    },
  });

  if (editing) return <VersionEditor initial={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />;

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <div className="flex flex-wrap gap-2">
          <button onClick={() => newDraft('general')} className="inline-flex items-center gap-1.5 text-sm font-semibold px-4 py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">
            <IconPlus size={16} /> New resident &amp; psychologist version
          </button>
          <button onClick={() => newDraft('lgu')} className="inline-flex items-center gap-1.5 text-sm font-semibold px-4 py-2.5 rounded-full border border-brand-primary/30 text-brand-primary hover:bg-brand-primary/5">
            <IconPlus size={16} /> New barangay version
          </button>
        </div>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {rows === null ? <p className="text-sm text-brand-ink/50">Loading…</p> : rows.length === 0 && !error ? (
        <p className="text-sm text-brand-ink/50">No versions yet. The built-in version 1.0 is in use.</p>
      ) : (
        <div className="bg-brand-surface rounded-2xl shadow-sm overflow-x-auto">
          <table className="w-full text-sm min-w-[640px]">
            <thead className="text-left text-xs text-brand-ink/50 border-b border-brand-ink/10">
              <tr><th className="p-3">Version</th><th className="p-3">For</th><th className="p-3">Status</th><th className="p-3">Effective</th><th className="p-3">Re-consent</th><th className="p-3">Accepted by</th><th className="p-3" /></tr>
            </thead>
            <tbody className="divide-y divide-brand-ink/10">
              {rows.map((v) => (
                <tr key={v.version_id}>
                  <td className="p-3">
                    <p className="font-medium">{v.version}{v.is_current && <span className="ml-2 text-xs font-medium text-brand-primary">Current</span>}</p>
                    {v.summary_of_changes && <p className="text-xs text-brand-ink/55 max-w-xs truncate" title={v.summary_of_changes}>{v.summary_of_changes}</p>}
                  </td>
                  <td className="p-3 text-xs">{AUDIENCE_LABEL[v.audience || 'general']}</td>
                  <td className="p-3"><span className={`text-xs font-medium px-2.5 py-1 rounded-full capitalize ${STATUS_PILL[v.status]}`}>{v.status}</span></td>
                  <td className="p-3">{fmtDay(v.effective_date)}</td>
                  <td className="p-3">{v.requires_reconsent ? 'Yes' : 'No'}</td>
                  <td className="p-3">{v.status === 'published' ? `${v.accepted_count} user${v.accepted_count === 1 ? '' : 's'}` : '—'}</td>
                  <td className="p-3">
                    <div className="flex justify-end gap-1.5">
                      <button onClick={() => setViewing(viewing?.version_id === v.version_id ? null : v)} className="text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/15">View</button>
                      {v.status === 'draft' && (
                        <>
                          <button onClick={() => setEditing({ ...v })} aria-label="Edit draft" className="p-1.5 rounded-full border border-brand-ink/15"><IconPencil size={15} /></button>
                          <button onClick={() => publish(v)} className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-full bg-brand-primary text-white"><IconSend size={13} /> Publish</button>
                          <button onClick={() => discard(v)} aria-label="Delete draft" className="p-1.5 rounded-full border border-red-200 text-red-600"><IconTrash size={15} /></button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {viewing && (
        <div className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
          <h3 className="font-display text-lg font-semibold">Version {viewing.version}</h3>
          <p className="text-xs text-brand-ink/50">Created {fmt(viewing.created_at)}{viewing.published_at ? ` · Published ${fmt(viewing.published_at)}` : ''}</p>
          <div className="mt-4 max-h-[60vh] overflow-y-auto pr-2"><PolicyContent content={viewing.content} /></div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Data requests
// ---------------------------------------------------------------------------
const TYPE_LABEL = { access: 'Access', correction: 'Correction', deletion: 'Deletion', assistance: 'Privacy concern' };
const REQ_PILL = {
  pending: 'bg-amber-50 text-amber-800', in_review: 'bg-sky-50 text-sky-800', completed: 'bg-emerald-50 text-emerald-800',
  rejected: 'bg-red-50 text-red-700', cancelled: 'bg-brand-ink/5 text-brand-ink/60',
};

function DataRequests() {
  const { rows, error, load } = useList('/admin/data-requests');
  const [notes, setNotes] = useState({});

  const update = (r, status) => {
    const note = (notes[r.request_id] || '').trim();
    const copy = {
      in_review: { title: 'Mark as in review?', label: 'Mark in review', tone: 'neutral' },
      completed: { title: 'Mark this request as completed?', label: 'Mark completed', tone: 'important' },
      rejected: { title: 'Reject this request?', label: 'Reject request', tone: 'destructive' },
    }[status];
    if (status === 'rejected' && !note) { showToast('Write the reason in the note box before rejecting.', 'error'); return; }
    confirmAction({
      title: copy.title,
      message: r.request_type === 'deletion' && status === 'completed'
        ? 'Only mark this completed after the account has been deleted or anonymized (Residents / Psychologists / LGU Accounts pages). The user is notified.'
        : 'The user will get a notification that their request status changed.',
      details: [{ label: 'User', value: `${r.user_name || 'Unknown'} (${r.role})` }, { label: 'Request', value: TYPE_LABEL[r.request_type] }, ...(note ? [{ label: 'Note to user', value: note }] : [])],
      confirmLabel: copy.label,
      tone: copy.tone,
      successMessage: 'Request updated.',
      onConfirm: async () => {
        const res = await send(`/admin/data-requests/${r.request_id}`, 'PATCH', { status, admin_note: note });
        if (!res.error) load();
        return res;
      },
    });
  };

  if (rows === null) return <p className="text-sm text-brand-ink/50">Loading…</p>;
  return (
    <div className="space-y-3">
      {error && <p className="text-sm text-red-600">{error}</p>}
      {rows.length === 0 && !error && <p className="text-sm text-brand-ink/50">No privacy requests yet.</p>}
      {rows.map((r) => {
        const open = r.status === 'pending' || r.status === 'in_review';
        return (
          <div key={r.request_id} className="bg-brand-surface rounded-2xl shadow-sm p-4 sm:p-5">
            <div className="flex flex-wrap items-start gap-3">
              <div className="flex-1 min-w-0">
                <p className="font-medium">{TYPE_LABEL[r.request_type]} request <span className="text-brand-ink/50 font-normal">· #{r.request_id}</span></p>
                <p className="text-xs text-brand-ink/55">{r.user_name || 'Unknown user'} · {r.user_email} · {r.role} · sent {fmt(r.created_at)}</p>
              </div>
              <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${REQ_PILL[r.status]}`}>{r.status.replace('_', ' ')}</span>
            </div>
            {r.details && <p className="text-sm text-brand-ink/75 mt-3 whitespace-pre-wrap bg-brand-bg rounded-xl p-3">{r.details}</p>}
            {r.admin_note && !open && <p className="text-xs text-brand-ink/60 mt-2">Note: {r.admin_note}</p>}
            {open && (
              <div className="mt-3 flex flex-col sm:flex-row gap-2">
                <input
                  value={notes[r.request_id] || ''} onChange={(e) => setNotes({ ...notes, [r.request_id]: e.target.value })}
                  placeholder="Note to the user (required to reject)" className="flex-1 rounded-xl border border-brand-ink/15 bg-white px-3 py-2 text-sm"
                />
                <div className="flex gap-1.5">
                  {r.status === 'pending' && <button onClick={() => update(r, 'in_review')} className="text-xs font-medium px-3 py-2 rounded-full border border-brand-ink/15">In review</button>}
                  <button onClick={() => update(r, 'completed')} className="text-xs font-semibold px-3 py-2 rounded-full bg-brand-primary text-white">Complete</button>
                  <button onClick={() => update(r, 'rejected')} className="text-xs font-medium px-3 py-2 rounded-full border border-red-200 text-red-600">Reject</button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------
function AuditLog() {
  const [outcome, setOutcome] = useState('');
  const [role, setRole] = useState('');
  const qs = new URLSearchParams({ limit: '200', ...(outcome ? { outcome } : {}), ...(role ? { role } : {}) }).toString();
  const { rows, error, load } = useList(`/admin/audit-logs?${qs}`);
  const select = 'rounded-xl border border-brand-ink/15 bg-white px-3 py-2 text-sm';
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select value={outcome} onChange={(e) => setOutcome(e.target.value)} className={select} aria-label="Outcome">
          <option value="">All outcomes</option><option value="success">Success</option><option value="failure">Failed / refused</option>
        </select>
        <select value={role} onChange={(e) => setRole(e.target.value)} className={select} aria-label="Role">
          <option value="">All roles</option><option value="admin">Admin</option><option value="lgu">LGU</option><option value="psychologist">Psychologist</option><option value="resident">Resident</option>
        </select>
        <button onClick={load} className="inline-flex items-center gap-1 text-sm font-medium px-3 py-2 rounded-full border border-brand-ink/15"><IconRefresh size={15} /> Refresh</button>
        <p className="text-xs text-brand-ink/50 w-full sm:w-auto sm:ml-auto">Entries cannot be edited or deleted. No message or health content is stored here.</p>
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {rows === null ? <p className="text-sm text-brand-ink/50">Loading…</p> : (
        <div className="bg-brand-surface rounded-2xl shadow-sm overflow-x-auto">
          <table className="w-full text-sm min-w-[680px]">
            <thead className="text-left text-xs text-brand-ink/50 border-b border-brand-ink/10">
              <tr><th className="p-3">When</th><th className="p-3">Who</th><th className="p-3">Action</th><th className="p-3">Record</th><th className="p-3">Result</th></tr>
            </thead>
            <tbody className="divide-y divide-brand-ink/10">
              {rows.length === 0 && <tr><td colSpan={5} className="p-4 text-brand-ink/50">No entries.</td></tr>}
              {rows.map((r) => (
                <tr key={r.log_id}>
                  <td className="p-3 whitespace-nowrap text-xs">{fmt(r.created_at)}</td>
                  <td className="p-3">{r.actor_name || (r.actor_user_id ? `User #${r.actor_user_id}` : 'Not signed in')}<span className="block text-xs text-brand-ink/50">{r.actor_role || '—'}</span></td>
                  <td className="p-3 font-mono text-xs">{r.action}</td>
                  <td className="p-3 text-xs">{r.resource_type || '—'}{r.resource_id ? ` #${r.resource_id}` : ''}</td>
                  <td className="p-3">
                    <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${r.outcome === 'success' ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
                      {r.outcome === 'success' ? 'Success' : 'Failed'}{r.status_code ? ` · ${r.status_code}` : ''}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

const TABS = [
  { key: 'policy', label: 'Policy versions', icon: IconFileText, Component: PolicyVersions },
  { key: 'requests', label: 'Data requests', icon: IconInbox, Component: DataRequests },
  { key: 'audit', label: 'Audit log', icon: IconListDetails, Component: AuditLog },
];

function AdminPrivacy() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.key === params.get('tab')) || TABS[0];
  const { Component } = tab;
  return (
    <AdminLayout>
      <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
        <IconShieldLock size={22} className="text-brand-primary" /> Privacy &amp; Data Protection
      </h1>
      <p className="text-brand-ink/60 text-sm">Manage the Privacy Policy, answer users' data requests, and review sensitive activity.</p>
      <div className="flex gap-1.5 mt-5 mb-5 overflow-x-auto" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key} role="tab" aria-selected={t.key === tab.key} onClick={() => setParams({ tab: t.key })}
            className={`inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-full whitespace-nowrap ${t.key === tab.key ? 'bg-brand-primary text-white' : 'bg-brand-surface text-brand-ink/70 hover:bg-brand-ink/5'}`}
          >
            <t.icon size={16} /> {t.label}
          </button>
        ))}
      </div>
      <Component />
    </AdminLayout>
  );
}

export default AdminPrivacy;
