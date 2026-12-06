import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  IconCreditCard, IconStar, IconHistory, IconCalendarEvent, IconCircleCheck, IconX, IconAlertTriangle, IconCheck,
  IconLeaf, IconSparkles, IconBuildingCommunity, IconCrown, IconHeartHandshake, IconChevronRight, IconShieldCheck,
} from '@tabler/icons-react';
import LguLayout from '../components/LguLayout';
import LguTopBar from '../components/LguTopBar';
import ExportReportButton from '../components/ExportReportButton';
import { buildSubscription } from '../utils/lguReports';
import ConfirmDialog from '../components/ConfirmDialog';
import PlanRequestModal from '../components/subscription/PlanRequestModal';
import RequestDetailModal from '../components/subscription/RequestDetailModal';
import { API_URL, authHeader } from '../config';
import { playHover, playClick } from '../utils/sound';
import {
  SUBSCRIPTION_STATUS_META, REQUEST_STATUS_META, PAYMENT_STATUS_LABEL, HISTORY_LABEL,
  peso, credits, fmtDate, fmtShortDate, activationText, LGU_CORE_MODULES, costPerCredit, bestValuePlanId, planModules, sessionsText,
} from '../utils/subscriptionStatus';

const SUBMITTED_MESSAGE = 'Your subscription renewal request has been successfully submitted. Your current subscription will remain active while the Admin reviews your request.';
const CANCEL_MESSAGE = 'Are you sure you want to cancel your upcoming subscription request? Your current active subscription will remain unchanged.';

async function getJson(url) {
  const res = await fetch(`${API_URL}${url}`, { headers: authHeader() });
  const data = await res.json().catch(() => ({ error: res.status === 404 ? 'The server is running an older version. Restart the backend.' : 'Unexpected server response.' }));
  return { ok: res.ok, data };
}

