import { useState } from 'react';
import { createPortal } from 'react-dom';
import { IconX, IconCheck, IconEye, IconLoader2 } from '@tabler/icons-react';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';
import { LGU_CORE_MODULES } from '../utils/subscriptionStatus';
import { playHover, playClick } from '../utils/sound';

// Super Admin: create or edit a barangay (LGU) plan -- every detail shown on
// the barangay plan cards is editable here, with a live preview. `plan` is
// null for create. Saving never changes existing subscriptions or requests:
// they keep a snapshot of the plan as it was when requested.
const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const pesoFmt = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;

function SubscriptionPlanModal({ plan, onClose, onSaved, sessionRate }) {
  const customModules = Array.isArray(plan?.modules) && plan.modules.length > 0;
  const [form, setForm] = useState({
    name: plan?.name || '',
    description: plan?.description || '',
    price: plan?.price ?? '',
    care_credits: plan?.care_credits ?? '',
    validity_months: plan?.validity_months ?? 12,
    sessions_mode: plan?.sessions_included != null ? 'fixed' : 'auto',
    sessions_included: plan?.sessions_included ?? '',
    is_featured: plan?.is_featured || false,
    badge_label: plan?.badge_label || '',
    features: (plan?.features || []).join('\n'),
    modules_mode: customModules ? 'custom' : 'core',
    modules: (customModules ? plan.modules : LGU_CORE_MODULES).join('\n'),
    suggested_for: plan?.suggested_for || '',
    is_active: plan ? plan.is_active !== false : true,
    is_renewable: plan ? plan.is_renewable !== false : true,
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const setField = (field, value) => setForm((prev) => ({ ...prev, [field]: value }));

  const price = Number(form.price) || 0;
  const creditsN = Number(form.care_credits) || 0;
  const cpc = creditsN > 0 ? price / creditsN : null;
  const rate = sessionRate?.average || null;
  const estimate = rate && creditsN ? Math.floor(creditsN / rate) : null;
  const sessions = form.sessions_mode === 'fixed' && form.sessions_included !== '' ? Number(form.sessions_included) : null;

  const body = () => ({
    name: form.name.trim(),
    description: form.description,
    price: form.price,
    care_credits: form.care_credits,
    validity_months: form.validity_months,
    sessions_included: form.sessions_mode === 'fixed' ? form.sessions_included : null,
    is_featured: form.is_featured,
    badge_label: form.is_featured ? form.badge_label : '',
    features: lines(form.features),
    modules: form.modules_mode === 'custom' ? lines(form.modules) : [],
    suggested_for: form.suggested_for,
    is_active: form.is_active,
    is_renewable: form.is_renewable,
  });

  const submit = async () => {
    setError('');
    setSaving(true);
    try {
      const url = plan ? `${API_URL}/admin/subscription-plans/${plan.plan_id}` : `${API_URL}/admin/subscription-plans`;
      const res = await fetch(url, {
        method: plan ? 'PATCH' : 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify(body()),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || 'Something went wrong. Nothing was saved.'); setSaving(false); return; }
      onSaved(data);
    } catch {
      setError('Could not reach the server. Nothing was saved.');
      setSaving(false);
    }
  };

  const onSubmit = (e) => {
    e.preventDefault();
    if (form.sessions_mode === 'fixed' && form.sessions_included === '') { setError('Enter the total counseling sessions, or choose the automatic estimate.'); return; }
    if (form.modules_mode === 'custom' && lines(form.modules).length === 0) { setError('List at least one module, or use the standard core modules.'); return; }
    setError('');
    const changes = plan ? [
      ['Name', plan.name, form.name.trim()],
      ['Price', pesoFmt(plan.price), pesoFmt(form.price)],
      ['Care Credits', Number(plan.care_credits).toLocaleString(), creditsN.toLocaleString()],
      ['Duration', `${plan.validity_months} mo`, `${form.validity_months} mo`],
      ['Counseling sessions', plan.sessions_included ?? 'Automatic estimate', sessions ?? 'Automatic estimate'],
      ['Status', plan.is_active ? 'Active' : 'Inactive', form.is_active ? 'Active' : 'Inactive'],
    ].filter(([, a, b]) => String(a) !== String(b)).map(([label, a, b]) => ({ label, value: `${a} → ${b}` })) : [
      { label: 'Plan', value: form.name },
      { label: 'Price', value: pesoFmt(form.price) },
      { label: 'Care Credits', value: creditsN.toLocaleString() },
      { label: 'Duration', value: `${form.validity_months} month(s)` },
    ];
    confirmAction({
      title: plan ? 'Update Barangay Plan' : 'Create Barangay Plan',
      message: plan
        ? 'Barangays will see the updated plan right away. Barangays already on this plan, and requests already submitted, keep the terms they signed up with.'
        : 'The new plan will be available for barangays to choose' + (form.is_active ? '.' : ' once you activate it.'),
      details: changes.length ? changes : [{ label: 'Changes', value: 'Descriptions, benefits or settings only' }],
      question: plan ? 'Save the changes to this plan?' : 'Create this plan?',
      cancelLabel: 'Go Back', confirmLabel: plan ? 'Yes, Save Changes' : 'Yes, Create Plan', tone: 'neutral',
      onConfirm: submit,
    });
  };

  const input = 'w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm bg-brand-surface';
  const label = 'text-xs font-medium text-brand-ink/60 block mb-1';
  const modules = form.modules_mode === 'custom' ? lines(form.modules) : LGU_CORE_MODULES;

  return createPortal(
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-3 sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={plan ? `Edit ${plan.name}` : 'New barangay plan'}
        className="bg-brand-surface rounded-2xl shadow-xl w-full max-w-5xl max-h-[94dvh] overflow-y-auto">
        <div className="sticky top-0 z-10 bg-brand-surface flex items-center justify-between px-5 sm:px-6 py-4 border-b border-brand-ink/10">
          <div>
            <p className="font-display text-lg font-semibold">{plan ? `Edit ${plan.name}` : 'New barangay plan'}</p>
            <p className="text-xs text-brand-ink/55">LGU / Barangay subscription plan</p>
          </div>
          <button onClick={onClose} disabled={saving} aria-label="Close" className="p-1.5 rounded-full text-brand-ink/50 hover:bg-brand-ink/5"><IconX size={18} /></button>
        </div>

        <form onSubmit={onSubmit} className="grid lg:grid-cols-[1fr_320px] gap-6 p-5 sm:p-6">
          <div className="space-y-5 min-w-0">
            <fieldset className="space-y-3">
              <legend className="text-[11px] font-semibold uppercase tracking-wide text-brand-ink/45 mb-1">Basics</legend>
              <div>
                <label className={label} htmlFor="pl-name">Plan name</label>
                <input id="pl-name" required maxLength={80} value={form.name} onChange={(e) => setField('name', e.target.value)} className={input} />
              </div>
              <div>
                <label className={label} htmlFor="pl-desc">Description</label>
                <textarea id="pl-desc" rows={2} maxLength={300} value={form.description} onChange={(e) => setField('description', e.target.value)} className={`${input} resize-none`} />
              </div>
              <div>
                <label className={label} htmlFor="pl-sugg">Suggested for (optional)</label>
                <input id="pl-sugg" maxLength={120} value={form.suggested_for} onChange={(e) => setField('suggested_for', e.target.value)}
                  placeholder="e.g. Small barangays with limited consultation needs" className={input} />
              </div>
            </fieldset>

            <fieldset className="space-y-3">
              <legend className="text-[11px] font-semibold uppercase tracking-wide text-brand-ink/45 mb-1">Price, credits &amp; duration</legend>
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className={label} htmlFor="pl-price">Price (₱)</label>
                  <input id="pl-price" type="number" min="1" step="0.01" required value={form.price} onChange={(e) => setField('price', e.target.value)} className={input} />
                </div>
                <div>
                  <label className={label} htmlFor="pl-cc">Total Care Credits</label>
                  <input id="pl-cc" type="number" min="1" step="1" required value={form.care_credits} onChange={(e) => setField('care_credits', e.target.value)} className={input} />
                </div>
                <div>
                  <label className={label} htmlFor="pl-dur">Duration (months)</label>
                  <input id="pl-dur" type="number" min="1" max="60" step="1" required value={form.validity_months} onChange={(e) => setField('validity_months', e.target.value)} className={input} />
                </div>
              </div>
              <p className="text-xs text-brand-ink/60 rounded-lg bg-brand-bg/70 px-3 py-2">
                Cost per Care Credit: <b>{cpc != null ? pesoFmt(cpc) : '—'}</b> <span className="text-brand-ink/45">(price ÷ Care Credits, updates automatically)</span>
              </p>
              <div>
                <span className={label}>Payment type</span>
                <p className="text-sm text-brand-ink/75">One-time payment per term — barangays request each renewal and the admin approves it (no automatic charges).</p>
              </div>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-[11px] font-semibold uppercase tracking-wide text-brand-ink/45 mb-1">Total counseling sessions</legend>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="sess" className="mt-1" checked={form.sessions_mode === 'auto'} onChange={() => setField('sessions_mode', 'auto')} />
                <span>Automatic estimate <span className="block text-xs text-brand-ink/50">
                  Care Credits ÷ average verified psychologist rate{rate ? ` (₱${rate.toLocaleString()} now → ≈ ${estimate?.toLocaleString() ?? '—'} sessions)` : ' (no rates yet)'}
                </span></span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="sess" className="mt-1" checked={form.sessions_mode === 'fixed'} onChange={() => setField('sessions_mode', 'fixed')} />
                <span className="flex-1">Set a fixed number
                  <input type="number" min="0" step="1" aria-label="Total counseling sessions" disabled={form.sessions_mode !== 'fixed'}
                    value={form.sessions_included} onChange={(e) => setField('sessions_included', e.target.value)}
                    placeholder="e.g. 60" className={`${input} mt-1 max-w-40 disabled:opacity-50`} />
                </span>
              </label>
            </fieldset>

            <fieldset className="space-y-3">
              <legend className="text-[11px] font-semibold uppercase tracking-wide text-brand-ink/45 mb-1">Features &amp; modules</legend>
              <div>
                <label className={label} htmlFor="pl-feat">Plan benefits (one per line)</label>
                <textarea id="pl-feat" rows={3} value={form.features} onChange={(e) => setField('features', e.target.value)}
                  placeholder={'e.g. Priority psychologist matching\nQuarterly wellness report'} className={`${input} resize-y`} />
              </div>
              <div>
                <span className={label}>Included modules</span>
                <div className="flex flex-wrap gap-2 mb-2">
                  {[['core', `Standard core modules (${LGU_CORE_MODULES.length})`], ['custom', 'Custom list']].map(([k, l]) => (
                    <button key={k} type="button" onClick={() => setField('modules_mode', k)} aria-pressed={form.modules_mode === k}
                      className={`text-xs font-medium px-3 py-1.5 rounded-full border ${form.modules_mode === k ? 'bg-brand-primary text-white border-brand-primary' : 'border-brand-ink/15 text-brand-ink/70'}`}>{l}</button>
                  ))}
                </div>
                {form.modules_mode === 'custom' ? (
                  <textarea rows={5} aria-label="Modules, one per line" value={form.modules} onChange={(e) => setField('modules', e.target.value)} className={`${input} resize-y`} />
                ) : (
                  <p className="text-xs text-brand-ink/50">{LGU_CORE_MODULES.join(' · ')}</p>
                )}
              </div>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-[11px] font-semibold uppercase tracking-wide text-brand-ink/45 mb-1">Status &amp; renewal</legend>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_active} onChange={(e) => setField('is_active', e.target.checked)} /> Active — barangays can choose this plan</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_renewable} onChange={(e) => setField('is_renewable', e.target.checked)} /> Renewable — a barangay on this plan can request it again</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.is_featured} onChange={(e) => setField('is_featured', e.target.checked)} /> Highlight with a badge</label>
              {form.is_featured && (
                <input maxLength={24} value={form.badge_label} onChange={(e) => setField('badge_label', e.target.value)} placeholder="Most Popular" aria-label="Badge text" className={`${input} max-w-60`} />
              )}
            </fieldset>

            {error && <p role="alert" className="text-sm text-red-700 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
            <p className="text-[11px] text-brand-ink/50">Existing subscriptions, submitted requests, payments and issued Care Credits keep the plan details from when they were made.</p>
          </div>

          {/* Live preview: how barangays will see the card */}
          <aside className="lg:sticky lg:top-20 self-start">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-brand-ink/45 mb-2 flex items-center gap-1"><IconEye size={13} /> Preview for barangays</p>
            <div className={`relative rounded-2xl border bg-brand-surface p-5 ${form.is_featured ? 'border-brand-primary ring-2 ring-brand-primary/20' : 'border-brand-ink/12'} ${form.is_active ? '' : 'opacity-60'}`}>
              {form.is_featured && <span className="absolute -top-2.5 left-5 text-[10px] font-semibold px-2.5 py-1 rounded-full bg-brand-primary text-white">{form.badge_label.trim() || 'Most Popular'}</span>}
              <p className="font-display text-lg font-semibold mt-1 break-words">{form.name || 'Plan name'}</p>
              {form.description && <p className="text-xs text-brand-ink/60 mt-1 break-words">{form.description}</p>}
              <p className="font-display text-2xl font-semibold mt-3">{pesoFmt(price)}</p>
              <p className="text-xs text-brand-ink/50">for {form.validity_months || '—'} month{Number(form.validity_months) === 1 ? '' : 's'} · one-time payment</p>
              <dl className="mt-3 space-y-1 text-xs">
                <div className="flex justify-between gap-2"><dt className="text-brand-ink/55">Care Credits</dt><dd className="font-semibold">{creditsN.toLocaleString()}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-brand-ink/55">Cost per Care Credit</dt><dd className="font-semibold">{cpc != null ? pesoFmt(cpc) : '—'}</dd></div>
                <div className="flex justify-between gap-2"><dt className="text-brand-ink/55">Counseling sessions</dt><dd className="font-semibold">{sessions != null ? sessions.toLocaleString() : estimate != null ? `≈ ${estimate.toLocaleString()} (est.)` : '—'}</dd></div>
              </dl>
              {form.suggested_for && <p className="mt-3 text-[11px] text-brand-ink/60"><b>Suggested for:</b> {form.suggested_for}</p>}
              <ul className="mt-3 space-y-1 text-xs">
                {lines(form.features).map((f) => <li key={f} className="flex gap-1.5"><IconCheck size={14} className="text-emerald-600 shrink-0 mt-px" /> {f}</li>)}
                <li className="flex gap-1.5 text-brand-ink/70"><IconCheck size={14} className="text-emerald-600 shrink-0 mt-px" /> {form.modules_mode === 'custom' ? `${modules.length} LGU module${modules.length === 1 ? '' : 's'} included` : `All ${LGU_CORE_MODULES.length} core LGU modules`}</li>
              </ul>
              {!form.is_active && <p className="mt-3 text-[11px] font-medium text-amber-700">Inactive — hidden from barangays</p>}
              {!form.is_renewable && <p className="mt-1 text-[11px] text-brand-ink/55">Not renewable</p>}
            </div>
            <div className="flex gap-2 mt-4">
              <button type="button" onClick={onClose} disabled={saving} className="interactive flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20">Cancel</button>
              <button type="submit" disabled={saving} onMouseEnter={playHover} onClick={playClick}
                className="interactive flex-1 inline-flex items-center justify-center gap-1.5 text-sm font-medium py-2.5 rounded-full bg-brand-primary text-white disabled:opacity-60">
                {saving && <IconLoader2 size={15} className="animate-spin" />} {saving ? 'Saving…' : plan ? 'Save changes' : 'Create plan'}
              </button>
            </div>
          </aside>
        </form>
      </div>
    </div>,
    document.body,
  );
}

export default SubscriptionPlanModal;
