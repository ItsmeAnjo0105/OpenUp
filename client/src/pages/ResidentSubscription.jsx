import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';
import {
  IconDiamond, IconCheck, IconLoader2, IconSparkles, IconCrown, IconLeaf,
  IconHeartHandshake, IconCreditCard, IconHistory, IconReceipt, IconAlertTriangle, IconBuildingCommunity,
  IconMessageCircle2, IconRefresh, IconShieldCheck,
} from '@tabler/icons-react';
import Layout from '../components/Layout';
import ConfirmDialog from '../components/ConfirmDialog';
import { API_URL } from '../config';
import { showToast } from '../utils/toast';

// Resident personal plans: OpenUp Basic (free), Plus (P99/mo), Premium (P199/mo).
// Premium access starts only after the server confirms payment. Paid plans renew
// monthly until cancelled; cancelling keeps access until the end of the paid month.
// Essentials (crisis help, hotlines, check-ins, coping resources, booking a
// psychologist) are free for everyone, always.

async function api(path, opts = {}) {
  const res = await fetch(`${API_URL}${path}`, { ...opts, headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Something went wrong.'); e.status = res.status; throw e; }
  return data;
}

const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;
const fDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'long' }) : '—');
const fShort = (iso) => (iso ? new Date(iso).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium' }) : '—');

const PLAN_UI = {
  basic: { name: 'OpenUp Basic', tag: 'Free', icon: IconLeaf, price: 0, period: '/ forever', accent: 'border-brand-ink/12', iconTone: 'bg-brand-bg text-brand-primary',
    features: ['Daily emotional check-in', 'Monthly wellness check-in', 'Personal journal', 'Community access', 'Basic wellness resources', 'AI wellness companion (25 messages a day)', 'Your wellness history', 'Crisis help & hotlines, always'] },
  plus: { name: 'OpenUp Plus', tag: 'Most popular', icon: IconSparkles, price: 99, period: '/ month', accent: 'border-brand-primary ring-2 ring-brand-primary/20', iconTone: 'bg-brand-primary text-white',
    features: ['Everything in Basic', 'Advanced wellness trends', 'Personalized wellness plans', 'Journal customization', 'Downloadable wellness reports', 'AI companion: 200 messages a day', 'Custom reminders & goals'] },
  premium: { name: 'OpenUp Premium', tag: 'Most complete', icon: IconCrown, price: 199, period: '/ month', accent: 'border-amber-300', iconTone: 'bg-amber-100 text-amber-700',
    features: ['Everything in Plus', 'Detailed wellness insights', 'Extended progress reports', 'More journaling & reflection tools', 'More personalization', 'AI companion: unlimited', 'Priority technical support'] },
};
const RANK = { basic: 0, plus: 1, premium: 2 };

// "month", "3 months", "year" -- every plan's period comes from the Super Admin's settings.
const per = (m) => (Number(m) === 12 ? 'year' : Number(m) > 1 ? `${m} months` : 'month');
const forPeriod = (m) => (Number(m) === 12 ? '1 year' : `${m || 1} month${Number(m) > 1 ? 's' : ''}`);

// Live plan details from the server (editable by the Super Admin) merged with
// the fixed look (icon, colours) of each tier. The AI line comes from the plan's
// actual daily limit, so it always matches what the companion enforces.
const aiText = (p) => (p.ai_daily == null ? 'Unlimited' : `${p.ai_daily} / day`);
function planViews(serverPlans) {
  const out = {};
  for (const key of ['basic', 'plus', 'premium']) {
    const base = PLAN_UI[key];
    const sp = serverPlans?.[key];
    if (!sp) { out[key] = { ...base, featured: key === 'plus', active: true, ai_daily: { basic: 25, plus: 200, premium: null }[key], months: 1, recurring: true, badge: key === 'plus' ? 'Most popular' : null }; continue; }
    const ai = sp.ai_daily == null ? 'AI companion: unlimited' : `AI companion: ${sp.ai_daily} messages a day`;
    out[key] = {
      ...base, name: sp.name, price: Number(sp.price), description: sp.description || '',
      features: sp.features?.length ? [...sp.features, ai] : base.features,
      featured: Boolean(sp.is_featured), active: sp.is_active !== false, ai_daily: sp.ai_daily,
      months: Number(sp.duration_months) || 1, recurring: sp.billing_type !== 'one_time',
      badge: sp.badge_label || 'Most popular', suggested_for: sp.suggested_for || null,
      period: key === 'basic' ? '/ forever' : `/ ${per(sp.duration_months)}`,
    };
  }
  return out;
}

function compareRows(PV) {
  const keys = ['basic', 'plus', 'premium'];
  const own = (k) => PV[k].features.filter((x) => !/^everything in /i.test(x) && !/^AI companion/i.test(x));
  const effective = {};
  keys.forEach((k, i) => {
    const inherits = i > 0 && PV[k].features.some((x) => /^everything in /i.test(x));
    effective[k] = new Set([...(inherits ? effective[keys[i - 1]] : []), ...own(k)]);
  });
  const rows = [];
  keys.forEach((k) => own(k).forEach((f) => { if (!rows.includes(f)) rows.push(f); }));
  return [
    ['Price', ...keys.map((k) => (k === 'basic' ? 'Free' : `${peso(PV[k].price)} / ${per(PV[k].months)}`))],
    ['AI companion messages', ...keys.map((k) => aiText(PV[k]))],
    ...rows.map((f) => [f, ...keys.map((k) => (effective[k].has(f) ? 1 : 0))]),
    ...(rows.some((r) => /crisis/i.test(r)) ? [] : [['Crisis help, hotlines & booking a psychologist', 1, 1, 1]]),
  ];
}
// Built-in comparison, used only if the plans have no benefit lists.
const COMPARE = [
  ['Daily emotional check-in', 1, 1, 1], ['Monthly wellness assessment', 1, 1, 1], ['Personal journal', 1, 1, 1], ['Community access', 1, 1, 1],
  ['Basic AI companion', '25 / day', '200 / day', 'Unlimited'], ['Basic wellness resources', 1, 1, 1], ['Personal wellness history', 1, 1, 1],
  ['Crisis help, hotlines & booking a psychologist', 1, 1, 1],
  ['Advanced emotion trends', 0, 1, 1], ['Personalized wellness plans', 0, 1, 1], ['Additional journal customization', 0, 1, 1],
  ['Downloadable wellness reports', 0, 1, 1], ['Expanded AI usage', 0, 1, 1], ['Custom reminders and goals', 0, 1, 1],
  ['Detailed wellness insights', 0, 0, 1], ['Extended progress reports', 0, 0, 1], ['Additional reflection tools', 0, 0, 1], ['Priority technical support', 0, 0, 1],
];

const STATUS = {
  basic: { label: 'Free plan', tone: 'bg-brand-bg text-brand-ink/70' },
  active: { label: 'Active', tone: 'bg-emerald-50 text-emerald-800' },
  pending_payment: { label: 'Pending Payment', tone: 'bg-amber-50 text-amber-800' },
  expiring_soon: { label: 'Expiring Soon', tone: 'bg-orange-50 text-orange-800' },
  cancelled: { label: 'Cancelled', tone: 'bg-rose-50 text-rose-700' },
  expired: { label: 'Expired', tone: 'bg-brand-ink/5 text-brand-ink/60' },
};
const EVENT_LABEL = { subscribed: 'Subscribed', upgraded: 'Upgraded', renewed: 'Renewed', cancelled: 'Cancelled (no renewal)', downgrade_scheduled: 'Plan change scheduled', resumed: 'Auto-renewal turned back on', expired: 'Ended — back to Basic', payment_failed: 'Payment failed' };
const KIND_LABEL = { new: 'New subscription', renewal: 'Renewal', upgrade: 'Upgrade (rest of period)' };

function Cell({ v }) {
  if (v === 1) return <IconCheck size={18} className="mx-auto text-emerald-600" aria-label="Included" />;
  if (v === 0) return <span className="text-xs text-brand-ink/35" aria-label="Not included">—</span>;
  return <span className="text-xs font-medium">{v}</span>;
}

function Modal({ children, onClose, label }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-3 sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={label} className="w-full max-w-md rounded-3xl bg-brand-surface shadow-2xl p-6">{children}</div>
    </div>,
    document.body,
  );
}

