import { useCallback, useEffect, useState } from 'react';
import {
  IconPhoneCall, IconPlus, IconPencil, IconEye, IconPower, IconX, IconLoader2, IconCircleCheck, IconClock, IconAlertTriangle,
} from '@tabler/icons-react';
import { API_URL, authHeader, getStoredUser } from '../config';
import { lguRoleOf } from '../utils/lguAccess';
import { confirmAction } from '../utils/confirm';
import { showToast } from '../utils/toast';

// Barangay Admin: the barangay's emergency contacts shown in residents' "Local
// & Crisis Hotlines" and in the AI Companion. New contacts and edits are sent to
// OpenUp for verification; residents only see verified, active contacts (and
// keep seeing the verified version while an edit is waiting).
const api = async (path, opts = {}) => {
  const r = await fetch(`${API_URL}${path}`, { ...opts, headers: { ...authHeader(), ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Something went wrong.');
  return d;
};
const fmtWhen = (iso) => (iso ? new Date(iso).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const EMPTY = { name: '', category: 'health_center', phone: '', description: '' };

function StatusBadge({ c }) {
  if (c.is_active === false) return <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-brand-ink/5 text-brand-ink/55"><IconPower size={11} /> Inactive</span>;
  if (c.status === 'rejected') return <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-red-50 text-red-700"><IconAlertTriangle size={11} /> Not approved</span>;
  if (c.status === 'pending') return <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800"><IconClock size={11} /> Pending verification</span>;
  return (
    <span className="inline-flex flex-col gap-1">
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700"><IconCircleCheck size={11} /> Verified</span>
      {c.pending_changes && <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800"><IconClock size={11} /> Edit pending</span>}
    </span>
  );
}

function ContactForm({ categories, initial, onClose, onSaved }) {
  const [form, setForm] = useState(initial ? { name: initial.pending_changes?.name ?? initial.name, category: initial.pending_changes?.category ?? initial.category, phone: initial.pending_changes?.phone ?? initial.phone, description: (initial.pending_changes?.description ?? initial.description) || '' } : EMPTY);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = (e) => {
    e.preventDefault();
    if (form.name.trim().length < 2) { setError('Enter the contact name.'); return; }
    if (!form.phone.trim()) { setError('Enter the phone number.'); return; }
    confirmAction({
      title: initial ? 'Update emergency contact' : 'Add emergency contact',
      message: initial?.status === 'verified'
        ? 'Your changes will be sent to OpenUp for verification. Residents keep seeing the current verified details until they are approved.'
        : 'This contact will be sent to OpenUp for verification. Residents will see it once it is verified.',
      details: [{ label: 'Contact name', value: form.name.trim() }, { label: 'Phone number', value: form.phone.trim() }, { label: 'Category', value: categories[form.category] }],
      question: initial ? 'Save these changes?' : 'Add this contact?', cancelLabel: 'Go Back', confirmLabel: initial ? 'Yes, Save Changes' : 'Yes, Add Contact', tone: 'important',
      onConfirm: async () => {
        try {
          await api(initial ? `/lgu/me/emergency-contacts/${initial.contact_id}` : '/lgu/me/emergency-contacts', { method: initial ? 'PATCH' : 'POST', body: JSON.stringify(form) });
          onSaved(initial ? 'Changes sent for verification.' : 'Contact sent for verification.');
          return undefined;
        } catch (err) { setError(err.message); return { error: err.message }; }
      },
    });
  };
  const input = 'mt-1 w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm bg-brand-surface focus:outline-none focus:ring-2 focus:ring-brand-primary';
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-3" onClick={onClose}>
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className="bg-brand-surface rounded-2xl shadow-xl w-full max-w-md p-5 space-y-3">
        <div className="flex items-start justify-between">
          <h2 className="font-display text-lg font-semibold">{initial ? 'Edit emergency contact' : 'Add emergency contact'}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="text-brand-ink/40"><IconX size={18} /></button>
        </div>
        <label className="block text-sm font-medium">Category
          <select value={form.category} onChange={set('category')} className={input}>
            {Object.entries(categories).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="block text-sm font-medium">Contact name
          <input value={form.name} onChange={set('name')} maxLength={80} placeholder="e.g. Inayawan Health Center" className={input} />
        </label>
        <label className="block text-sm font-medium">Phone number(s)
          <input value={form.phone} onChange={set('phone')} maxLength={80} inputMode="tel" placeholder="e.g. 0917 123 4567 / (032) 123 4567" className={input} />
          <span className="block text-[11px] font-normal text-brand-ink/50 mt-1">Up to 3 numbers, separated by “/”. Mobile, landline with area code, or a short hotline like 911.</span>
        </label>
        <label className="block text-sm font-medium">Description <span className="font-normal text-brand-ink/45">(optional)</span>
          <input value={form.description} onChange={set('description')} maxLength={200} placeholder="e.g. Open 24/7 · near the barangay hall" className={input} />
        </label>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex gap-2 justify-end pt-1">
          <button type="button" onClick={onClose} className="text-sm font-medium px-5 py-2.5 rounded-full border border-brand-ink/20">Cancel</button>
          <button type="submit" className="text-sm font-semibold px-5 py-2.5 rounded-full bg-brand-primary text-white">{initial ? 'Save changes' : 'Add contact'}</button>
        </div>
      </form>
    </div>
  );
}

function Details({ contact, categories, onClose }) {
  const [data, setData] = useState(null);
  useEffect(() => { api(`/lgu/me/emergency-contacts/${contact.contact_id}/history`).then(setData).catch(() => setData({ history: [] })); }, [contact.contact_id]);
  const pc = contact.pending_changes;
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-3" onClick={onClose}>
      <div role="dialog" aria-modal="true" className="bg-brand-surface rounded-2xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div><p className="text-xs text-brand-ink/50">{categories[contact.category]}</p><h2 className="font-display text-lg font-semibold">{contact.name}</h2></div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-brand-ink/40"><IconX size={18} /></button>
        </div>
        <div className="mt-2"><StatusBadge c={contact} /></div>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-brand-ink/55">Phone</dt><dd>{contact.phone}</dd>
          <dt className="text-brand-ink/55">Description</dt><dd>{contact.description || '—'}</dd>
          <dt className="text-brand-ink/55">Added by</dt><dd>{contact.Creator?.name || '—'} · {fmtWhen(contact.created_at)}</dd>
          <dt className="text-brand-ink/55">Last updated</dt><dd>{contact.Editor?.name || '—'} · {fmtWhen(contact.updated_at || contact.created_at)}</dd>
          <dt className="text-brand-ink/55">Verified</dt><dd>{contact.verified_at ? `${contact.Verifier?.name || 'OpenUp'} · ${fmtWhen(contact.verified_at)}` : 'Not yet'}</dd>
        </dl>
        {contact.rejection_reason && <p className="mt-3 text-sm text-red-700 bg-red-50 rounded-xl p-3">Not approved: {contact.rejection_reason}</p>}
        {pc && (
          <div className="mt-3 rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm">
            <p className="font-semibold text-amber-900">Edit waiting for verification</p>
            <p className="text-amber-900/80 text-xs mt-0.5">Residents still see the verified details above until OpenUp approves it.</p>
            <ul className="mt-1.5 space-y-0.5 text-amber-950">
              {['name', 'category', 'phone', 'description'].filter((k) => pc[k] !== undefined).map((k) => <li key={k}><span className="capitalize">{k}</span>: {k === 'category' ? categories[pc[k]] : (pc[k] || '—')}</li>)}
            </ul>
          </div>
        )}
        <p className="text-xs font-semibold text-brand-ink/55 mt-4 mb-1">History</p>
        {!data ? <p className="text-sm text-brand-ink/50">Loading…</p> : data.history.length === 0 ? <p className="text-sm text-brand-ink/50">No changes recorded yet.</p> : (
          <ul className="space-y-1 text-xs text-brand-ink/70">
            {data.history.map((h) => <li key={h.change_id}>{fmtWhen(h.created_at)} · <span className="capitalize">{h.action.replace('_', ' ')}</span> by {h.Actor?.name || h.actor_role}{h.details?.reason ? ` — “${h.details.reason}”` : ''}</li>)}
          </ul>
        )}
      </div>
    </div>
  );
}

function LguEmergencyContacts() {
  // GAD / SK personnel can view the list; only the LGU Administrator edits it.
  const readOnly = lguRoleOf(getStoredUser()) !== 'admin';
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null); // null | 'new' | contact
  const [viewing, setViewing] = useState(null);
  const load = useCallback(() => api('/lgu/me/emergency-contacts').then((d) => { setData(d); setError(''); }).catch((e) => setError(e.message)), []);
  useEffect(() => { const id = setTimeout(load, 0); return () => clearTimeout(id); }, [load]);

  const toggleActive = (c) => confirmAction({
    title: c.is_active === false ? 'Activate contact' : 'Deactivate contact',
    message: c.is_active === false
      ? (c.status === 'verified' ? 'Residents will see this contact again right away.' : 'It will show to residents once it is verified.')
      : 'Residents will stop seeing this contact right away, for example if the number no longer works.',
    details: [{ label: 'Contact name', value: c.name }, { label: 'Phone number', value: c.phone }],
    question: c.is_active === false ? 'Activate this contact?' : 'Deactivate this contact?', cancelLabel: 'Go Back',
    confirmLabel: c.is_active === false ? 'Yes, Activate' : 'Yes, Deactivate', tone: c.is_active === false ? 'neutral' : 'warning',
    onConfirm: async () => {
      try { await api(`/lgu/me/emergency-contacts/${c.contact_id}/active`, { method: 'POST', body: JSON.stringify({ active: c.is_active === false }) }); load(); return undefined; } catch (err) { return { error: err.message }; }
    },
  });

  const cats = data?.categories || {};
  const contacts = data?.contacts || [];
  return (
    <>
      <div>
        <div className="flex flex-wrap items-start justify-between gap-3 mb-1">
          <div>
            <h2 className="font-display text-xl font-semibold flex items-center gap-2"><IconPhoneCall size={20} className="text-brand-primary" /> Emergency Contacts</h2>
            <p className="text-brand-ink/60 text-sm">The local hotlines your residents see on their dashboard and in the AI Companion. New contacts and changes are verified by OpenUp first.</p>
          </div>
          {!readOnly && <button type="button" onClick={() => setEditing('new')} disabled={!data} className="inline-flex items-center gap-1.5 text-sm font-semibold px-4 py-2.5 rounded-full bg-brand-primary text-white disabled:opacity-50"><IconPlus size={16} /> Add Emergency Contact</button>}
        </div>

        {error && <p className="mt-4 text-sm text-red-700 bg-red-50 rounded-xl px-4 py-3">{error}</p>}
        {!data && !error && <p className="mt-6 text-sm text-brand-ink/50 flex items-center gap-2"><IconLoader2 size={16} className="animate-spin" /> Loading…</p>}

        {data && (
          <div className="bg-brand-surface rounded-2xl shadow-sm mt-5 overflow-x-auto">
            <table className="w-full text-sm min-w-[640px]">
              <thead className="text-xs text-brand-ink/55 border-b border-brand-ink/10 text-left">
                <tr>
                  <th className="font-medium py-3 px-4">Contact name</th><th className="font-medium py-3 px-3">Category</th><th className="font-medium py-3 px-3">Phone number</th>
                  <th className="font-medium py-3 px-3">Description</th><th className="font-medium py-3 px-3">Status</th><th className="font-medium py-3 px-3">Last updated</th><th className="font-medium py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {contacts.length === 0 && (
                  <tr><td colSpan={7} className="py-10 text-center text-brand-ink/55">No emergency contacts yet. Add your Barangay Health Center, Local Emergency Team and Barangay Hall so residents can reach them.</td></tr>
                )}
                {contacts.map((c) => (
                  <tr key={c.contact_id} className={`border-b border-brand-ink/5 align-top ${c.is_active === false ? 'opacity-60' : ''}`}>
                    <td className="py-3 px-4 font-medium">{c.name}</td>
                    <td className="py-3 px-3 text-brand-ink/70">{cats[c.category] || c.category}</td>
                    <td className="py-3 px-3 whitespace-pre-line text-nowrap">{c.phone.split(' / ').join('\n')}</td>
                    <td className="py-3 px-3 text-brand-ink/65 max-w-44">{c.description || '—'}</td>
                    <td className="py-3 px-3"><StatusBadge c={c} /></td>
                    <td className="py-3 px-3 text-xs text-brand-ink/60 whitespace-nowrap">{fmtWhen(c.updated_at || c.created_at)}<span className="block">{c.Editor?.name || c.Creator?.name || ''}</span></td>
                    <td className="py-3 px-4">
                      <div className="flex justify-end gap-1.5">
                        {!readOnly && <button type="button" onClick={() => setEditing(c)} title="Edit" aria-label={`Edit ${c.name}`} className="p-2 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5"><IconPencil size={14} /></button>}
                        {!readOnly && <button type="button" onClick={() => toggleActive(c)} title={c.is_active === false ? 'Activate' : 'Deactivate'} aria-label={`${c.is_active === false ? 'Activate' : 'Deactivate'} ${c.name}`} className={`p-2 rounded-full border ${c.is_active === false ? 'border-emerald-300 text-emerald-700' : 'border-red-200 text-red-600'}`}><IconPower size={14} /></button>}
                        <button type="button" onClick={() => setViewing(c)} title="View details" aria-label={`View details of ${c.name}`} className="p-2 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5"><IconEye size={14} /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-brand-ink/50 mt-3">Residents only see verified, active contacts of your barangay. Every change is recorded with who made it and when.</p>
      </div>
      {editing && <ContactForm categories={cats} initial={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={(msg) => { setEditing(null); showToast(msg); load(); }} />}
      {viewing && <Details contact={viewing} categories={cats} onClose={() => setViewing(null)} />}
    </>
  );
}

export default LguEmergencyContacts;
