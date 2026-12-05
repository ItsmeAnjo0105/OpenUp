import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconPencil, IconLoader2, IconX, IconStar, IconInfoCircle } from '@tabler/icons-react';
import { API_URL } from '../config';
import { showToast } from '../utils/toast';

// Super Admin: edit the resident plans (OpenUp Basic / Plus / Premium) --
// name, description, monthly price, AI daily message limit, benefits,
// "Most popular" and availability. Changes show on residents' Subscription
// Plans page right away. A new price applies to new subscriptions and the next
// renewal, never to a month already paid. Basic always stays free.
const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;
const ORDER = ['basic', 'plus', 'premium'];

async function call(path, opts = {}) {
  const res = await fetch(`${API_URL}${path}`, { ...opts, headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function EditModal({ planKey, plan, onClose, onSaved }) {
  const [form, setForm] = useState({
    name: plan.name, description: plan.description || '', price: plan.price,
    unlimited: plan.ai_daily == null, ai: plan.ai_daily ?? 200,
    features: (plan.features || []).join('\n'), is_featured: plan.is_featured, is_active: plan.is_active,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const basic = planKey === 'basic';
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await call(`/admin/resident-plans/${planKey}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: form.name, description: form.description, ...(basic ? {} : { price: Number(form.price), is_active: form.is_active }),
          ai_daily_limit: form.unlimited ? null : Number(form.ai), features: form.features.split('\n').map((x) => x.trim()).filter(Boolean), is_featured: form.is_featured,
        }),
      });
      showToast(`${form.name} updated.`);
      onSaved(r.plans);
    } catch (err) { setError(err.message); setBusy(false); }
  };
  const input = 'w-full rounded-lg border border-brand-ink/15 bg-brand-surface px-3 py-2 text-sm';
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <form onSubmit={save} role="dialog" aria-modal="true" aria-label={`Edit ${plan.name}`} className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-brand-surface p-6 shadow-xl space-y-3">
        <div className="flex items-start justify-between">
          <div><h2 className="font-display text-lg font-semibold">Edit {plan.name}</h2><p className="text-xs text-brand-ink/55">Resident personal plan</p></div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1.5 hover:bg-brand-bg"><IconX size={18} /></button>
        </div>
        <label className="block text-xs font-medium text-brand-ink/60">Plan name<input className={`${input} mt-1`} value={form.name} maxLength={40} onChange={(e) => set('name', e.target.value)} /></label>
        <label className="block text-xs font-medium text-brand-ink/60">Short description<input className={`${input} mt-1`} value={form.description} maxLength={200} onChange={(e) => set('description', e.target.value)} /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-xs font-medium text-brand-ink/60">Price per month (₱)
            <input type="number" min={basic ? 0 : 1} step="1" className={`${input} mt-1`} value={basic ? 0 : form.price} disabled={basic} onChange={(e) => set('price', e.target.value)} />
            {basic && <span className="block mt-1 text-[11px] text-brand-ink/45">Basic always stays free.</span>}
          </label>
          <div className="text-xs font-medium text-brand-ink/60">AI messages per day
            <input type="number" min={1} max={10000} className={`${input} mt-1`} value={form.ai} disabled={form.unlimited} onChange={(e) => set('ai', e.target.value)} />
            <label className="mt-1 flex items-center gap-1.5 text-[11px]"><input type="checkbox" checked={form.unlimited} onChange={(e) => set('unlimited', e.target.checked)} /> Unlimited</label>
          </div>
        </div>
        <label className="block text-xs font-medium text-brand-ink/60">Benefits (one per line)
          <textarea rows={6} className={`${input} mt-1 resize-none`} value={form.features} onChange={(e) => set('features', e.target.value)} />
          <span className="block mt-1 text-[11px] text-brand-ink/45">The AI messages line is added automatically from the limit above. List only benefits that exist in OpenUp.</span>
        </label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_featured} onChange={(e) => set('is_featured', e.target.checked)} /> Show “Most popular” badge (one plan at a time)</label>
        {!basic && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_active} onChange={(e) => set('is_active', e.target.checked)} /> Available for new subscriptions (current members keep it)</label>}
        <p className="flex gap-2 rounded-lg bg-brand-bg/70 px-3 py-2 text-[11px] text-brand-ink/60"><IconInfoCircle size={14} className="shrink-0 mt-px" /> A new price applies to new subscriptions and each member’s next renewal — never to a month already paid. Crisis help stays free on every plan.</p>
        {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-full border border-brand-ink/15 px-4 py-2 text-sm">Cancel</button>
          <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 rounded-full bg-brand-primary px-5 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy && <IconLoader2 size={14} className="animate-spin" />} Save plan</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}

function ResidentPlanEditor() {
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  useEffect(() => {
    let alive = true;
    call('/admin/resident-plans').then((d) => alive && setState(d)).catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, []);
  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!state) return <p className="text-sm text-brand-ink/50">Loading plans…</p>;
  return (
    <div className="mb-5">
      {!state.editable && <p className="mb-2 text-xs text-amber-700">Run db/plan_details.sql to make resident plans editable. Showing the built-in plans.</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        {ORDER.map((k) => {
          const p = state.plans[k];
          return (
            <div key={k} className={`rounded-2xl bg-brand-surface p-4 shadow-sm ${p.is_active ? '' : 'opacity-60'}`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold flex items-center gap-1.5">{p.name}{p.is_featured && <IconStar size={13} className="text-brand-primary" aria-label="Most popular" />}</p>
                  <p className="text-sm text-brand-ink/70">{k === 'basic' ? 'Free' : `${peso(p.price)} / month`} · AI {p.ai_daily == null ? 'unlimited' : `${p.ai_daily}/day`}</p>
                  {!p.is_active && <p className="text-[11px] text-amber-700">Not available for new subscriptions</p>}
                </div>
                <button type="button" disabled={!state.editable} onClick={() => setEditing(k)} className="inline-flex items-center gap-1 rounded-full border border-brand-ink/15 px-3 py-1.5 text-xs font-medium hover:bg-brand-ink/5 disabled:opacity-40"><IconPencil size={13} /> Edit</button>
              </div>
              <p className="mt-2 text-[11px] text-brand-ink/50">{(p.features || []).length} benefits listed</p>
            </div>
          );
        })}
      </div>
      {editing && <EditModal key={editing} planKey={editing} plan={state.plans[editing]} onClose={() => setEditing(null)} onSaved={(plans) => { setState({ ...state, plans }); setEditing(null); }} />}
    </div>
  );
}

export default ResidentPlanEditor;
