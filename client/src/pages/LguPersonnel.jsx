import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconUserCog, IconUserPlus, IconX, IconLoader2, IconMailForward, IconCopy, IconShieldCheck, IconLock } from '@tabler/icons-react';
import LguLayout from '../components/LguLayout';
import LguTopBar from '../components/LguTopBar';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';
import { showToast } from '../utils/toast';

// LGU Administrator: GAD and SK personnel of this barangay. New personnel get
// an invitation email to set their own password; leaving personnel are
// deactivated (never deleted) so their history stays.
const ROLE = { gad: 'GAD Personnel', sk: 'SK Personnel' };
const STATUS = {
  invited: ['Invitation sent', 'bg-sky-50 text-sky-800'], invite_expired: ['Invitation expired', 'bg-amber-50 text-amber-800'],
  active: ['Active', 'bg-emerald-50 text-emerald-800'], suspended: ['Deactivated', 'bg-red-50 text-red-700'],
};
const fmt = (iso) => (iso ? new Date(iso).toLocaleDateString('en-PH', { dateStyle: 'medium' }) : '—');

async function call(path, method = 'GET', body) {
  const res = await fetch(`${API_URL}${path}`, { method, headers: { ...authHeader(), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function InviteResult({ invite, email, onClose }) {
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-label="Invitation" className="w-full max-w-md rounded-2xl bg-brand-surface p-6 shadow-xl">
        <h2 className="font-display text-lg font-semibold">{invite.emailed ? 'Invitation sent' : 'Account created — email not sent'}</h2>
        {invite.emailed ? (
          <p className="text-sm text-brand-ink/70 mt-2">We emailed <b>{email}</b> a link to set their password. It expires on {new Date(invite.expires_at).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}.</p>
        ) : (
          <>
            <p className="text-sm text-brand-ink/70 mt-2">{invite.email_error} Share this one-time setup link with <b>{email}</b> privately (it expires in 72 hours):</p>
            <div className="mt-3 flex gap-2">
              <input readOnly value={invite.link} className="flex-1 min-w-0 rounded-lg border border-brand-ink/15 px-3 py-2 text-xs" onFocus={(e) => e.target.select()} />
              <button type="button" onClick={() => navigator.clipboard?.writeText(invite.link).then(() => showToast('Link copied.'))} className="inline-flex items-center gap-1 rounded-full border border-brand-ink/20 px-3 text-xs font-medium"><IconCopy size={14} /> Copy</button>
            </div>
          </>
        )}
        <div className="mt-5 flex justify-end"><button type="button" onClick={onClose} className="rounded-full bg-brand-primary px-5 py-2 text-sm font-semibold text-white">Done</button></div>
      </div>
    </div>,
    document.body,
  );
}

function PersonForm({ person, onClose, onSaved }) {
  const [form, setForm] = useState({ name: person?.name || '', email: person?.email || '', lgu_role: person?.lgu_role || 'gad' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = 'mt-1 w-full rounded-lg border border-brand-ink/15 bg-brand-surface px-3 py-2 text-sm';
  const submit = (e) => {
    e.preventDefault();
    const roleChanged = person && person.lgu_role !== form.lgu_role;
    confirmAction({
      title: person ? 'Save Personnel Changes' : 'Add Personnel',
      message: person
        ? `${roleChanged ? `Role changes from ${ROLE[person.lgu_role]} to ${ROLE[form.lgu_role]} and applies immediately. ` : ''}Their login email stays the same.`
        : `${form.name} will receive an invitation at ${form.email} to set a password and sign in as ${ROLE[form.lgu_role]}.`,
      cancelLabel: 'Go Back', confirmLabel: person ? 'Yes, Save' : 'Yes, Send Invitation', tone: 'neutral',
      onConfirm: async () => {
        setBusy(true); setError('');
        try {
          const d = person
            ? await call(`/lgu/me/personnel/${person.user_id}`, 'PATCH', { name: form.name, lgu_role: form.lgu_role })
            : await call('/lgu/me/personnel', 'POST', form);
          onSaved(d, form.email);
          return undefined;
        } catch (err) { setError(err.message); setBusy(false); return { error: err.message }; }
      },
    });
  };
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <form onSubmit={submit} role="dialog" aria-modal="true" aria-label={person ? 'Edit personnel' : 'Add personnel'} className="w-full max-w-md rounded-2xl bg-brand-surface p-6 shadow-xl space-y-3">
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-display text-lg font-semibold">{person ? `Edit ${person.name}` : 'Add Personnel'}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1.5 hover:bg-brand-ink/5"><IconX size={18} /></button>
        </div>
        <fieldset>
          <legend className="text-xs font-medium text-brand-ink/60 mb-1.5">Role</legend>
          <div className="grid grid-cols-2 gap-2">
            {Object.entries(ROLE).map(([k, l]) => (
              <label key={k} className={`rounded-xl border px-3 py-2.5 text-sm cursor-pointer ${form.lgu_role === k ? 'border-brand-primary bg-brand-primary/5 font-medium' : 'border-brand-ink/15'}`}>
                <input type="radio" name="lgu-role" className="sr-only" checked={form.lgu_role === k} onChange={() => setForm((f) => ({ ...f, lgu_role: k }))} />{l}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="block text-xs font-medium text-brand-ink/60">Full name<input required minLength={2} maxLength={100} className={input} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></label>
        <label className="block text-xs font-medium text-brand-ink/60">Email (login)<input required type="email" disabled={Boolean(person)} className={`${input} disabled:opacity-60`} value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} /></label>
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-full border border-brand-ink/15 px-4 py-2 text-sm">Cancel</button>
          <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 rounded-full bg-brand-primary px-5 py-2 text-sm font-semibold text-white disabled:opacity-60">{busy && <IconLoader2 size={14} className="animate-spin" />} {person ? 'Save' : 'Send invitation'}</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

function LguPersonnel() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null); // { person } | { person: null }
  const [invite, setInvite] = useState(null); // { invite, email }

  const load = useCallback(() => {
    call('/lgu/me/personnel').then(setData).catch((e) => setError(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);

  const act = (p, action) => {
    const deactivate = action === 'deactivate';
    confirmAction({
      title: deactivate ? 'Deactivate Account' : action === 'reactivate' ? 'Reactivate Account' : 'Resend Invitation',
      message: deactivate
        ? `${p.name} will be signed out and can no longer sign in. Their past activity is kept. You can reactivate them later.`
        : action === 'reactivate' ? `${p.name} will be able to sign in again as ${ROLE[p.lgu_role]}.` : `A new setup link will be emailed to ${p.email}. The previous link stops working.`,
      cancelLabel: 'Go Back', confirmLabel: deactivate ? 'Yes, Deactivate' : 'Yes, Continue', tone: deactivate ? 'warning' : 'neutral',
      onConfirm: async () => {
        try {
          const d = await call(`/lgu/me/personnel/${p.user_id}/${action}`, 'POST');
          if (action === 'resend-invite') setInvite({ invite: d.invite, email: p.email });
          else showToast(deactivate ? `${p.name} was deactivated.` : `${p.name} was reactivated.`);
          load();
          return undefined;
        } catch (e) { return { error: e.message }; }
      },
    });
  };

  return (
    <LguLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2"><IconUserCog size={22} className="text-brand-primary" /> User Management</h1>
          <p className="text-brand-ink/60 text-sm">Give GAD and SK personnel their own logins with limited, privacy-safe access.</p>
        </div>
        <LguTopBar />
      </div>
      {error && <p className="text-sm text-red-600 mt-4">{error}</p>}

      {data && (
        <>
          <div className="grid gap-3 md:grid-cols-3 mt-6">
            {['gad', 'sk'].map((k) => (
              <section key={k} className="bg-brand-surface rounded-2xl shadow-sm p-5">
                <h2 className="text-sm font-semibold flex items-center gap-1.5"><IconShieldCheck size={16} className="text-emerald-600" /> {ROLE[k]} can</h2>
                <ul className="mt-2 space-y-1 text-xs text-brand-ink/70 list-disc pl-4">{data.permissions[k].map((x) => <li key={x}>{x}</li>)}</ul>
              </section>
            ))}
            <section className="bg-brand-surface rounded-2xl shadow-sm p-5">
              <h2 className="text-sm font-semibold flex items-center gap-1.5"><IconLock size={16} className="text-brand-ink/50" /> Neither can see</h2>
              <ul className="mt-2 space-y-1 text-xs text-brand-ink/60 list-disc pl-4">{data.not_allowed.map((x) => <li key={x}>{x}</li>)}</ul>
            </section>
          </div>

          <div className="flex items-center justify-between gap-3 mt-8 mb-3">
            <h2 className="font-display text-lg font-semibold">Personnel ({data.personnel.length})</h2>
            <button type="button" onClick={() => setEditing({ person: null })} className="inline-flex items-center gap-1.5 text-sm font-semibold px-4 py-2 rounded-full bg-brand-primary text-white"><IconUserPlus size={16} /> Add Personnel</button>
          </div>
          {data.personnel.length === 0 ? (
            <p className="text-sm text-brand-ink/50 bg-brand-surface rounded-2xl shadow-sm p-6">No GAD or SK personnel yet.</p>
          ) : (
            <div className="bg-brand-surface rounded-2xl shadow-sm overflow-x-auto">
              <table className="w-full text-sm min-w-[720px]">
                <thead><tr className="text-left text-xs text-brand-ink/50 border-b border-brand-ink/10">
                  <th className="px-5 py-3 font-medium">Name</th><th className="px-5 py-3 font-medium">Role</th><th className="px-5 py-3 font-medium">Status</th><th className="px-5 py-3 font-medium">Added</th><th className="px-5 py-3 font-medium text-right">Actions</th>
                </tr></thead>
                <tbody>
                  {data.personnel.map((p) => {
                    const st = STATUS[p.status] || STATUS.active;
                    return (
                      <tr key={p.user_id} className="border-b border-brand-ink/5 last:border-0">
                        <td className="px-5 py-3"><p className="font-medium">{p.name}</p><p className="text-xs text-brand-ink/50">{p.email}</p></td>
                        <td className="px-5 py-3">{p.role_label}</td>
                        <td className="px-5 py-3"><span className={`text-xs font-medium px-2.5 py-1 rounded-full ${st[1]}`}>{st[0]}</span></td>
                        <td className="px-5 py-3 text-brand-ink/60">{fmt(p.created_at)}</td>
                        <td className="px-5 py-3">
                          <div className="flex justify-end gap-1.5 whitespace-nowrap">
                            <button type="button" onClick={() => setEditing({ person: p })} className="text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/20">Edit</button>
                            {(p.status === 'invited' || p.status === 'invite_expired') && <button type="button" onClick={() => act(p, 'resend-invite')} className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/20"><IconMailForward size={13} /> Resend</button>}
                            {p.status === 'suspended'
                              ? <button type="button" onClick={() => act(p, 'reactivate')} className="text-xs font-medium px-3 py-1.5 rounded-full border border-emerald-300 text-emerald-700">Reactivate</button>
                              : <button type="button" onClick={() => act(p, 'deactivate')} className="text-xs font-medium px-3 py-1.5 rounded-full border border-red-300 text-red-600">Deactivate</button>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-brand-ink/45 mt-3">Only the Super Admin can create or change LGU Administrator accounts. Every account change is recorded in the audit log.</p>
        </>
      )}
      {editing && <PersonForm person={editing.person} onClose={() => setEditing(null)} onSaved={(d, email) => { setEditing(null); if (d.invite) setInvite({ invite: d.invite, email }); else showToast('Personnel updated.'); load(); }} />}
      {invite && <InviteResult invite={invite.invite} email={invite.email} onClose={() => setInvite(null)} />}
    </LguLayout>
  );
}

export default LguPersonnel;