// Barangay > Subscription. Manual renewal with admin approval: choosing a
// plan only ever submits a request; activation, Care Credits and expiry are
// handled server-side (see the subscription lifecycle in server/index.js).
function LguSubscription() {
  const [subscription, setSubscription] = useState(null);
  const [plans, setPlans] = useState([]);
  const [requests, setRequests] = useState([]);
  const [history, setHistory] = useState([]);
  const [issuances, setIssuances] = useState([]);
  const [error, setError] = useState('');
  const [toast, setToast] = useState(null);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [selectedPlanId, setSelectedPlanId] = useState(null);
  const [planModal, setPlanModal] = useState(null);
  const [detailRequestId, setDetailRequestId] = useState(null);
  const [showLog, setShowLog] = useState(false);

  const load = useCallback(() => {
    Promise.all([
      getJson('/lgu/me/subscription'),
      getJson('/lgu/me/subscription-plans'),
      getJson('/lgu/me/subscription/requests'),
      getJson('/lgu/me/subscription/history'),
      getJson('/lgu/me/subscription/credit-issuances'),
    ]).then(([subRes, planRes, reqRes, histRes, issRes]) => {
      if (!subRes.ok) { setError(subRes.data?.error || 'Could not load your subscription.'); return; }
      setError('');
      setSubscription(subRes.data);
      if (Array.isArray(planRes.data)) setPlans(planRes.data);
      if (Array.isArray(reqRes.data)) setRequests(reqRes.data);
      if (Array.isArray(histRes.data)) setHistory(histRes.data);
      if (Array.isArray(issRes.data)) setIssuances(issRes.data);
    }).catch(() => setError('Could not reach the server.'));
  }, []);

  useEffect(load, [load]);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), toast.tone === 'error' ? 8000 : 7000);
    return () => clearTimeout(t);
  }, [toast]);

  const upcoming = subscription?.upcoming || null;
  const detailRequest = useMemo(() => requests.find((r) => r.request_id === detailRequestId) || null, [requests, detailRequestId]);
  const issuanceByRequest = useMemo(() => new Map(issuances.map((i) => [i.request_id, i])), [issuances]);

  const submitRequest = async (plan) => {
    try {
      const res = await fetch(`${API_URL}/lgu/me/subscription/requests`, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan_id: plan.plan_id, confirm: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return data.error || 'Could not submit your request.';
      setPlanModal(null);
      setToast({ tone: 'success', text: SUBMITTED_MESSAGE });
      load();
      return null;
    } catch {
      return 'Could not reach the server.';
    }
  };

  const cancelRequest = (request) => {
    playClick();
    setConfirmDialog({
      title: 'Cancel Renewal Request?',
      message: CANCEL_MESSAGE,
      cancelLabel: 'Keep Request',
      confirmLabel: 'Yes, Cancel Request',
      destructive: true,
      onConfirm: async () => {
        try {
          const res = await fetch(`${API_URL}/lgu/me/subscription/requests/${request.request_id}/cancel`, {
            method: 'POST',
            headers: { ...authHeader(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ confirm: true }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) { setToast({ tone: 'error', text: data.error || 'Could not cancel the request.' }); return; }
          setToast({ tone: 'success', text: 'Your upcoming subscription request was cancelled. Your current subscription is unchanged.' });
          load();
        } catch {
          setToast({ tone: 'error', text: 'Could not reach the server.' });
        }
      },
    });
  };

  const sub = subscription;
  const statusMeta = SUBSCRIPTION_STATUS_META[sub?.display_status] || SUBSCRIPTION_STATUS_META.none;
  const pctLeft = sub?.days_remaining != null && sub?.term_days ? Math.min(100, Math.round((sub.days_remaining / sub.term_days) * 100)) : 0;
  const running = sub?.status === 'active';
  // Cheapest to most expensive, so the tiers read left to right.
  const sortedPlans = [...plans].sort((a, b) => Number(a.price) - Number(b.price));
  const allFeatures = [...new Set(sortedPlans.flatMap((p) => p.features || []))];
  // Modules can differ per plan (set by the Super Admin); default is the core list.
  const sameModules = sortedPlans.every((p) => planModules(p).join('|') === LGU_CORE_MODULES.join('|'));
  const allModules = [...new Set(sortedPlans.flatMap((p) => planModules(p)))];
  const bestValueId = bestValuePlanId(sortedPlans);

  return (
    <LguLayout>
      <div className="flex flex-wrap items-start justify-between gap-4 mb-1">
        <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
          <IconCreditCard size={22} className="text-brand-primary" /> Subscription
        </h1>
        <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
          <ExportReportButton reportName="Subscription Report" auditKey="lgu-subscription" periods={['month', 'year', 'custom']} build={buildSubscription} />
          <LguTopBar />
        </div>
      </div>

      {toast && (
        <div role="status" className={`fixed top-5 left-1/2 -translate-x-1/2 z-70 flex items-start gap-2 text-white text-sm font-medium pl-4 pr-2 py-2.5 rounded-2xl shadow-lg max-w-[min(36rem,calc(100vw-2rem))] ${
          toast.tone === 'error' ? 'bg-red-600' : 'bg-brand-primary'
        }`}>
          {toast.tone === 'error' ? <IconAlertTriangle size={17} className="shrink-0 mt-0.5" /> : <IconCircleCheck size={17} className="shrink-0 mt-0.5" />}
          <span>{toast.text}</span>
          <button onClick={() => setToast(null)} className="p-1 rounded-full hover:bg-white/15 shrink-0" aria-label="Dismiss"><IconX size={14} /></button>
        </div>
      )}

      <div className="max-w-6xl mx-auto space-y-6 mt-4">
        <div className="text-center max-w-2xl mx-auto">
          <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-primary/10 text-brand-primary"><IconBuildingCommunity size={24} /></span>
          <h2 className="font-display text-3xl font-semibold mt-3">Choose Your Barangay Plan</h2>
          <p className="text-brand-ink/60 mt-1">Plans include Care Credits your barangay gives residents for counseling. Renewals are requested here and approved by the OpenUp admin — nothing renews or charges automatically.</p>
        </div>

        {error && <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
        {subscription?.setup_error && <p className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700">{subscription.setup_error}</p>}
        {!sub && !error && <p className="text-center text-sm text-brand-ink/50">Loading your subscription…</p>}

        {/* ---------------- Your plan + side cards ---------------- */}
        {sub && (
          <div className="grid gap-4 lg:grid-cols-3">
            <section className="lg:col-span-2 bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-brand-ink/45">Your barangay’s plan</p>
                  <p className="font-display text-2xl font-semibold mt-1">{sub.plan_name || 'No plan yet'}</p>
                </div>
                <span className={`text-xs font-semibold px-3 py-1 rounded-full ${statusMeta.badge}`}>{statusMeta.label}</span>
              </div>

              {sub.plan_name ? (
                <>
                  <div className="mt-4 grid gap-3 grid-cols-2 sm:grid-cols-4 text-sm">
                    <Tile label="Price" value={peso(sub.price)} />
                    <Tile label="Started" value={fmtDate(sub.started_at)} />
                    <Tile label="Expires" value={fmtDate(sub.expires_at)} />
                    <Tile label="Days left" value={running ? `${sub.days_remaining}` : '—'} />
                  </div>
                  {running && (
                    <div className="mt-4">
                      <div className="flex justify-between text-xs text-brand-ink/55 mb-1">
                        <span>{sub.days_remaining} of {sub.term_days} days left</span>
                        <span>Expires {fmtShortDate(sub.expires_at)}</span>
                      </div>
                      <div className="h-2 bg-brand-ink/10 rounded-full overflow-hidden" role="progressbar" aria-valuenow={pctLeft} aria-valuemin={0} aria-valuemax={100}>
                        <div className={`h-full rounded-full ${statusMeta.bar}`} style={{ width: `${pctLeft}%` }} />
                      </div>
                    </div>
                  )}
                  {sub.display_status === 'expiring_soon' && (
                    <Notice tone="orange">
                      Your subscription expires in {sub.days_remaining} day{sub.days_remaining === 1 ? '' : 's'}. Choose a plan below to submit your renewal request.
                    </Notice>
                  )}
                  {sub.status === 'expired' && (
                    <Notice tone="gray">
                      This subscription expired on {fmtDate(sub.expires_at)}. New budget funding and Care Credit issuance are paused until a new
                      subscription is approved, paid and activated. Your records, residents and previously issued Care Credits are kept.
                    </Notice>
                  )}
                  {sub.status === 'cancelled' && <Notice tone="red">This subscription was cancelled. Choose a plan below to request a new one.</Notice>}
                </>
              ) : (
                <p className="mt-3 text-sm text-brand-ink/55">No subscription yet — choose a plan below to submit your first request.</p>
              )}
            </section>

            <div className="space-y-4">
              <section className="bg-brand-surface rounded-2xl shadow-sm p-5">
                <p className="font-medium flex items-center gap-2 text-sm"><IconHeartHandshake size={18} className="text-brand-primary" /> Care Credits</p>
                <p className="font-display text-2xl font-semibold mt-2">{credits(sub.remaining_credits)}</p>
                <p className="text-xs text-brand-ink/55">remaining to give residents{sub.care_credits ? ` · ${credits(sub.care_credits)} included in your plan` : ''}</p>
                {sub.sessions_included != null && <p className="text-xs text-brand-ink/55">{Number(sub.sessions_included).toLocaleString()} counseling sessions included in your plan</p>}
                <Link to="/lgu/care-credits" className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-brand-primary hover:underline">Manage Care Credits <IconChevronRight size={14} /></Link>
              </section>

              <section className="bg-brand-surface rounded-2xl shadow-sm p-5">
                <p className="font-medium flex items-center gap-2 text-sm"><IconCalendarEvent size={18} className="text-brand-primary" /> Upcoming subscription</p>
                {upcoming ? (
                  <>
                    <p className="font-semibold mt-2">{upcoming.plan_name}</p>
                    <span className={`inline-block mt-1 text-xs font-medium px-2.5 py-0.5 rounded-full ${REQUEST_STATUS_META[upcoming.status].badge}`}>{REQUEST_STATUS_META[upcoming.status].label}</span>
                    <p className="text-xs text-brand-ink/55 mt-2">{peso(upcoming.price)} · {credits(upcoming.care_credits)} Care Credits{upcoming.sessions_included != null ? ` · ${Number(upcoming.sessions_included).toLocaleString()} sessions` : ''} · {upcoming.validity_months} months</p>
                    <p className="text-xs text-brand-ink/55">Activation: {activationText(upcoming)} · Payment: {PAYMENT_STATUS_LABEL[upcoming.payment_status]}</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button onClick={() => { playClick(); setDetailRequestId(upcoming.request_id); }} onMouseEnter={playHover}
                        className="interactive text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/20">View Details</button>
                      {['pending', 'approved'].includes(upcoming.status) && (
                        <button onClick={() => cancelRequest(upcoming)} onMouseEnter={playHover}
                          className="interactive text-xs font-medium px-3 py-1.5 rounded-full border border-red-300 text-red-600">Cancel Request</button>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-brand-ink/55 mt-2">{running ? 'No renewal requested yet. Your current plan stays active until it ends.' : 'No upcoming subscription.'}</p>
                )}
              </section>
            </div>
          </div>
        )}

        {upcoming?.status === 'approved' && upcoming.payment_status === 'unpaid' && (
          <Notice tone="sky">
            Approved. Pay {peso(upcoming.price)} and send the payment reference from <button className="underline font-medium" onClick={() => setDetailRequestId(upcoming.request_id)}>View Details</button> so the admin can verify it and schedule your plan.
          </Notice>
        )}
        {upcoming?.status === 'scheduled' && (
          <Notice tone="teal">
            Approved and paid. It will activate automatically {upcoming.expected_activation_at ? `on ${fmtDate(upcoming.expected_activation_at)}` : 'shortly'}. To cancel a paid request, contact the OpenUp admin.
          </Notice>
        )}
        {!upcoming && subscription?.last_closed_request?.status === 'rejected' && (
          <Notice tone="red">
            Your request for the {subscription.last_closed_request.plan_name} was rejected on {fmtDate(subscription.last_closed_request.rejected_at)}.
            Reason: {subscription.last_closed_request.rejection_reason}
            {subscription.last_closed_request.rejection_remarks ? ` (${subscription.last_closed_request.rejection_remarks})` : ''}
          </Notice>
        )}

        {/* ---------------- Plan cards ---------------- */}
        <div role="radiogroup" aria-label="Subscription plans" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 pt-3 items-stretch">
          {sortedPlans.map((p, i) => {
            const isCurrent = sub?.plan_id === p.plan_id && running;
            const isUpcoming = upcoming?.plan_id === p.plan_id;
            const isSelected = selectedPlanId === p.plan_id;
            const Icon = TIER_ICONS[Math.min(i, TIER_ICONS.length - 1)];
            const open = () => { playClick(); setSelectedPlanId(p.plan_id); setPlanModal(p); };
            return (
              <div
                key={p.plan_id}
                role="radio"
                aria-checked={isSelected}
                aria-label={`${p.name}, ${peso(p.price)}`}
                tabIndex={0}
                onClick={open}
                onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); open(); } }}
                className={`relative flex flex-col cursor-pointer rounded-3xl border bg-brand-surface p-6 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${
                  isCurrent ? 'border-emerald-300 ring-2 ring-emerald-400/40' : p.is_featured ? 'border-brand-primary ring-2 ring-brand-primary/20' : 'border-brand-ink/12'
                } ${isSelected && !isCurrent ? 'ring-2 ring-brand-primary/40' : ''}`}
              >
                {p.is_featured && !isCurrent && (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-brand-primary px-3 py-1 text-[11px] font-semibold text-white flex items-center gap-1"><IconStar size={11} /> {p.badge_label || 'Most popular'}</span>
                )}
                {isCurrent && (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white">Current plan</span>
                )}
                <div className="flex items-center gap-3">
                  <span className={`flex h-10 w-10 items-center justify-center rounded-2xl ${TIER_TONES[Math.min(i, TIER_TONES.length - 1)]}`}><Icon size={20} /></span>
                  <div className="min-w-0">
                    <p className="font-semibold">{p.name}</p>
                    {bestValueId === p.plan_id && <span className="inline-block mt-0.5 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">Best value · lowest cost per credit</span>}
                  </div>
                </div>
                {p.description && <p className="text-xs text-brand-ink/60 mt-3">{p.description}</p>}

                <p className="mt-4"><span className="font-display text-3xl font-semibold">{peso(p.price)}</span></p>
                <p className="text-xs text-brand-ink/55">One payment · covers {p.validity_months} months · no automatic renewal</p>

                <dl className="mt-4 space-y-2 text-sm">
                  <div className="flex justify-between gap-2"><dt className="text-brand-ink/55">Care Credits</dt><dd className="font-semibold">{credits(p.care_credits)}</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-brand-ink/55">Cost per Care Credit</dt><dd className="font-semibold">{costPerCredit(p) != null ? `₱${costPerCredit(p).toLocaleString('en-PH', { maximumFractionDigits: 2 })}` : '—'}</dd></div>
                  <div className="flex justify-between gap-2"><dt className="text-brand-ink/55">Valid for</dt><dd className="font-semibold">{p.validity_months} months</dd></div>
                </dl>

                <div className="mt-4 rounded-2xl bg-brand-bg/70 p-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-brand-ink/45">{p.sessions_included != null ? 'Counseling sessions included' : 'Approx. counseling sessions'}</p>
                  {p.sessions_included != null ? (
                    <p className="font-display text-2xl font-semibold mt-0.5">{Number(p.sessions_included).toLocaleString()}</p>
                  ) : p.estimated_sessions != null ? (
                    <>
                      <p className="font-display text-2xl font-semibold mt-0.5">{p.estimated_sessions === 0 ? 'Less than 1' : `≈ ${p.estimated_sessions.toLocaleString()}`}</p>
                      <p className="text-[11px] text-brand-ink/55">Estimate at the current ₱{Number(p.session_rate.average).toLocaleString()} average rate of {p.session_rate.count} verified psychologist{p.session_rate.count === 1 ? '' : 's'}. Actual rates vary.</p>
                    </>
                  ) : <p className="text-sm text-brand-ink/60 mt-1">Session estimate currently unavailable</p>}
                </div>

                {p.suggested_for && (
                  <p className="mt-4 text-sm"><span className="text-[11px] font-semibold uppercase tracking-wide text-brand-ink/45 block">Suggested for</span>{p.suggested_for}</p>
                )}

                <ul className="mt-4 space-y-2 text-sm flex-1">
                  {(p.features || []).map((f) => <li key={f} className="flex gap-2"><IconCheck size={17} className="text-emerald-600 shrink-0 mt-0.5" /> {f}</li>)}
                  {p.modules?.length ? (
                    <li className="text-brand-ink/75">
                      <details onClick={(e) => e.stopPropagation()}>
                        <summary className="flex gap-2 cursor-pointer list-none"><IconCheck size={17} className="text-emerald-600 shrink-0 mt-0.5" /> {p.modules.length} LGU module{p.modules.length === 1 ? '' : 's'} included <span className="text-xs text-brand-primary">(view)</span></summary>
                        <ul className="mt-1.5 ml-6 space-y-1 text-xs list-disc">{p.modules.map((m) => <li key={m}>{m}</li>)}</ul>
                      </details>
                    </li>
                  ) : (
                    <li className="flex gap-2 text-brand-ink/75"><IconCheck size={17} className="text-emerald-600 shrink-0 mt-0.5" /> All {LGU_CORE_MODULES.length} core LGU modules</li>
                  )}
                </ul>
                <div className="mt-5">
                  {isUpcoming ? (
                    <span className="block text-center text-sm font-medium px-3 py-2.5 rounded-full bg-teal-50 text-teal-700">{REQUEST_STATUS_META[upcoming.status].label}</span>
                  ) : isCurrent && p.is_renewable === false ? (
                    <span className="block text-center text-sm font-medium px-3 py-2.5 rounded-full bg-brand-bg text-brand-ink/60" title="Choose a different plan for your next term">This plan can't be renewed</span>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); open(); }}
                      onMouseEnter={playHover}
                      disabled={Boolean(upcoming)}
                      title={upcoming ? 'You already have an upcoming request' : undefined}
                      className={`w-full rounded-full py-2.5 text-sm font-semibold disabled:opacity-45 ${isCurrent ? 'border border-brand-primary text-brand-primary hover:bg-brand-primary/5' : 'bg-brand-primary text-white hover:bg-brand-primary-dark'}`}
                    >
                      {isCurrent ? 'Renew this plan' : running ? 'Schedule Renewal' : 'Subscribe Now'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* ---------------- Included in every plan ---------------- */}
        {sortedPlans.length > 0 && sameModules && (
          <section className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
            <p className="font-display text-lg font-semibold flex items-center gap-2"><IconShieldCheck size={20} className="text-brand-primary" /> Included in All LGU Plans</p>
            <p className="text-sm text-brand-ink/60 mt-1">Every plan gives your barangay the same full platform. Plans differ only in Care Credits, duration and price.</p>
            <ul className="mt-4 grid gap-x-6 gap-y-2 sm:grid-cols-2 lg:grid-cols-3 text-sm">
              {LGU_CORE_MODULES.map((m) => <li key={m} className="flex gap-2"><IconCheck size={17} className="text-emerald-600 shrink-0 mt-0.5" /> {m}</li>)}
            </ul>
          </section>
        )}

        {/* ---------------- Comparison ---------------- */}
        {sortedPlans.length > 0 && (
          <div className="bg-brand-surface rounded-2xl shadow-sm overflow-hidden">
            <p className="px-5 pt-5 font-display text-lg font-semibold">Compare plans</p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm mt-3">
                <thead>
                  <tr className="border-b border-brand-ink/10 text-xs uppercase tracking-wide text-brand-ink/50">
                    <th className="sticky left-0 bg-brand-surface px-5 py-3 text-left font-semibold">Feature</th>
                    {sortedPlans.map((p) => <th key={p.plan_id} className={`px-4 py-3 text-center font-semibold ${sub?.plan_id === p.plan_id && running ? 'text-brand-primary' : ''}`}>{p.name}</th>)}
                  </tr>
                </thead>
                <tbody>
                  <CompareRow label="Subscription price" plans={sortedPlans} cell={(p) => peso(p.price)} />
                  <CompareRow label="Care Credits" plans={sortedPlans} cell={(p) => credits(p.care_credits)} />
                  <CompareRow label="Cost per Care Credit" plans={sortedPlans} cell={(p) => (costPerCredit(p) != null
                    ? <span className={bestValueId === p.plan_id ? 'font-semibold text-amber-700' : ''}>₱{costPerCredit(p).toLocaleString('en-PH', { maximumFractionDigits: 2 })}{bestValueId === p.plan_id ? ' · best value' : ''}</span> : '—')} />
                  <CompareRow label="Subscription validity" plans={sortedPlans} cell={(p) => `${p.validity_months} months`} />
                  <CompareRow label="Counseling sessions" plans={sortedPlans} cell={(p) => sessionsText(p) ?? 'Unavailable'} />
                  <CompareRow label="Renewal" plans={sortedPlans} cell={(p) => (p.is_renewable === false ? 'Not renewable' : 'Renewable')} />
                  {allModules.map((m) => (
                    <CompareRow key={`m-${m}`} label={m} plans={sortedPlans} cell={(p) => (planModules(p).includes(m)
                      ? <IconCheck size={18} className="mx-auto text-emerald-600" aria-label="Included" />
                      : <span className="text-xs text-brand-ink/35" aria-label="Not included">—</span>)} />
                  ))}
                  {allFeatures.map((f) => (
                    <CompareRow key={f} label={f} plans={sortedPlans} cell={(p) => ((p.features || []).includes(f)
                      ? <IconCheck size={18} className="mx-auto text-emerald-600" aria-label="Included" />
                      : <span className="text-xs text-brand-ink/35" aria-label="Not included">—</span>)} />
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ---------------- History ---------------- */}
        <section className="bg-brand-surface rounded-2xl shadow-sm p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <p className="font-medium flex items-center gap-2"><IconHistory size={18} className="text-brand-primary" /> Subscription history</p>
            {history.length > 0 && (
              <button onClick={() => setShowLog((v) => !v)} className="text-xs text-brand-primary font-medium">{showLog ? 'Hide activity log' : 'Show activity log'}</button>
            )}
          </div>
          {requests.length === 0 ? (
            <p className="text-sm text-brand-ink/50">No subscription requests yet.</p>
          ) : (
            <div className="overflow-x-auto -mx-5">
              <table className="w-full text-sm min-w-[860px]">
                <thead>
                  <tr className="text-left text-xs text-brand-ink/50 border-b border-brand-ink/10">
                    <th className="px-5 py-3 font-medium">Plan</th>
                    <th className="px-4 py-3 font-medium">Price</th>
                    <th className="px-4 py-3 font-medium">Care Credits issued</th>
                    <th className="px-4 py-3 font-medium">Term</th>
                    <th className="px-4 py-3 font-medium">Requested</th>
                    <th className="px-4 py-3 font-medium">Approved</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-5 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {requests.map((r) => {
                    const issued = issuanceByRequest.get(r.request_id);
                    const m = REQUEST_STATUS_META[r.status];
                    return (
                      <tr key={r.request_id} className="border-b border-brand-ink/5 last:border-0">
                        <td className="px-5 py-3 font-medium">{r.plan_name}</td>
                        <td className="px-4 py-3 text-brand-ink/70">{peso(r.price)}</td>
                        <td className="px-4 py-3 text-brand-ink/70">{issued ? credits(issued.amount) : '—'}</td>
                        <td className="px-4 py-3 text-brand-ink/70 whitespace-nowrap">{r.period_start ? `${fmtShortDate(r.period_start)} – ${fmtShortDate(r.period_end)}` : '—'}</td>
                        <td className="px-4 py-3 text-brand-ink/70 whitespace-nowrap">{fmtShortDate(r.requested_at)}</td>
                        <td className="px-4 py-3 text-brand-ink/70 whitespace-nowrap">{fmtShortDate(r.approved_at)}</td>
                        <td className="px-4 py-3">
                          <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${m.badge}`}>{m.label}</span>
                          {r.status === 'cancelled' && <span className="block text-[10px] text-brand-ink/45 mt-0.5">{fmtShortDate(r.cancelled_at)}</span>}
                        </td>
                        <td className="px-5 py-3 text-right">
                          <button onClick={() => { playClick(); setDetailRequestId(r.request_id); }} className="text-xs font-medium text-brand-primary">Details</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {showLog && history.length > 0 && (
            <div className="divide-y divide-brand-ink/5 mt-4 border-t border-brand-ink/10">
              {history.map((h) => (
                <div key={h.history_id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                  <span className="text-brand-ink/70">
                    {HISTORY_LABEL[h.action] || h.action}{h.plan_name ? ` — ${h.plan_name}` : ''}
                    {h.care_credits && h.action === 'credits_issued' ? ` (${credits(h.care_credits)})` : ''}
                    {h.note ? <span className="block text-xs text-brand-ink/45">{h.note}</span> : null}
                  </span>
                  <span className="text-xs text-brand-ink/40">{fmtShortDate(h.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {planModal && (
        <PlanRequestModal
          key={planModal.plan_id}
          plan={planModal}
          current={sub}
          hasOpenRequest={Boolean(upcoming)}
          onClose={() => setPlanModal(null)}
          onSubmit={submitRequest}
        />
      )}
      {detailRequest && (
        <RequestDetailModal
          key={`${detailRequest.request_id}-${detailRequest.status}-${detailRequest.payment_status}`}
          request={detailRequest}
          onClose={() => setDetailRequestId(null)}
          onChanged={load}
        />
      )}
      <ConfirmDialog dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />
    </LguLayout>
  );
}

const TIER_ICONS = [IconLeaf, IconSparkles, IconBuildingCommunity, IconCrown];
const TIER_TONES = ['bg-brand-bg text-brand-primary', 'bg-brand-primary text-white', 'bg-sky-100 text-sky-700', 'bg-amber-100 text-amber-700'];

function Tile({ label, value }) {
  return (
    <div className="rounded-xl bg-brand-bg/70 p-3">
      <p className="text-xs text-brand-ink/50">{label}</p>
      <p className="font-semibold mt-0.5">{value ?? '—'}</p>
    </div>
  );
}

function CompareRow({ label, plans, cell }) {
  return (
    <tr className="border-b border-brand-ink/[0.06] last:border-0">
      <td className="sticky left-0 bg-brand-surface px-5 py-2.5">{label}</td>
      {plans.map((p) => <td key={p.plan_id} className="px-4 py-2.5 text-center">{cell(p)}</td>)}
    </tr>
  );
}

const NOTICE_TONES = {
  orange: 'bg-orange-50 border-orange-200 text-orange-800',
  gray: 'bg-gray-50 border-gray-200 text-gray-700',
  red: 'bg-red-50 border-red-200 text-red-800',
  sky: 'bg-sky-50 border-sky-200 text-sky-800',
  teal: 'bg-teal-50 border-teal-200 text-teal-800',
};

function Notice({ tone, children }) {
  return <div className={`mt-4 text-sm border rounded-xl px-4 py-3 ${NOTICE_TONES[tone]}`}>{children}</div>;
}

export default LguSubscription;
