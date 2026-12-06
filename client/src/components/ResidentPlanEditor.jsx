import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconPencil, IconLoader2, IconX, IconStar, IconInfoCircle, IconEye, IconCheck } from '@tabler/icons-react';
import { API_URL } from '../config';
import { showToast } from '../utils/toast';
import { confirmAction } from '../utils/confirm';

// Super Admin: edit the resident plans (OpenUp Basic / Plus / Premium) --
// name, description, price, duration, payment type (recurring or one-time),
// AI daily message limit, benefits, badge, "Suggested for", "Most popular" and
// availability, with a live preview. Changes show on residents' Subscription
// Plans page right away. A new price or duration applies to new subscriptions
// and the next renewal, never to a period already paid (each payment keeps a
// snapshot of the plan). Basic always stays free.
//
// The three tiers are fixed: upgrades, downgrades, fair upgrade pricing and the
// AI limits are built on the Basic < Plus < Premium order, so tiers are edited
// (or made unavailable), not added or deleted.
const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;
const ORDER = ['basic', 'plus', 'premium'];
const periodLabel = (m) => (Number(m) === 12 ? 'year' : Number(m) === 1 ? 'month' : `${m} months`);
const DURATIONS = [1, 2, 3, 6, 12];

async function call(path, opts = {}) {
  const res = await fetch(`${API_URL}${path}`, { ...opts, headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function EditModal({ planKey, plan, fullEditing, onClose, onSaved }) {
  const [form, setForm] = useState({
    name: plan.name, description: plan.description || '', price: plan.price,
    unlimited: plan.ai_daily == null, ai: plan.ai_daily ?? 200,
    features: (plan.features || []).join('\n'), is_featured: plan.is_featured, is_active: plan.is_active,
    duration_months: plan.duration_months || 1, billing_type: plan.billing_type || 'recurring',
    badge_label: plan.badge_label || '', suggested_for: plan.suggested_for || '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const basic = planKey === 'basic';
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const features = form.features.split('\n').map((x) => x.trim()).filter(Boolean);

  const save = async () => {
    setBusy(true); setError('');
    try {
      const r = await call(`/admin/resident-plans/${planKey}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: form.name, description: form.description,
          ...(basic ? {} : { price: Number(form.price), is_active: form.is_active }),
          ...(fullEditing ? { badge_label: form.badge_label, suggested_for: form.suggested_for, ...(basic ? {} : { duration_months: Number(form.duration_months), billing_type: form.billing_type }) } : {}),
          ai_daily_limit: form.unlimited ? null : Number(form.ai), features, is_featured: form.is_featured,
        }),
      });
      showToast(`${form.name} updated.`);
      onSaved(r.plans);
    } catch (err) { setError(err.message); setBusy(false); }
  };

  const submit = (e) => {
    e.preventDefault();
    const was = (p) => `${basic ? 'Free' : `${peso(p.price)} / ${periodLabel(p.duration_months || 1)}`}`;
    const changes = [
      ['Name', plan.name, form.name],
      ['Price', was(plan), basic ? 'Free' : `${peso(form.price)} / ${periodLabel(form.duration_months)}`],
      ['Payment type', plan.billing_type === 'one_time' ? 'One-time' : 'Recurring', form.billing_type === 'one_time' ? 'One-time' : 'Recurring'],
      ['AI messages', plan.ai_daily == null ? 'Unlimited' : `${plan.ai_daily}/day`, form.unlimited ? 'Unlimited' : `${form.ai}/day`],
      ['Availability', plan.is_active ? 'Available' : 'Unavailable', form.is_active ? 'Available' : 'Unavailable'],
    ].filter(([, a, b]) => String(a) !== String(b)).map(([label, a, b]) => ({ label, value: `${a} → ${b}` }));
    confirmAction({
      title: `Update ${plan.name}`,
      message: 'Residents will see the updated plan right away. Current members keep the period they already paid for; a new price or duration applies to new subscriptions and each member’s next renewal.',
      details: changes.length ? changes : [{ label: 'Changes', value: 'Description, benefits or badge only' }],
      question: 'Save the changes to this plan?',
      cancelLabel: 'Go Back', confirmLabel: 'Yes, Save Changes', tone: 'neutral',
      onConfirm: save,
    });
  };

  const input = 'w-full rounded-lg border border-brand-ink/15 bg-brand-surface px-3 py-2 text-sm';
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3 sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <form onSubmit={submit} role="dialog" aria-modal="true" aria-label={`Edit ${plan.name}`} className="w-full max-w-4xl max-h-[94dvh] overflow-y-auto rounded-2xl bg-brand-surface p-5 sm:p-6 shadow-xl">
        <div className="flex items-start justify-between mb-4">
          <div><h2 className="font-display text-lg font-semibold">Edit {plan.name}</h2><p className="text-xs text-brand-ink/55">Resident personal plan</p></div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1.5 hover:bg-brand-bg"><IconX size={18} /></button>
        </div>
        <div className="grid lg:grid-cols-[1fr_300px] gap-6">
          <div className="space-y-3 min-w-0">
            {!fullEditing && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">Run db/subscription_plan_management.sql in Supabase to also edit duration, payment type, badge and “Suggested for”.</p>}
            <label className="block text-xs font-medium text-brand-ink/60">Plan name<input className={`${input} mt-1`} value={form.name} maxLength={40} onChange={(e) => set('name', e.target.value)} /></label>
            <label className="block text-xs font-medium text-brand-ink/60">Short description<input className={`${input} mt-1`} value={form.description} maxLength={200} onChange={(e) => set('description', e.target.value)} /></label>
            <div className={`grid gap-3 ${basic ? '' : 'sm:grid-cols-3'}`}>
              <label className="block text-xs font-medium text-brand-ink/60">Price (₱)
                <input type="number" min={basic ? 0 : 1} step="1" className={`${input} mt-1`} value={basic ? 0 : form.price} disabled={basic} onChange={(e) => set('price', e.target.value)} />
                {basic && <span className="block mt-1 text-[11px] text-brand-ink/45">Basic always stays free.</span>}
              </label>
              {!basic && <label className="block text-xs font-medium text-brand-ink/60">Duration
                <select className={`${input} mt-1`} value={form.duration_months} disabled={basic || !fullEditing} onChange={(e) => set('duration_months', e.target.value)}>
                  {DURATIONS.map((d) => <option key={d} value={d}>{d === 12 ? '12 months (1 year)' : `${d} month${d === 1 ? '' : 's'}`}</option>)}
                </select>
              </label>}
              {!basic && <label className="block text-xs font-medium text-brand-ink/60">Payment type
                <select className={`${input} mt-1`} value={form.billing_type} disabled={basic || !fullEditing} onChange={(e) => set('billing_type', e.target.value)}>
                  <option value="recurring">Recurring (auto-renews)</option>
                  <option value="one_time">One-time (ends after the period)</option>
                </select>
              </label>}
            </div>
            <div className="text-xs font-medium text-brand-ink/60">AI companion messages per day
              <div className="flex items-center gap-3 mt-1">
                <input type="number" min={1} max={10000} className={`${input} max-w-36`} value={form.ai} disabled={form.unlimited} onChange={(e) => set('ai', e.target.value)} />
                <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={form.unlimited} onChange={(e) => set('unlimited', e.target.checked)} /> Unlimited</label>
              </div>
            </div>
            <label className="block text-xs font-medium text-brand-ink/60">Benefits (one per line)
              <textarea rows={6} className={`${input} mt-1 resize-y`} value={form.features} onChange={(e) => set('features', e.target.value)} />
              <span className="block mt-1 text-[11px] text-brand-ink/45">The AI messages line is added automatically from the limit above. List only benefits that exist in OpenUp.</span>
            </label>
            <div className="grid sm:grid-cols-2 gap-3">
              <label className="block text-xs font-medium text-brand-ink/60">Badge text (featured plan)
                <input className={`${input} mt-1`} value={form.badge_label} maxLength={24} disabled={!fullEditing} placeholder="e.g. Most popular" onChange={(e) => set('badge_label', e.target.value)} />
              </label>
              <label className="block text-xs font-medium text-brand-ink/60">Suggested for (optional)
                <input className={`${input} mt-1`} value={form.suggested_for} maxLength={120} disabled={!fullEditing} placeholder="e.g. Residents who journal daily" onChange={(e) => set('suggested_for', e.target.value)} />
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_featured} onChange={(e) => set('is_featured', e.target.checked)} /> Highlight as the featured plan (one plan at a time)</label>
            {!basic && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_active} onChange={(e) => set('is_active', e.target.checked)} /> Available for new subscriptions (current members keep it)</label>}
            <p className="flex gap-2 rounded-lg bg-brand-bg/70 px-3 py-2 text-[11px] text-brand-ink/60"><IconInfoCircle size={14} className="shrink-0 mt-px" /> A new price or duration applies to new subscriptions and each member’s next renewal — never to a period already paid. Crisis help stays free on every plan.</p>
            {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          </div>

          <aside className="self-start lg:sticky lg:top-0">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-brand-ink/45 mb-2 flex items-center gap-1"><IconEye size={13} /> Preview for residents</p>
            <div className={`relative rounded-2xl border bg-brand-surface p-5 ${form.is_featured ? 'border-brand-primary ring-2 ring-brand-primary/20' : 'border-brand-ink/12'} ${form.is_active || basic ? '' : 'opacity-60'}`}>
              {form.is_featured && <span className="absolute -top-2.5 left-5 text-[10px] font-semibold px-2.5 py-1 rounded-full bg-brand-primary text-white">{form.badge_label.trim() || 'Most popular'}</span>}
              <p className="font-display text-lg font-semibold mt-1 break-words">{form.name || 'Plan name'}</p>
              {form.description && <p className="text-xs text-brand-ink/60 mt-1 break-words">{form.description}</p>}
              <p className="mt-3"><span className="font-display text-3xl font-semibold">{peso(basic ? 0 : form.price)}</span> <span className="text-xs text-brand-ink/50">{basic ? '/ forever' : `/ ${periodLabel(form.duration_months)}`}</span></p>
              {!basic && <p className="text-[11px] text-brand-ink/50">{form.billing_type === 'one_time' ? 'One-time payment, does not renew' : `Renews every ${periodLabel(form.duration_months)} until cancelled`}</p>}
              {form.suggested_for && <p className="mt-2 text-[11px] text-brand-ink/60"><b>Suggested for:</b> {form.suggested_for}</p>}
              <ul className="mt-3 space-y-1 text-xs">
                {[...features, form.unlimited ? 'AI companion: unlimited' : `AI companion: ${form.ai} messages a day`].map((f) => <li key={f} className="flex gap-1.5"><IconCheck size={14} className="text-emerald-600 shrink-0 mt-px" /> {f}</li>)}
              </ul>
              {!basic && !form.is_active && <p className="mt-3 text-[11px] font-medium text-amber-700">Not available for new subscriptions</p>}
            </div>
            <div className="flex justify-end gap-2 pt-4">
              <button type="button" onClick={onClose} disabled={busy} className="rounded-full border border-brand-ink/15 px-4 py-2 text-sm">Cancel</button>
              <button type="submit" disabled={busy} className="inline-flex items-center gap-1.5 rounded-full bg-brand-primary px-5 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy && <IconLoader2 size={14} className="animate-spin" />} Save plan</button>
            </div>
          </aside>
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
      <div className="grid gap-4 sm:grid-cols-3">
        {ORDER.map((k) => {
          const p = state.plans[k];
          return (
            <div key={k} className={`relative rounded-2xl bg-brand-surface p-5 shadow-sm ${p.is_active ? '' : 'opacity-60'} ${p.is_featured ? 'ring-2 ring-brand-primary' : ''}`}>
              {p.is_featured && <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 text-[10px] font-semibold px-2.5 py-1 rounded-full bg-brand-primary text-white whitespace-nowrap">{p.badge_label || 'Most popular'}</span>}
              <div className="flex items-start justify-between gap-2">
                <p className="font-semibold flex items-center gap-1.5 mt-1">{p.name}{p.is_featured && <IconStar size={13} className="text-brand-primary" aria-label="Featured" />}</p>
                <button type="button" disabled={!state.editable} onClick={() => setEditing(k)} className="inline-flex items-center gap-1 rounded-full border border-brand-ink/15 px-3 py-1.5 text-xs font-medium hover:bg-brand-ink/5 disabled:opacity-40"><IconPencil size={13} /> Edit</button>
              </div>
              {p.description && <p className="text-xs text-brand-ink/50 mt-1">{p.description}</p>}
              <p className="text-lg font-semibold mt-2">{k === 'basic' ? 'Free' : peso(p.price)}<span className="text-xs font-normal text-brand-ink/40">{k === 'basic' ? '' : ` / ${periodLabel(p.duration_months || 1)}`}</span></p>
              <dl className="mt-2 space-y-0.5 text-xs">
                {k !== 'basic' && <div className="flex justify-between gap-2"><dt className="text-brand-ink/50">Payment type</dt><dd className="font-medium">{p.billing_type === 'one_time' ? 'One-time' : 'Recurring'}</dd></div>}
                <div className="flex justify-between gap-2"><dt className="text-brand-ink/50">AI messages</dt><dd className="font-medium">{p.ai_daily == null ? 'Unlimited' : `${p.ai_daily} / day`}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-brand-ink/50">Benefits</dt><dd className="font-medium">{(p.features || []).length}</dd></div>
              </dl>
              {p.suggested_for && <p className="text-[11px] text-brand-ink/50 mt-1.5">For: {p.suggested_for}</p>}
              {!p.is_active && <p className="text-[11px] text-amber-700 mt-1">Not available for new subscriptions</p>}
            </div>
          );
        })}
      </div>
      <p className="mt-3 text-[11px] text-brand-ink/50">The three resident tiers are fixed (upgrades, downgrades and fair upgrade pricing follow the Basic → Plus → Premium order), so they are edited or made unavailable rather than added or deleted.</p>
      {editing && <EditModal key={editing} planKey={editing} plan={state.plans[editing]} fullEditing={state.full_editing !== false} onClose={() => setEditing(null)} onSaved={(plans) => { setState({ ...state, plans }); setEditing(null); }} />}
    </div>
  );
}

export default ResidentPlanEditor;
