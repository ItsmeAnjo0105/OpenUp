import { useCallback, useEffect, useState } from 'react';
import { IconPhoneCall, IconPlus, IconCheck, IconX, IconPencil, IconPower, IconTrash, IconLoader2, IconClock } from '@tabler/icons-react';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';

// Super Admin: every emergency contact -- platform-wide hotlines and each
// barangay's own -- with the verification queue for Barangay Admin
// submissions (new contacts and edits). Approving makes it show to that
// barangay's residents at once.
const api = async (path, opts = {}) => {
  const r = await fetch(`${API_URL}${path}`, { ...opts, headers: { ...authHeader(), ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Something went wrong.');
  return d;
};
const fmtWhen = (iso) => (iso ? new Date(iso).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const waiting = (c) => c.status === 'pending' || Boolean(c.pending_changes);

function AdminEmergencyContacts() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [barangays, setBarangays] = useState([]);
  const [scope, setScope] = useState('');
  const [onlyWaiting, setOnlyWaiting] = useState(false);
  const [form, setForm] = useState(null); // { contact_id?, name, phone, category, description, barangay_id }
  const [formError, setFormError] = useState('');

  const load = useCallback(() => api(`/admin/emergency-contacts${scope ? `?barangay_id=${scope}` : ''}`).then((d) => { setData(d); setError(''); }).catch((e) => setError(e.message)), [scope]);
  useEffect(() => { const id = setTimeout(load, 0); return () => clearTimeout(id); }, [load]);
  useEffect(() => { fetch(`${API_URL}/barangays`).then((r) => r.json()).then((d) => Array.isArray(d) && setBarangays(d)).catch(() => {}); }, []);

  const cats = data?.categories || {};
  const rows = (data?.contacts || []).filter((c) => !onlyWaiting || waiting(c)).sort((a, b) => Number(waiting(b)) - Number(waiting(a)));

  const [rejecting, setRejecting] = useState(null); // { c, reason, error, busy }
  const reject = async () => {
    setRejecting((r) => ({ ...r, busy: true, error: '' }));
    try { await api(`/admin/emergency-contacts/${rejecting.c.contact_id}/verify`, { method: 'POST', body: JSON.stringify({ approve: false, reason: rejecting.reason }) }); setRejecting(null); load(); }
    catch (e) { setRejecting((r) => ({ ...r, busy: false, error: e.message })); }
  };
  const verify = (c, approve) => {
    if (!approve) { setRejecting({ c, reason: '', error: '', busy: false }); return; }
    const reason = '';
    confirmAction({
      title: approve ? 'Approve emergency contact' : 'Reject emergency contact',
      message: approve
        ? `It will show to residents of ${c.Barangay?.name ? `Barangay ${c.Barangay.name}` : 'every barangay'} and in the AI Companion right away. Check the number first.`
        : 'The barangay will see your reason. The current verified details (if any) stay as they are.',
      details: [
        { label: 'Contact name', value: c.pending_changes?.name ?? c.name },
        { label: 'Phone number', value: c.pending_changes?.phone ?? c.phone },
        ...(c.pending_changes ? [{ label: 'Currently shown', value: `${c.name} · ${c.phone}` }] : []),
      ],
      question: approve ? 'Approve and publish this contact?' : 'Reject this submission?',
      cancelLabel: 'Go Back', confirmLabel: approve ? 'Yes, Approve' : 'Yes, Reject', tone: approve ? 'important' : 'warning',
      onConfirm: async () => {
        try { await api(`/admin/emergency-contacts/${c.contact_id}/verify`, { method: 'POST', body: JSON.stringify({ approve, reason }) }); load(); return undefined; } catch (e) { return { error: e.message }; }
      },
    });
  };
  const setActive = (c) => confirmAction({
    title: c.is_active === false ? 'Activate contact' : 'Deactivate contact', details: [{ label: 'Contact', value: `${c.name} · ${c.phone}` }],
    question: c.is_active === false ? 'Show this contact to residents again?' : 'Hide this contact from residents now?', cancelLabel: 'Go Back',
    confirmLabel: c.is_active === false ? 'Yes, Activate' : 'Yes, Deactivate', tone: 'warning',
    onConfirm: async () => { try { await api(`/admin/emergency-contacts/${c.contact_id}`, { method: 'PATCH', body: JSON.stringify({ is_active: c.is_active === false }) }); load(); return undefined; } catch (e) { return { error: e.message }; } },
  });
  const remove = (c) => confirmAction({
    title: 'Delete contact', message: 'It is removed for everyone. The change is recorded.', details: [{ label: 'Contact', value: `${c.name} · ${c.phone}` }],
    question: 'Permanently delete this contact?', cancelLabel: 'Go Back', confirmLabel: 'Yes, Delete', tone: 'destructive',
    onConfirm: async () => { try { await api(`/admin/emergency-contacts/${c.contact_id}`, { method: 'DELETE' }); load(); return undefined; } catch (e) { return { error: e.message }; } },
  });
  const save = (e) => {
    e.preventDefault(); setFormError('');
    confirmAction({
      title: form.contact_id ? 'Update emergency contact' : 'Add emergency contact',
      message: 'Saved by the Super Admin, so it is verified and shown to residents right away.',
      details: [{ label: 'Contact name', value: form.name }, { label: 'Phone number', value: form.phone }, { label: 'Shown to', value: form.barangay_id ? `Barangay ${barangays.find((b) => String(b.barangay_id) === String(form.barangay_id))?.name || form.barangay_id}` : 'Every barangay' }],
      question: 'Save this contact?', cancelLabel: 'Go Back', confirmLabel: 'Yes, Save', tone: 'important',
      onConfirm: async () => {
        try {
          const body = { name: form.name, phone: form.phone, category: form.category, description: form.description, barangay_id: form.barangay_id || null };
          await api(form.contact_id ? `/admin/emergency-contacts/${form.contact_id}` : '/admin/emergency-contacts', { method: form.contact_id ? 'PATCH' : 'POST', body: JSON.stringify(body) });
          setForm(null); load(); return undefined;
        } catch (err) { setFormError(err.message); return { error: err.message }; }
      },
    });
  };
  const input = 'border border-brand-ink/15 rounded-lg px-3 py-2 text-sm bg-brand-surface';

  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-6" id="contacts">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div>
          <h2 className="font-display text-base font-semibold flex items-center gap-1.5"><IconPhoneCall size={16} className="text-brand-primary" /> Emergency Contacts</h2>
          <p className="text-xs text-brand-ink/50 mt-0.5">Platform-wide hotlines and each barangay&apos;s own. Barangay Admins submit their contacts here for verification. Only verified, active contacts are shown to residents.</p>
        </div>
        <button type="button" onClick={() => setForm({ name: '', phone: '', category: 'mental_health', description: '', barangay_id: '' })} className="inline-flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-full bg-brand-primary text-white"><IconPlus size={14} /> Add contact</button>
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <select value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Barangay" className={`${input} text-xs`}>
          <option value="">All barangays</option><option value="platform">Platform-wide only</option>
          {barangays.map((b) => <option key={b.barangay_id} value={b.barangay_id}>Barangay {b.name}</option>)}
        </select>
        <button type="button" aria-pressed={onlyWaiting} onClick={() => setOnlyWaiting((v) => !v)} className={`inline-flex items-center gap-1 text-xs font-medium px-3 py-2 rounded-full border ${onlyWaiting ? 'bg-amber-500 text-white border-amber-500' : 'border-amber-300 text-amber-800 bg-amber-50'}`}>
          <IconClock size={13} /> Waiting for verification {data ? `(${data.pending})` : ''}
        </button>
      </div>
      {error && <p className="text-sm text-red-600 mb-3">{error}</p>}
      {form && (
        <form onSubmit={save} className="rounded-xl border border-brand-ink/10 p-3 mb-3 grid gap-2 sm:grid-cols-2">
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Contact name" className={input} required />
          <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="Phone number(s), separated by /" className={input} required />
          <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={input}>{Object.entries(cats).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <select value={form.barangay_id ?? ''} onChange={(e) => setForm({ ...form, barangay_id: e.target.value })} className={input}>
            <option value="">Every barangay (platform-wide)</option>{barangays.map((b) => <option key={b.barangay_id} value={b.barangay_id}>Barangay {b.name}</option>)}
          </select>
          <input value={form.description || ''} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Description (optional)" className={`${input} sm:col-span-2`} />
          {formError && <p className="text-sm text-red-600 sm:col-span-2">{formError}</p>}
          <div className="sm:col-span-2 flex gap-2 justify-end">
            <button type="button" onClick={() => setForm(null)} className="text-xs font-medium px-4 py-2 rounded-full border border-brand-ink/20">Cancel</button>
            <button type="submit" className="text-xs font-semibold px-4 py-2 rounded-full bg-brand-primary text-white">Save</button>
          </div>
        </form>
      )}
      {rejecting && (
        <div className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-3" onClick={() => !rejecting.busy && setRejecting(null)}>
          <div role="dialog" aria-modal="true" className="bg-brand-surface rounded-2xl shadow-xl w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
            <p className="font-semibold">Reject {rejecting.c.pending_changes?.name ?? rejecting.c.name}</p>
            <p className="text-xs text-brand-ink/55 mt-1">{rejecting.c.pending_changes?.phone ?? rejecting.c.phone} · The barangay will see your reason. Current verified details stay as they are.</p>
            <textarea value={rejecting.reason} onChange={(e) => setRejecting({ ...rejecting, reason: e.target.value })} rows={3} maxLength={300} placeholder="e.g. The number could not be reached when we called." aria-label="Reason" className="mt-3 w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm bg-brand-surface" />
            {rejecting.error && <p className="text-sm text-red-600 mt-1">{rejecting.error}</p>}
            <div className="flex justify-end gap-2 mt-3">
              <button type="button" onClick={() => setRejecting(null)} disabled={rejecting.busy} className="text-xs font-medium px-4 py-2 rounded-full border border-brand-ink/20">Cancel</button>
              <button type="button" onClick={reject} disabled={rejecting.busy || rejecting.reason.trim().length < 5} className="text-xs font-semibold px-4 py-2 rounded-full bg-red-600 text-white disabled:opacity-50">Reject</button>
            </div>
          </div>
        </div>
      )}
      {!data && !error ? <p className="text-sm text-brand-ink/50 flex items-center gap-2"><IconLoader2 size={15} className="animate-spin" /> Loading…</p> : (
        <ul className="space-y-2.5">
          {rows.length === 0 && <li className="py-6 text-center text-sm text-brand-ink/50">{onlyWaiting ? 'Nothing is waiting for verification.' : 'No emergency contacts yet.'}</li>}
          {rows.map((c) => (
            <li key={c.contact_id} className={`rounded-2xl border p-4 ${waiting(c) ? 'border-amber-200 bg-amber-50/40' : 'border-brand-ink/10'} ${c.is_active === false ? 'opacity-60' : ''}`}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] text-brand-ink/50">{c.barangay_id ? `Barangay ${c.Barangay?.name || c.barangay_id}` : 'Every barangay'} · {cats[c.category] || 'Other'}</p>
                  <p className="font-semibold leading-snug">{c.name}</p>
                  <p className="text-sm text-brand-primary">{c.phone}</p>
                  {c.description && <p className="text-xs text-brand-ink/55 mt-0.5">{c.description}</p>}
                  {c.pending_changes && (
                    <p className="text-xs text-amber-900 bg-amber-100/70 rounded-lg px-2.5 py-1.5 mt-2">
                      Proposed change: {c.pending_changes.name ?? c.name} · {c.pending_changes.phone ?? c.phone}{c.pending_changes.description !== undefined ? ` · ${c.pending_changes.description || '(no description)'}` : ''}
                    </p>
                  )}
                </div>
                <div className="text-right shrink-0">
                  <p className="text-xs font-semibold">
                    {c.is_active === false ? <span className="text-brand-ink/55">Inactive</span> : c.status === 'pending' ? <span className="text-amber-800">New · waiting</span> : c.status === 'rejected' ? <span className="text-red-700">Rejected</span> : <span className="text-emerald-700">Verified</span>}
                    {c.pending_changes && <span className="block text-amber-800">Edit waiting</span>}
                  </p>
                  <p className="text-[11px] text-brand-ink/50 mt-0.5">{fmtWhen(c.updated_at || c.created_at)}</p>
                  {(c.Editor?.name || c.Creator?.name) && <p className="text-[11px] text-brand-ink/50">{c.Editor?.name || c.Creator?.name}</p>}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 mt-3">
                {waiting(c) && <>
                  <button type="button" onClick={() => verify(c, true)} className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-full bg-emerald-600 text-white"><IconCheck size={13} /> Approve</button>
                  <button type="button" onClick={() => verify(c, false)} className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-red-200 text-red-600 bg-white"><IconX size={13} /> Reject</button>
                </>}
                <span className="flex-1" />
                <button type="button" onClick={() => setForm({ contact_id: c.contact_id, name: c.name, phone: c.phone, category: c.category || 'other', description: c.description || '', barangay_id: c.barangay_id ?? '' })} title="Edit" aria-label={`Edit ${c.name}`} className="p-2 rounded-full border border-brand-ink/15 bg-brand-surface"><IconPencil size={13} /></button>
                <button type="button" onClick={() => setActive(c)} title={c.is_active === false ? 'Activate' : 'Deactivate'} aria-label={c.is_active === false ? `Activate ${c.name}` : `Deactivate ${c.name}`} className="p-2 rounded-full border border-brand-ink/15 bg-brand-surface"><IconPower size={13} /></button>
                <button type="button" onClick={() => remove(c)} title="Delete" aria-label={`Delete ${c.name}`} className="p-2 rounded-full border border-red-200 text-red-600 bg-brand-surface"><IconTrash size={13} /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default AdminEmergencyContacts;
