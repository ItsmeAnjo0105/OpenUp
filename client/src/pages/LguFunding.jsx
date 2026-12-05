import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  IconCoin, IconWallet, IconReceipt2, IconPigMoney, IconArrowDownLeft, IconArrowUpRight, IconTicket,
  IconChevronRight, IconInfoCircle, IconRefresh, IconCalendarEvent, IconCircleCheck, IconHourglass, IconChevronLeft,
} from '@tabler/icons-react';
import LguLayout from '../components/LguLayout';
import LguTopBar from '../components/LguTopBar';
import { API_URL, authHeader } from '../config';
import { SUBSCRIPTION_STATUS_META, fmtDate } from '../utils/subscriptionStatus';
import ExportReportButton from '../components/ExportReportButton';
import { buildFunding } from '../utils/lguReports';

// Read-only view of this barangay's money and Care Credits. Funding is managed by
// the OpenUp Super Admin; nothing here can change the budget.

const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;
const count = (n) => Number(n || 0).toLocaleString();
const RECENT = 5;
const PAGE = 10;
const TYPE_FILTERS = [['all', 'All'], ['funding', 'Funding'], ['expense', 'Expenses']];
const TX_STATUS = {
  received: { label: 'Received', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' },
  completed: { label: 'Completed', cls: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200' },
};

function SummaryCard({ icon, tint, label, value, caption }) {
  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-5">
      <div className="flex items-center gap-2.5">
        <span className={`w-9 h-9 rounded-full flex items-center justify-center ${tint}`}>{icon}</span>
        <p className="text-xs text-brand-ink/55">{label}</p>
      </div>
      <p className="text-2xl font-semibold mt-3 tabular-nums">{value}</p>
      {caption && <p className="text-[11px] text-brand-ink/45 mt-0.5">{caption}</p>}
    </div>
  );
}

function Detail({ label, children }) {
  return (
    <div>
      <dt className="text-[11px] text-brand-ink/50">{label}</dt>
      <dd className="text-sm font-medium mt-0.5">{children}</dd>
    </div>
  );
}

function TxRow({ t }) {
  const funding = t.type === 'funding';
  const st = TX_STATUS[t.status] || TX_STATUS.completed;
  return (
    <li className="flex items-center gap-3 py-3">
      <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${funding ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
        {funding ? <IconArrowDownLeft size={17} /> : <IconArrowUpRight size={17} />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium truncate">{t.description}</p>
        <p className="text-[11px] text-brand-ink/50 flex flex-wrap items-center gap-x-1.5">
          <span>{t.legacy ? `Before ${t.date ? fmtDate(t.date) : 'itemized history'}` : fmtDate(t.date)}</span>
          <span className="text-brand-ink/25">·</span>
          <span>{funding ? 'Funding' : 'Expense'}</span>
        </p>
      </div>
      <span className={`hidden sm:inline-flex text-[11px] font-medium px-2 py-0.5 rounded-full ${st.cls}`}>{st.label}</span>
      <span className={`w-28 text-right text-sm font-semibold tabular-nums ${funding ? 'text-emerald-700' : 'text-brand-ink/80'}`}>
        {funding ? '+' : '−'}{peso(t.amount)}
      </span>
    </li>
  );
}

function LguFunding() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [typeFilter, setTypeFilter] = useState('all');
  const [page, setPage] = useState(0);

  useEffect(() => {
    let alive = true;
    fetch(`${API_URL}/lgu/me/funding`, { headers: authHeader() })
      .then((res) => res.json().then((body) => ({ ok: res.ok, body })))
      .then(({ ok, body }) => { if (alive) { if (ok) { setData(body); setError(''); } else setError(body?.error || 'Could not load funding data.'); } })
      .catch(() => { if (alive) setError('Could not reach the server.'); });
    return () => { alive = false; };
  }, [tick]);

  const txs = useMemo(() => (data?.transactions || []).filter((t) => typeFilter === 'all' || t.type === typeFilter), [data, typeFilter]);
  const pageCount = Math.max(1, Math.ceil(txs.length / PAGE));
  const safePage = Math.min(page, pageCount - 1);
  const visibleTx = showAll ? txs.slice(safePage * PAGE, safePage * PAGE + PAGE) : (data?.transactions || []).slice(0, RECENT);

  const b = data?.budget;
  const sub = data?.subscription;
  const cc = data?.care_credits;
  const subMeta = sub ? (SUBSCRIPTION_STATUS_META[sub.display_status] || SUBSCRIPTION_STATUS_META.none) : null;
  const termPct = sub?.term_days && sub?.days_remaining != null ? Math.max(0, Math.min(100, (sub.days_remaining / sub.term_days) * 100)) : null;

  return (
    <LguLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
            <IconCoin size={22} className="text-brand-primary" /> Funding & Budget Analytics
          </h1>
          <p className="text-brand-ink/60 text-sm">
            Budget funding is managed by the OpenUp admin team. Manage your own subscription plan from{' '}
            <Link to="/lgu/subscription" className="text-brand-primary font-medium">Subscription</Link>.
          </p>
        </div>
        <LguTopBar />
      </div>

      {error && (
        <div className="mt-5 bg-red-50 text-red-700 rounded-2xl p-4 flex items-center justify-between gap-3 text-sm">
          <span>{error}</span>
          <button type="button" onClick={() => setTick((n) => n + 1)} className="flex items-center gap-1.5 font-medium px-3 py-1.5 rounded-full bg-white ring-1 ring-red-200"><IconRefresh size={14} /> Try again</button>
        </div>
      )}

      {!data && !error && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-6" aria-busy="true">
          {[0, 1, 2].map((i) => <div key={i} className="h-32 rounded-2xl bg-brand-surface shadow-sm animate-pulse" />)}
          <div className="sm:col-span-3 h-28 rounded-2xl bg-brand-surface shadow-sm animate-pulse" />
        </div>
      )}

      {data && (
        <>
          {/* 1. Summary (pesos) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-6 mb-5">
            <SummaryCard icon={<IconWallet size={18} />} tint="bg-emerald-100 text-emerald-700" label="Total Funded" value={peso(b.funded)} caption="All funding received" />
            <SummaryCard icon={<IconReceipt2 size={18} />} tint="bg-amber-100 text-amber-700" label="Total Spent" value={peso(b.spent)} caption="Care Credits issued to residents" />
            <SummaryCard icon={<IconPigMoney size={18} />} tint="bg-sky-100 text-sky-700" label="Remaining Balance" value={peso(b.remaining)} caption="Available to issue more Care Credits" />
          </div>

          {/* 2. Utilization */}
          <section className="bg-brand-surface rounded-2xl shadow-sm p-6 mb-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
              <h2 className="font-display text-base font-semibold">Budget utilization</h2>
              <span className="text-xs text-brand-ink/55">of <b className="text-brand-ink/80 font-semibold">{peso(b.funded)}</b> funded</span>
            </div>
            {b.funded > 0 ? (
              <>
                <div className="flex h-3 rounded-full overflow-hidden bg-brand-ink/10" role="img" aria-label={`${b.pct_spent}% spent, ${b.pct_remaining}% remaining`}>
                  <div className="h-full bg-brand-primary transition-all duration-500" style={{ width: `${b.pct_spent}%` }} />
                  <div className="h-full bg-emerald-200 transition-all duration-500 border-l-2 border-white" style={{ width: `${b.pct_remaining}%` }} />
                </div>
                <div className="flex flex-wrap justify-between gap-3 mt-3 text-xs">
                  <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-brand-primary" /><b className="font-semibold">{b.pct_spent}%</b> spent <span className="text-brand-ink/50">· {peso(b.spent)}</span></span>
                  <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-emerald-200" /><b className="font-semibold">{b.pct_remaining}%</b> remaining <span className="text-brand-ink/50">· {peso(b.remaining)}</span></span>
                </div>
              </>
            ) : (
              <p className="text-sm text-brand-ink/55">No funding has been received yet.</p>
            )}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 mb-5">
            {/* 3. Subscription */}
            <section className="bg-brand-surface rounded-2xl shadow-sm p-6 flex flex-col">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold">Subscription</h2>
                <span className={`text-xs font-medium px-3 py-1 rounded-full ${subMeta.badge}`}>{subMeta.label}</span>
              </div>
              {sub.plan_name ? (
                <>
                  <p className="text-lg font-semibold mt-2">{sub.plan_name}</p>
                  <dl className="grid grid-cols-3 gap-3 mt-3">
                    <Detail label="Start date">{sub.started_at ? fmtDate(sub.started_at) : '—'}</Detail>
                    <Detail label="Expiration date">{sub.expires_at ? fmtDate(sub.expires_at) : '—'}</Detail>
                    <Detail label="Days remaining">{sub.days_remaining != null ? `${count(sub.days_remaining)} day${sub.days_remaining === 1 ? '' : 's'}` : '—'}</Detail>
                  </dl>
                  {termPct != null && (
                    <div className="mt-3 h-1.5 rounded-full bg-brand-ink/10 overflow-hidden" aria-hidden="true">
                      <div className={`h-full ${subMeta.bar}`} style={{ width: `${termPct}%` }} />
                    </div>
                  )}
                </>
              ) : (
                <p className="text-sm text-brand-ink/55 mt-2">No subscription plan yet. A subscription must be active before your budget can be funded.</p>
              )}
              <div className="flex-1" />
              <Link to="/lgu/subscription" className="self-start mt-5 inline-flex items-center gap-1 text-sm font-medium px-4 py-2 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5">
                View subscription details <IconChevronRight size={15} />
              </Link>
            </section>

            {/* 5. Care Credits (counts, not pesos) */}
            <section className="bg-brand-surface rounded-2xl shadow-sm p-6 flex flex-col">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold">Care Credits</h2>
                <span className="text-[11px] text-brand-ink/50">credits given to residents</span>
              </div>
              <dl className="grid grid-cols-2 gap-3 mt-3">
                <div className="rounded-xl bg-brand-bg/70 px-3 py-2.5">
                  <dt className="text-[11px] text-brand-ink/50 flex items-center gap-1"><IconTicket size={12} /> Issued to residents</dt>
                  <dd className="text-xl font-semibold tabular-nums">{count(cc.issued)}</dd>
                  <dd className="text-[11px] text-brand-ink/45">worth {peso(cc.issued_value)} in total</dd>
                </div>
                <div className="rounded-xl bg-brand-bg/70 px-3 py-2.5">
                  <dt className="text-[11px] text-brand-ink/50 flex items-center gap-1"><IconCalendarEvent size={12} /> Plan allowance</dt>
                  <dd className="text-xl font-semibold tabular-nums">{cc.plan_included != null ? peso(cc.plan_included) : '—'}</dd>
                  <dd className="text-[11px] text-brand-ink/45">{sub.plan_name ? `added to your budget by ${sub.plan_name}` : 'No plan'}</dd>
                </div>
                <div className="rounded-xl bg-brand-bg/70 px-3 py-2.5">
                  <dt className="text-[11px] text-brand-ink/50 flex items-center gap-1"><IconCircleCheck size={12} /> Used in sessions</dt>
                  <dd className="text-xl font-semibold tabular-nums">{count(cc.used)}</dd>
                </div>
                <div className="rounded-xl bg-brand-bg/70 px-3 py-2.5">
                  <dt className="text-[11px] text-brand-ink/50 flex items-center gap-1"><IconHourglass size={12} /> Not yet used</dt>
                  <dd className="text-xl font-semibold tabular-nums">{count(cc.unused)}</dd>
                </div>
              </dl>
              <p className="text-[11px] text-brand-ink/50 mt-3 flex gap-1.5">
                <IconInfoCircle size={13} className="shrink-0 mt-px" />
                Issued, used and not yet used are numbers of credits given to residents. Peso amounts are budget: each credit you issue spends its value from the remaining balance.
              </p>
              <div className="flex-1" />
              <Link to="/lgu/care-credits" className="self-start mt-4 inline-flex items-center gap-1 text-sm font-medium px-4 py-2 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5">
                Manage Care Credits <IconChevronRight size={15} />
              </Link>
            </section>
          </div>

          {/* 4. Transactions */}
          <section className="bg-brand-surface rounded-2xl shadow-sm p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-base font-semibold">{showAll ? 'All transactions' : 'Recent transactions'}</h2>
              {!showAll && <ExportReportButton reportName="Funding & Budget Report" auditKey="lgu-funding" periods={['month', 'quarter', 'year', 'custom']} disabled={data.transactions.length === 0} build={buildFunding} />}
              {showAll && (
                <div className="flex gap-1" role="group" aria-label="Transaction type">
                  {TYPE_FILTERS.map(([k, l]) => (
                    <button key={k} type="button" aria-pressed={typeFilter === k} onClick={() => { setTypeFilter(k); setPage(0); }}
                      className={`text-xs font-medium px-3 py-1.5 rounded-full border ${typeFilter === k ? 'bg-brand-primary text-white border-brand-primary' : 'border-brand-ink/10 text-brand-ink/65 hover:bg-brand-ink/5'}`}>{l}</button>
                  ))}
                </div>
              )}
            </div>

            {data.transactions.length === 0 ? (
              <div className="mt-4 rounded-xl border border-dashed border-brand-ink/15 px-6 py-10 text-center text-sm text-brand-ink/55">
                No transactions yet. Funding from OpenUp and Care Credits you issue will appear here.
              </div>
            ) : visibleTx.length === 0 ? (
              <p className="text-sm text-brand-ink/55 mt-4">No {typeFilter === 'funding' ? 'funding' : 'expense'} transactions.</p>
            ) : (
              <ul className="divide-y divide-brand-ink/[0.06] mt-2">
                {visibleTx.map((t) => <TxRow key={t.id} t={t} />)}
              </ul>
            )}

            {!data.funding_log_ready && (
              <p className="text-[11px] text-brand-ink/45 mt-3">Itemized admin funding starts once the latest database update is applied; earlier funding is shown as one line.</p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 mt-4">
              {showAll && pageCount > 1 ? (
                <div className="flex items-center gap-1 text-xs text-brand-ink/60">
                  <button type="button" disabled={safePage === 0} onClick={() => setPage(safePage - 1)} className="p-1.5 rounded-full border border-brand-ink/10 disabled:opacity-35" aria-label="Previous page"><IconChevronLeft size={15} /></button>
                  <span className="px-2">Page {safePage + 1} of {pageCount}</span>
                  <button type="button" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)} className="p-1.5 rounded-full border border-brand-ink/10 disabled:opacity-35" aria-label="Next page"><IconChevronRight size={15} /></button>
                </div>
              ) : <span />}
              {data.transactions.length > RECENT && (
                <button type="button" onClick={() => { setShowAll((v) => !v); setPage(0); setTypeFilter('all'); }}
                  className="inline-flex items-center gap-1 text-sm font-medium text-brand-primary hover:underline">
                  {showAll ? 'Show recent only' : `View all transactions (${data.transactions.length})`}
                  {!showAll && <IconChevronRight size={15} />}
                </button>
              )}
            </div>
          </section>
        </>
      )}
    </LguLayout>
  );
}

export default LguFunding;
