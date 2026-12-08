import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconCalendarHeart, IconPlus, IconPencil, IconX, IconLoader2, IconUsers, IconMapPin, IconTrash } from '@tabler/icons-react';
import LguLayout from '../components/LguLayout';
import LguTopBar from '../components/LguTopBar';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';
import { showToast } from '../utils/toast';

// Barangay mental wellness programs. The LGU Administrator manages every
// program; GAD personnel manage gender-focused ones and SK personnel
// youth-focused ones (the server enforces this). Participation and outcomes
// are recorded as totals and notes -- never resident names.
const FOCUS = { general: ['General', 'bg-emerald-50 text-emerald-800'], gender: ['Gender (GAD)', 'bg-fuchsia-50 text-fuchsia-800'], youth: ['Youth (SK)', 'bg-sky-50 text-sky-800'] };
const STATUS = { planned: ['Planned', 'bg-amber-50 text-amber-800'], ongoing: ['Ongoing', 'bg-teal-50 text-teal-800'], completed: ['Completed', 'bg-emerald-50 text-emerald-800'], cancelled: ['Cancelled', 'bg-brand-ink/5 text-brand-ink/60'] };
const fmtDay = (d) => (d ? new Date(`${d}T12:00:00+08:00`).toLocaleDateString('en-PH', { dateStyle: 'medium' }) : null);