// Step 1: confirm the plan, price, billing period and auto-renewal.
function ConfirmUpgrade({ plan, current, sub, views, onClose, onConfirmed }) {
  const ui = views[plan];
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isUpgrade = current === 'plus' && plan === 'premium';
  const go = async () => {
    setBusy(true); setError('');
    try { onConfirmed(await api('/resident/subscription/checkout', { method: 'POST', body: JSON.stringify({ plan, accept_terms: true }) })); } catch (e) { setError(e.message); setBusy(false); }
  };
  return (
    <Modal onClose={() => !busy && onClose()} label={`Confirm ${ui.name}`}>
      <div className="flex items-center gap-3">
        <span className={`flex h-11 w-11 items-center justify-center rounded-2xl ${ui.iconTone}`}><ui.icon size={22} /></span>
        <div><h2 className="font-display text-xl font-semibold">{ui.name}</h2><p className="text-sm text-brand-ink/60">{peso(ui.price)} per {per(ui.months)}</p></div>
      </div>
      <div className="mt-4 rounded-2xl bg-brand-bg/70 p-4 text-sm space-y-1.5">
        <p className="flex justify-between"><span className="text-brand-ink/60">Billing</span><span className="font-medium">{ui.recurring ? `Every ${per(ui.months)}, renews automatically` : `One-time payment for ${forPeriod(ui.months)}`}</span></p>
        {isUpgrade
          ? <p className="flex justify-between"><span className="text-brand-ink/60">Today</span><span className="font-medium">Only the difference for the days left</span></p>
          : <p className="flex justify-between"><span className="text-brand-ink/60">Today</span><span className="font-medium">{peso(ui.price)} for {forPeriod(ui.months)}</span></p>}
        {isUpgrade && <p className="flex justify-between"><span className="text-brand-ink/60">From {fShort(sub?.current_period_end)}</span><span className="font-medium">{peso(ui.price)} / {per(ui.months)}</span></p>}
      </div>
      <ul className="mt-4 space-y-1 text-sm text-brand-ink/75">
        {ui.features.slice(1, 5).map((f) => <li key={f} className="flex gap-2"><IconCheck size={16} className="text-emerald-600 shrink-0 mt-0.5" /> {f}</li>)}
      </ul>
      <label className="mt-5 flex items-start gap-2.5 text-sm text-brand-ink/75 cursor-pointer">
        <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#2F5D50]" />
        <span>{ui.recurring
          ? <>I understand {ui.name} renews automatically every {per(ui.months)} for {peso(ui.price)} until I cancel. I can cancel anytime and keep access until the end of the paid period.</>
          : <>I understand {ui.name} is a one-time payment of {peso(ui.price)} for {forPeriod(ui.months)} and does not renew automatically.</>}</span>
      </label>
      {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <div className="mt-5 flex gap-2 justify-end">
        <button type="button" onClick={onClose} disabled={busy} className="rounded-full bg-brand-bg px-5 py-2.5 text-sm font-medium hover:bg-brand-ink/10">Not now</button>
        <button type="button" onClick={go} disabled={!agree || busy} className="inline-flex items-center gap-1.5 rounded-full bg-brand-primary px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary-dark disabled:opacity-45">
          {busy && <IconLoader2 size={15} className="animate-spin" />} Continue to payment
        </button>
      </div>
    </Modal>
  );
}

// Step 2 in demo mode: a clearly-labelled demo checkout (nothing is charged).
function DemoCheckout({ checkout, plan, views, onClose, onDone }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const pay = async (outcome) => {
    setBusy(outcome); setError('');
    try {
      const r = await api(`/resident/subscription/payments/${checkout.payment_id}/demo-pay`, { method: 'POST', body: JSON.stringify({ outcome }) });
      if (r.status === 'failed') { setError(r.error); setBusy(''); return; }
      onDone();
    } catch (e) { setError(e.message); setBusy(''); }
  };
  return (
    <Modal onClose={() => !busy && onClose()} label="Payment">
      <h2 className="font-display text-xl font-semibold">Payment</h2>
      <p className="text-sm text-brand-ink/60 mt-1">{views[plan].name} · {checkout.kind === 'upgrade' ? 'upgrade for the rest of this period' : forPeriod(views[plan].months)}</p>
      <p className="mt-4 font-display text-3xl font-semibold">{peso(checkout.amount)}</p>
      {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <div className="mt-5 grid gap-2">
        <button type="button" onClick={() => pay('success')} disabled={!!busy} className="inline-flex items-center justify-center gap-1.5 rounded-full bg-brand-primary px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary-dark disabled:opacity-50">
          {busy === 'success' ? <IconLoader2 size={15} className="animate-spin" /> : <IconCreditCard size={16} />} Pay {peso(checkout.amount)}
        </button>
        <button type="button" onClick={onClose} disabled={!!busy} className="text-sm text-brand-ink/55 hover:text-brand-ink py-1.5">Cancel</button>
      </div>
    </Modal>
  );
}

// Shown inside Settings (embedded) -- the old /resident/subscription address
// opens that Settings section too, including PayMongo returns (?payment=).
function ResidentSubscription({ embedded = false }) {
  const Shell = embedded ? Fragment : Layout;
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [upgrade, setUpgrade] = useState(null);     // plan being confirmed
  const [checkout, setCheckout] = useState(null);   // { payment_id, amount, kind, plan }
  const [dialog, setDialog] = useState(null);
  const [params, setParams] = useSearchParams();
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const PV = useMemo(() => planViews(data?.plans), [data]);

  useEffect(() => {
    let alive = true;
    api('/resident/subscription').then((d) => { if (alive) { setData(d); setError(''); } }).catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [tick]);

  // Back from PayMongo: ask the server (which asks PayMongo) whether it was paid.
  useEffect(() => {
    const pid = params.get('payment');
    if (!pid) return;
    const cancelled = params.get('cancelled');
    setParams((p) => { const n = new URLSearchParams(p); n.delete('payment'); n.delete('cancelled'); return n; }, { replace: true });
    if (cancelled) { showToast('Payment was not completed. You were not charged or upgraded.', 'error'); return; }
    api(`/resident/subscription/payments/${pid}/sync`).then((r) => {
      showToast(r.status === 'paid' ? 'Payment confirmed. Your membership is active.' : 'We have not received the payment yet.', r.status === 'paid' ? 'success' : 'error');
      refresh();
    }).catch((e) => showToast(e.message, 'error'));
  }, [params, setParams, refresh]);

  const startCheckout = (c) => {
    const plan = upgrade;
    setUpgrade(null);
    if (c.checkout_url) { window.location.href = c.checkout_url; return; }
    setCheckout({ ...c, plan });
  };
  const paid = () => {
    const name = PV[checkout.plan].name;
    setCheckout(null);
    showToast(`Congratulations! Your ${name} membership is now active. Enjoy your additional wellness features!`);
    refresh();
  };

  const change = (to) => {
    const sub = data.subscription;
    const cur = PV[data.plan].name;
    setDialog({
      title: to === 'basic' ? `Cancel ${cur}?` : 'Switch to OpenUp Plus?',
      message: to === 'basic'
        ? `Your membership will not renew. You keep ${cur} features until ${fDate(sub.current_period_end)}, then move to OpenUp Basic. Your journals, check-ins and all other records stay safe.`
        : `You keep OpenUp Premium until ${fDate(sub.current_period_end)}. After that your plan becomes ${PV.plus.name} at ${peso(PV.plus.price)} / ${per(PV.plus.months)}.`,
      confirmLabel: to === 'basic' ? 'Cancel membership' : 'Switch at end of period',
      cancelLabel: 'Keep my plan',
      tone: to === 'basic' ? 'warning' : 'neutral',
      successMessage: to === 'basic' ? 'Your membership will not renew.' : 'Plan change scheduled.',
      onConfirm: async () => { await api('/resident/subscription/change', { method: 'POST', body: JSON.stringify({ to, confirm: true }) }); refresh(); },
    });
  };
  const resume = async () => {
    try { await api('/resident/subscription/resume', { method: 'POST' }); showToast('Monthly auto-renewal is on again.'); refresh(); } catch (e) { showToast(e.message, 'error'); }
  };
  const payPending = async () => {
    try {
      const r = await api(`/resident/subscription/payments/${data.pending_payment.payment_id}/checkout`, { method: 'POST' });
      if (r.checkout_url) { window.location.href = r.checkout_url; return; }
      setCheckout({ ...r, kind: data.pending_payment.kind, plan: data.pending_payment.plan });
    } catch (e) { showToast(e.message, 'error'); }
  };
  const cancelPending = async () => {
    try { await api('/resident/subscription/cancel-pending', { method: 'POST' }); showToast('Checkout cancelled. Nothing was charged.'); refresh(); } catch (e) { showToast(e.message, 'error'); }
  };

  const plan = data?.plan || 'basic';
  const sub = data?.subscription;
  const status = data?.status || 'basic';

  return (
    <Shell>
      <div className={embedded ? "space-y-6" : "max-w-6xl mx-auto space-y-6"}>
        <div className="text-center max-w-2xl mx-auto">
          <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-primary/10 text-brand-primary"><IconDiamond size={24} /></span>
          <h1 className="font-display text-3xl font-semibold mt-3">Choose Your OpenUp Plan</h1>
          <p className="text-brand-ink/60 mt-1">Find the right tools to support your mental wellness journey.</p>
        </div>

        {error && <p role="alert" className="mx-auto max-w-3xl rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
        {!data && !error && <p className="text-center text-sm text-brand-ink/50"><IconLoader2 size={16} className="inline animate-spin" /> Loading your plan…</p>}
        {data?.available === false && <p className="mx-auto max-w-3xl rounded-2xl bg-amber-50 px-4 py-3 text-center text-sm text-amber-800">Subscriptions are being set up. Please check back soon.</p>}

        {data?.available && (
          <>
            {/* Your plan */}
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="lg:col-span-2 bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-brand-ink/45">Your personal plan</p>
                    <p className="font-display text-2xl font-semibold mt-1">{PV[plan].name}</p>
                  </div>
                  <span className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS[status]?.tone}`}>{STATUS[status]?.label}</span>
                </div>
                <div className="mt-4 grid gap-3 sm:grid-cols-3 text-sm">
                  <div className="rounded-xl bg-brand-bg/70 p-3"><p className="text-xs text-brand-ink/50">Price</p><p className="font-semibold mt-0.5">{plan === 'basic' ? 'Free' : `${peso(sub?.price ?? PV[plan].price)} / ${per(PV[plan].months)}`}</p></div>
                  <div className="rounded-xl bg-brand-bg/70 p-3">
                    <p className="text-xs text-brand-ink/50">{sub?.cancel_at_period_end ? 'Access until' : plan !== 'basic' ? 'Next billing date' : 'Renewal'}</p>
                    <p className="font-semibold mt-0.5">{plan === 'basic' ? '—' : sub?.cancel_at_period_end ? fDate(sub.current_period_end) : fDate(sub?.next_billing_date || sub?.current_period_end)}</p>
                  </div>
                  <div className="rounded-xl bg-brand-bg/70 p-3"><p className="text-xs text-brand-ink/50">Auto-renewal</p><p className="font-semibold mt-0.5">{plan === 'basic' ? '—' : sub?.auto_renew && !sub?.cancel_at_period_end ? `On (every ${per(PV[plan].months)})` : PV[plan].recurring ? 'Off' : 'Off (one-time plan)'}</p></div>
                </div>

                {sub?.pending_plan && <p className="mt-3 text-sm text-brand-ink/70">Changes to <b>OpenUp Plus</b> on {fDate(sub.current_period_end)}.</p>}
                {status === 'pending_payment' && data.pending_payment && (
                  <div className="mt-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
                    <p className="font-medium flex items-center gap-1.5"><IconAlertTriangle size={16} /> {data.pending_payment.kind === 'renewal' ? `Renewal of ${peso(data.pending_payment.amount)} is due${sub?.grace_until ? ` by ${fDate(sub.grace_until)}` : ''}.` : `Payment of ${peso(data.pending_payment.amount)} is not completed yet.`}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="button" onClick={payPending} className="rounded-full bg-brand-primary px-4 py-2 text-xs font-semibold text-white">Complete payment</button>
                      {data.pending_payment.kind !== 'renewal' && <button type="button" onClick={cancelPending} className="rounded-full border border-amber-300 px-4 py-2 text-xs font-medium">Cancel checkout</button>}
                    </div>
                  </div>
                )}
                {(status === 'cancelled' || status === 'expiring_soon') && (
                  <div className="mt-4 rounded-xl bg-rose-50 p-4 text-sm text-rose-900">
                    <p>Your {PV[plan].name} subscription will expire on {fDate(sub.current_period_end)}. You can renew to continue enjoying your premium features.</p>
                    {PV[plan].recurring && <button type="button" onClick={resume} className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-brand-primary px-4 py-2 text-xs font-semibold text-white"><IconRefresh size={14} /> Keep my membership</button>}
                  </div>
                )}
                {status === 'expired' && <p className="mt-4 rounded-xl bg-brand-bg/70 p-4 text-sm">Your premium membership has expired. You are now using OpenUp Basic. Your personal wellness records remain safe.</p>}

                {plan !== 'basic' && status === 'active' && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {plan === 'premium' && !sub?.pending_plan && <button type="button" onClick={() => change('plus')} className="rounded-full border border-brand-ink/15 px-4 py-2 text-xs font-medium hover:bg-brand-ink/5">Switch to Plus</button>}
                    {sub?.pending_plan && <button type="button" onClick={resume} className="rounded-full border border-brand-ink/15 px-4 py-2 text-xs font-medium hover:bg-brand-ink/5">Stay on Premium</button>}
                    <button type="button" onClick={() => change('basic')} className="rounded-full border border-rose-200 px-4 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50">Cancel membership</button>
                  </div>
                )}
              </div>

              <div className="space-y-4">
                <div className="bg-brand-surface rounded-2xl shadow-sm p-5">
                  <p className="font-medium flex items-center gap-2 text-sm"><IconBuildingCommunity size={18} className="text-brand-primary" /> Barangay-sponsored benefits</p>
                  <p className="font-display text-2xl font-semibold mt-2">{data.barangay_benefits.available_care_credits}</p>
                  <p className="text-xs text-brand-ink/55">Care Credits available for consultations</p>
                  <p className="text-xs text-brand-ink/55 mt-2">Funded by your barangay and separate from your personal plan. Changing or ending your plan never affects them, and you are never charged twice for a covered session.</p>
                </div>
                <div className="bg-brand-surface rounded-2xl shadow-sm p-5">
                  <p className="font-medium flex items-center gap-2 text-sm"><IconMessageCircle2 size={18} className="text-brand-primary" /> AI companion today</p>
                  <p className="font-display text-2xl font-semibold mt-2">{data.ai.limit == null ? 'Unlimited' : `${Math.min(data.ai.used_today, data.ai.limit)} / ${data.ai.limit}`}</p>
                  <p className="text-xs text-brand-ink/55">{data.ai.limit == null ? 'No daily limit on Premium.' : 'Messages reset at midnight.'} Crisis support is never limited.</p>
                </div>
              </div>
            </div>

            {/* Plan cards */}
            <div className="grid gap-4 md:grid-cols-3">
              {['basic', 'plus', 'premium'].map((key) => {
                const ui = PV[key];
                const isCurrent = plan === key;
                const higher = RANK[key] > RANK[plan];
                return (
                  <div key={key} className={`relative flex flex-col rounded-3xl border bg-brand-surface p-6 shadow-sm ${isCurrent ? 'ring-2 ring-emerald-400/40 border-emerald-300' : ui.accent}`}>
                    {ui.featured && !isCurrent && <span className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-brand-primary px-3 py-1 text-[11px] font-semibold text-white whitespace-nowrap">{ui.badge}</span>}
                    <div className="flex items-center gap-3">
                      <span className={`flex h-10 w-10 items-center justify-center rounded-2xl ${ui.iconTone}`}><ui.icon size={20} /></span>
                      <p className="font-semibold">{ui.name}</p>
                    </div>
                    {ui.description && <p className="mt-3 text-xs text-brand-ink/60">{ui.description}</p>}
                    <p className="mt-4"><span className="font-display text-4xl font-semibold">{peso(ui.price)}</span> <span className="text-sm text-brand-ink/50">{ui.period}</span></p>
                    {key !== 'basic' && <p className="text-[11px] text-brand-ink/50 mt-0.5">{ui.recurring ? 'Renews automatically · cancel anytime' : 'One-time payment · no auto-renewal'}</p>}
                    {ui.suggested_for && <p className="mt-2 text-xs text-brand-ink/60"><b className="font-medium">Suggested for:</b> {ui.suggested_for}</p>}
                    <ul className="mt-5 space-y-2 text-sm flex-1">
                      {ui.features.map((f) => <li key={f} className="flex gap-2"><IconCheck size={17} className="text-emerald-600 shrink-0 mt-0.5" /> {f}</li>)}
                    </ul>
                    <div className="mt-6">
                      {isCurrent ? (
                        <span className="flex w-full items-center justify-center gap-1.5 rounded-full bg-emerald-50 py-2.5 text-sm font-semibold text-emerald-800"><IconCheck size={16} /> Current Plan</span>
                      ) : higher && !ui.active ? (
                        <span className="flex w-full items-center justify-center rounded-full bg-brand-bg py-2.5 text-sm font-medium text-brand-ink/55">Not available right now</span>
                      ) : higher ? (
                        <button type="button" disabled={status === 'pending_payment'} onClick={() => setUpgrade(key)}
                          className={`w-full rounded-full py-2.5 text-sm font-semibold text-white disabled:opacity-45 ${key === 'premium' ? 'bg-amber-600 hover:bg-amber-700' : 'bg-brand-primary hover:bg-brand-primary-dark'}`}>
                          Upgrade to {key === 'plus' ? 'Plus' : 'Premium'}
                        </button>
                      ) : (
                        <button type="button" disabled={status !== 'active' || (key === 'plus' && !!sub?.pending_plan) || (key === 'basic' && sub?.cancel_at_period_end)} onClick={() => change(key)}
                          className="w-full rounded-full border border-brand-ink/15 py-2.5 text-sm font-medium hover:bg-brand-ink/5 disabled:opacity-45">
                          {key === 'basic' ? 'Switch to Basic' : 'Switch to Plus'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <p className="flex items-start justify-center gap-2 text-center text-sm text-brand-ink/65 max-w-2xl mx-auto">
              <IconHeartHandshake size={18} className="shrink-0 text-brand-primary mt-0.5" />
              Crisis help, hotlines, daily check-ins, coping resources and booking a psychologist are free for everyone — always, on every plan.
            </p>

            {/* Comparison */}
            <div className="bg-brand-surface rounded-2xl shadow-sm overflow-hidden">
              <p className="px-5 pt-5 font-display text-lg font-semibold">Compare plans</p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm mt-3">
                  <thead>
                    <tr className="border-b border-brand-ink/10 text-xs uppercase tracking-wide text-brand-ink/50">
                      <th className="sticky left-0 bg-brand-surface px-5 py-3 text-left font-semibold">Feature</th>
                      {['basic', 'plus', 'premium'].map((k) => PV[k].name.replace(/^OpenUp /, '')).map((h, i) => <th key={`${h}-${i}`} className={`px-4 py-3 text-center font-semibold ${['basic', 'plus', 'premium'][i] === plan ? 'text-brand-primary' : ''}`}>{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {(data.plans?.plus?.features?.length ? compareRows(PV) : COMPARE).map(([f, a, b, c]) => (
                      <tr key={f} className="border-b border-brand-ink/[0.06] last:border-0">
                        <td className="sticky left-0 bg-brand-surface px-5 py-2.5">{f}</td>
                        <td className="px-4 py-2.5 text-center"><Cell v={f === 'Basic AI companion' ? aiText(PV.basic) : a} /></td>
                        <td className="px-4 py-2.5 text-center bg-brand-primary/[0.03]"><Cell v={f === 'Basic AI companion' ? aiText(PV.plus) : b} /></td>
                        <td className="px-4 py-2.5 text-center"><Cell v={f === 'Basic AI companion' ? aiText(PV.premium) : c} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* History */}
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="bg-brand-surface rounded-2xl shadow-sm p-5">
                <p className="font-medium flex items-center gap-2"><IconReceipt size={18} className="text-brand-primary" /> Payment history</p>
                {data.payments.length === 0 ? <p className="mt-3 text-sm text-brand-ink/50">No payments yet.</p> : (
                  <ul className="mt-3 divide-y divide-brand-ink/[0.07]">
                    {data.payments.map((p) => (
                      <li key={p.payment_id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span>
                          <span className="font-medium">{PV[p.plan].name}</span> · {KIND_LABEL[p.kind]}
                          <span className="block text-xs text-brand-ink/50">{fShort(p.paid_at || p.created_at)}{p.reference ? ` · ${p.reference}` : ''}{p.failure_reason ? ` · ${p.failure_reason}` : ''}</span>
                        </span>
                        <span className="text-right">
                          <span className="font-semibold tabular-nums">{peso(p.amount)}</span>
                          <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-medium ${p.status === 'paid' ? 'bg-emerald-50 text-emerald-800' : p.status === 'pending' ? 'bg-amber-50 text-amber-800' : 'bg-brand-ink/5 text-brand-ink/55'}`}>{p.status}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="bg-brand-surface rounded-2xl shadow-sm p-5">
                <p className="font-medium flex items-center gap-2"><IconHistory size={18} className="text-brand-primary" /> Subscription history</p>
                {data.events.length === 0 ? <p className="mt-3 text-sm text-brand-ink/50">You’re on OpenUp Basic. Nothing to show yet.</p> : (
                  <ol className="mt-3 space-y-3">
                    {data.events.map((e, i) => (
                      <li key={i} className="text-sm">
                        <p className="font-medium">{EVENT_LABEL[e.event] || e.event}{e.to_plan && e.to_plan !== 'basic' ? ` · ${PV[e.to_plan]?.name}` : ''}</p>
                        <p className="text-xs text-brand-ink/50">{fShort(e.created_at)}{e.note ? ` · ${e.note}` : ''}</p>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>

            <p className="flex items-center justify-center gap-2 text-xs text-brand-ink/50 text-center">
              <IconShieldCheck size={15} /> Payments are confirmed by the server before any feature is unlocked. Cancel anytime; you keep access until the end of the paid period. See <Link to="/terms" className="underline">Terms</Link>.
            </p>
          </>
        )}
      </div>

      {upgrade && <ConfirmUpgrade plan={upgrade} current={plan} sub={sub} views={PV} onClose={() => setUpgrade(null)} onConfirmed={startCheckout} />}
      {checkout && <DemoCheckout checkout={checkout} plan={checkout.plan} views={PV} onClose={() => { setCheckout(null); refresh(); }} onDone={paid} />}
      <ConfirmDialog dialog={dialog} onClose={() => setDialog(null)} />
    </Shell>
  );
}

export default ResidentSubscription;