async function call(path, method, body) {
  const res = await fetch(`${API_URL}${path}`, { method, headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function ProgramForm({ program, focusOptions, onClose, onSaved }) {
  const [form, setForm] = useState({
    title: program?.title || '', description: program?.description || '', focus: program?.focus || focusOptions[0],
    status: program?.status || 'planned', start_date: program?.start_date || '', end_date: program?.end_date || '', venue: program?.venue || '',
    target_participants: program?.target_participants ?? '', actual_participants: program?.actual_participants ?? '', outcome_notes: program?.outcome_notes || '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const input = 'mt-1 w-full rounded-lg border border-brand-ink/15 bg-brand-surface px-3 py-2 text-sm';
  const submit = (e) => {
    e.preventDefault();
    confirmAction({
      title: program ? 'Save Program Changes' : 'Create Program', message: `${form.title || 'This program'} (${FOCUS[form.focus][0]}).`,
      cancelLabel: 'Go Back', confirmLabel: program ? 'Yes, Save' : 'Yes, Create', tone: 'neutral',
      onConfirm: async () => {
        setBusy(true); setError('');
        try { await call(program ? `/lgu/me/programs/${program.program_id}` : '/lgu/me/programs', program ? 'PATCH' : 'POST', form); onSaved(); return undefined; } catch (err) { setError(err.message); setBusy(false); return { error: err.message }; }
      },
    });
  };
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <form onSubmit={submit} role="dialog" aria-modal="true" aria-label={program ? 'Edit program' : 'New program'} className="w-full max-w-xl max-h-[94dvh] overflow-y-auto rounded-2xl bg-brand-surface p-5 sm:p-6 shadow-xl space-y-3">
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-display text-lg font-semibold">{program ? 'Edit program' : 'New wellness program'}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1.5 hover:bg-brand-ink/5"><IconX size={18} /></button>
        </div>
        <label className="block text-xs font-medium text-brand-ink/60">Title<input required minLength={3} maxLength={120} className={input} value={form.title} onChange={set('title')} placeholder="e.g. Youth Stress Management Workshop" /></label>
        <label className="block text-xs font-medium text-brand-ink/60">Description<textarea rows={3} maxLength={1000} className={`${input} resize-none`} value={form.description} onChange={set('description')} /></label>
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="block text-xs font-medium text-brand-ink/60">Focus
            <select className={input} value={form.focus} onChange={set('focus')} disabled={focusOptions.length === 1}>{focusOptions.map((f) => <option key={f} value={f}>{FOCUS[f][0]}</option>)}</select>
          </label>
          <label className="block text-xs font-medium text-brand-ink/60">Status
            <select className={input} value={form.status} onChange={set('status')}>{Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
          </label>
          <label className="block text-xs font-medium text-brand-ink/60">Start date<input type="date" className={input} value={form.start_date} onChange={set('start_date')} /></label>
          <label className="block text-xs font-medium text-brand-ink/60">End date<input type="date" className={input} value={form.end_date} onChange={set('end_date')} /></label>
          <label className="block text-xs font-medium text-brand-ink/60 sm:col-span-2">Venue<input maxLength={160} className={input} value={form.venue} onChange={set('venue')} placeholder="e.g. Barangay Hall" /></label>
          <label className="block text-xs font-medium text-brand-ink/60">Target participants<input type="number" min="0" className={input} value={form.target_participants} onChange={set('target_participants')} /></label>
          <label className="block text-xs font-medium text-brand-ink/60">Actual participants<input type="number" min="0" className={input} value={form.actual_participants} onChange={set('actual_participants')} /></label>
        </div>
        <label className="block text-xs font-medium text-brand-ink/60">Outcomes (totals and observations only — no names)<textarea rows={3} maxLength={2000} className={`${input} resize-none`} value={form.outcome_notes} onChange={set('outcome_notes')} /></label>
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-full border border-brand-ink/15 px-4 py-2 text-sm">Cancel</button>
          <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 rounded-full bg-brand-primary px-5 py-2 text-sm font-semibold text-white disabled:opacity-60">{busy && <IconLoader2 size={14} className="animate-spin" />} {program ? 'Save changes' : 'Create program'}</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

function LguPrograms() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [editing, setEditing] = useState(null); // { program } | { program: null }

  const load = useCallback(() => {
    fetch(`${API_URL}/lgu/me/programs`, { headers: authHeader() })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => (ok ? setData(d) : setError(d.error || 'Could not load programs.')))
      .catch(() => setError('Could not reach the server.'));
  }, []);
  useEffect(() => { load(); }, [load]);

  const focusOptions = data?.can_manage_focus || [];
  const list = (data?.programs || []).filter((p) => filter === 'all' || p.focus === filter);
  const remove = (p) => confirmAction({
    title: 'Delete Program', message: `"${p.title}" will be removed. This cannot be undone.`, cancelLabel: 'Go Back', confirmLabel: 'Yes, Delete', tone: 'destructive',
    onConfirm: async () => { try { await call(`/lgu/me/programs/${p.program_id}`, 'DELETE'); showToast('Program deleted.'); load(); return undefined; } catch (e) { return { error: e.message }; } },
  });

  return (
    <LguLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2"><IconCalendarHeart size={22} className="text-brand-primary" /> Wellness Programs</h1>
          <p className="text-brand-ink/60 text-sm">Plan barangay mental wellness activities and record participation and outcomes.</p>
        </div>
        <LguTopBar />
      </div>
      {error && <p className="text-sm text-red-600 mt-4">{error}</p>}
      {data?.available === false && <p className="text-sm text-amber-700 mt-4">Wellness programs need the db/panel_recommendations.sql migration.</p>}
      {data?.available && (
        <>
          <div className="flex flex-wrap items-center gap-2 mt-6 mb-4">
            {[['all', 'All'], ['general', 'General'], ['gender', 'Gender (GAD)'], ['youth', 'Youth (SK)']].map(([k, l]) => (
              <button key={k} type="button" onClick={() => setFilter(k)} aria-pressed={filter === k}
                className={`text-xs font-medium px-3 py-1.5 rounded-full border ${filter === k ? 'bg-brand-primary text-white border-brand-primary' : 'bg-brand-surface border-brand-ink/15 text-brand-ink/70'}`}>{l}</button>
            ))}
            {focusOptions.length > 0 && (
              <button type="button" onClick={() => setEditing({ program: null })} className="ml-auto inline-flex items-center gap-1.5 text-sm font-semibold px-4 py-2 rounded-full bg-brand-primary text-white"><IconPlus size={15} /> New program</button>
            )}
          </div>
          {list.length === 0 ? (
            <p className="text-sm text-brand-ink/50 bg-brand-surface rounded-2xl shadow-sm p-6">No programs yet.</p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {list.map((p) => (
                <article key={p.program_id} className="bg-brand-surface rounded-2xl shadow-sm p-5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${FOCUS[p.focus][1]}`}>{FOCUS[p.focus][0]}</span>
                    <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${STATUS[p.status][1]}`}>{STATUS[p.status][0]}</span>
                  </div>
                  <h2 className="font-semibold mt-2">{p.title}</h2>
                  {p.description && <p className="text-sm text-brand-ink/65 mt-1 whitespace-pre-wrap">{p.description}</p>}
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-brand-ink/60">
                    {(p.start_date || p.end_date) && <span>{fmtDay(p.start_date) || '—'}{p.end_date ? ` – ${fmtDay(p.end_date)}` : ''}</span>}
                    {p.venue && <span className="inline-flex items-center gap-1"><IconMapPin size={13} /> {p.venue}</span>}
                    <span className="inline-flex items-center gap-1"><IconUsers size={13} /> {p.actual_participants ?? 0}{p.target_participants != null ? ` of ${p.target_participants}` : ''} participants</span>
                  </div>
                  {p.outcome_notes && <p className="text-xs text-brand-ink/60 mt-2"><b className="font-medium">Outcomes:</b> {p.outcome_notes}</p>}
                  {(p.can_edit || data.lgu_role === 'admin') && (
                    <div className="flex gap-2 mt-3">
                      {p.can_edit && <button type="button" onClick={() => setEditing({ program: p })} className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/20"><IconPencil size={13} /> Update</button>}
                      {data.lgu_role === 'admin' && <button type="button" onClick={() => remove(p)} className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-red-300 text-red-600"><IconTrash size={13} /> Delete</button>}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </>
      )}
      {editing && <ProgramForm program={editing.program} focusOptions={editing.program ? (focusOptions.includes(editing.program.focus) ? focusOptions : [editing.program.focus]) : focusOptions} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); showToast('Program saved.'); load(); }} />}
    </LguLayout>
  );
}

export default LguPrograms;
