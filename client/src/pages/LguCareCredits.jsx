import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  IconCreditCard, IconPlus, IconWallet, IconTicket, IconCircleCheck, IconCalendarMonth, IconSearch, IconX,
  IconChevronLeft, IconChevronRight, IconAlertTriangle, IconRefresh, IconInfoCircle,
} from '@tabler/icons-react';
import LguLayout from '../components/LguLayout';
import LguTopBar from '../components/LguTopBar';
import CareCreditTabs from '../components/CareCreditTabs';
import IssueCreditsModal from '../components/IssueCreditsModal';
import ExportReportButton from '../components/ExportReportButton';
import { buildCareCredits } from '../utils/lguReports';
import { API_URL, authHeader } from '../config';
import { avatarColorFor } from '../utils/avatar';
import { playHover, playClick } from '../utils/sound';

// Issue Care Credits from the barangay budget and track each one. Numbers come
// from /lgu/me/dashboard (budget + totals) and /lgu/me/care-credits (one row per credit).
const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;
const fmtDate = (d) => new Date(d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
const STATUS = {
  available: { label: 'Available', cls: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200', hint: 'The resident can use it to pay for a session.' },
  reserved: { label: 'Reserved', cls: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200', hint: 'Held for a session request that is waiting for approval.' },
  used: { label: 'Used', cls: 'bg-sky-50 text-sky-700 ring-1 ring-sky-200', hint: 'Paid for a counseling session.' },
};
const TABS = [['all', 'All'], ['available', 'Available'], ['reserved', 'Reserved'], ['used', 'Used']];
const PAGE = 10;

function Tile({ icon, tint, label, value, sub, highlight }) {
  return (
    <div className={`rounded-2xl shadow-sm p-5 ${highlight ? 'bg-brand-primary text-white' : 'bg-brand-surface'}`}>
      <div className="flex items-center gap-2.5">
        <span className={`w-9 h-9 rounded-full flex items-center justify-center ${highlight ? 'bg-white/15 text-white' : tint}`}>{icon}</span>
        <p className={`text-xs ${highlight ? 'text-white/75' : 'text-brand-ink/55'}`}>{label}</p>
      </div>
      <p className="text-2xl font-semibold mt-3 tabular-nums">{value}</p>
      {sub && <p className={`text-[11px] mt-0.5 ${highlight ? 'text-white/70' : 'text-brand-ink/45'}`}>{sub}</p>}
    </div>
  );
}

function LguCareCredits() {
  const [dash, setDash] = useState(null);
  const [credits, setCredits] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [issueModalOpen, setIssueModalOpen] = useState(false);
  const [tab, setTab] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);

  useEffect(() => {
    let alive = true;
    fetch(`${API_URL}/lgu/me/dashboard`, { headers: authHeader() })
      .then((res) => res.json().then((body) => ({ ok: res.ok, body })))
      .then(({ ok, body }) => { if (alive) { if (ok) { setDash(body); setError(''); } else setError(body?.error || 'Could not load Care Credits.'); } })
      .catch(() => { if (alive) setError('Could not reach the server.'); });
    fetch(`${API_URL}/lgu/me/care-credits`, { headers: authHeader() })
      .then((res) => res.json().then((body) => ({ ok: res.ok, body })))
      .then(({ ok, body }) => { if (alive && ok && Array.isArray(body)) setCredits(body); })
      .catch(() => {});
    return () => { alive = false; };
  }, [tick]);
  const reload = () => setTick((n) => n + 1);

  const list = useMemo(() => credits || [], [credits]);
  const counts = useMemo(() => Object.fromEntries(TABS.map(([k]) => [k, k === 'all' ? list.length : list.filter((c) => c.status === k).length])), [list]);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return list.filter((c) => (tab === 'all' || c.status === tab) && (!q || c.resident_name.toLowerCase().includes(q)));
  }, [list, tab, search]);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = rows.slice(safePage * PAGE, safePage * PAGE + PAGE);

  const subActive = dash?.subscription_status === 'active';
  const noBudget = dash && dash.budget_remaining <= 0;
  const blockedReason = !dash ? '' : !subActive ? 'Your subscription is not active, so new credits cannot be issued.' : noBudget ? 'Your budget has no remaining balance. Funding is added by the OpenUp admin team.' : '';

  return (
    <LguLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
            <IconCreditCard size={22} className="text-brand-primary" /> OpenUp Care Credits
          </h1>
          <p className="text-brand-ink/60 text-sm">Fund resident sessions from your barangay's budget.</p>
        </div>
        <LguTopBar />
      </div>
      <CareCreditTabs />

      {error && (
        <div className="mt-5 bg-red-50 text-red-700 rounded-2xl p-4 flex items-center justify-between gap-3 text-sm">
          <span>{error}</span>
          <button type="button" onClick={reload} className="flex items-center gap-1.5 font-medium px-3 py-1.5 rounded-full bg-white ring-1 ring-red-200"><IconRefresh size={14} /> Try again</button>
        </div>
      )}
      {!dash && !error && <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-6">{[0, 1, 2, 3].map((i) => <div key={i} className="h-32 rounded-2xl bg-brand-surface shadow-sm animate-pulse" />)}</div>}

      {dash && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-6 mb-5">
            <Tile highlight icon={<IconWallet size={18} />} label="Budget remaining" value={peso(dash.budget_remaining)} sub="available to issue new credits" />
            <Tile icon={<IconTicket size={18} />} tint="bg-amber-100 text-amber-700" label="Issued (all-time)" value={peso(dash.care_credits_issued)} sub={`${list.length} credit${list.length === 1 ? '' : 's'} given to residents`} />
            <Tile icon={<IconCircleCheck size={18} />} tint="bg-sky-100 text-sky-700" label="Used (all-time)" value={peso(dash.care_credits_used)} sub={`${counts.used || 0} credit${counts.used === 1 ? '' : 's'} paid for sessions`} />
            <Tile icon={<IconCalendarMonth size={18} />} tint="bg-violet-100 text-violet-700" label="Used this month" value={peso(dash.care_credits_used_this_month)} sub={new Date().toLocaleDateString('en-PH', { month: 'long', year: 'numeric' })} />
          </div>

          {blockedReason && (
            <div className="mb-5 flex items-start gap-2.5 rounded-2xl bg-amber-50 text-amber-900 ring-1 ring-amber-200 px-4 py-3 text-sm">
              <IconAlertTriangle size={18} className="shrink-0 mt-0.5" />
              <span>{blockedReason} <Link to={subActive ? '/lgu/funding' : '/lgu/subscription'} className="font-medium underline">{subActive ? 'View funding' : 'View subscription'}</Link></span>
            </div>
          )}

          <section className="bg-brand-surface rounded-2xl shadow-sm p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="font-display text-base font-semibold">Issued credits</h2>
                <p className="text-xs text-brand-ink/50">Each credit is given to one resident and covers a counseling session.</p>
              </div>
              <div className="flex flex-wrap gap-2">
              <ExportReportButton reportName="Care Credits Report" auditKey="lgu-care-credits" periods={['week', 'month', 'year']} personal
                disabled={list.length === 0} build={(range) => buildCareCredits(range, dash.barangay?.name)} />
              <button
                type="button" disabled={Boolean(blockedReason)} title={blockedReason || undefined}
                onClick={() => { playClick(); setIssueModalOpen(true); }} onMouseEnter={playHover}
                className="flex items-center gap-1.5 text-sm font-semibold px-4 py-2.5 rounded-full text-white bg-brand-primary hover:bg-brand-primary-dark disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <IconPlus size={16} /> Issue Care Credits
              </button>
              </div>
            </div>

            {credits && list.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 mb-4">
                <div className="flex gap-1 overflow-x-auto" role="tablist" aria-label="Credit status">
                  {TABS.map(([k, l]) => (
                    <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setPage(0); }}
                      className={`shrink-0 text-xs font-medium px-3 py-1.5 rounded-full border ${tab === k ? 'bg-brand-primary text-white border-brand-primary' : 'border-brand-ink/10 text-brand-ink/65 hover:bg-brand-ink/5'}`}>
                      {l} <span className={tab === k ? 'text-white/70' : 'text-brand-ink/40'}>{counts[k]}</span>
                    </button>
                  ))}
                </div>
                <label className="relative ml-auto w-full sm:w-64">
                  <span className="sr-only">Search residents</span>
                  <IconSearch size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-ink/40" />
                  <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} placeholder="Search resident…" className="w-full pl-9 pr-9 py-2 text-sm rounded-xl border border-brand-ink/15 bg-white" />
                  {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-3 top-1/2 -translate-y-1/2 text-brand-ink/40"><IconX size={14} /></button>}
                </label>
              </div>
            )}

            {!credits ? (
              <div className="space-y-2">{[0, 1].map((i) => <div key={i} className="h-12 rounded-xl bg-brand-ink/5 animate-pulse" />)}</div>
            ) : list.length === 0 ? (
              <div className="rounded-xl border border-dashed border-brand-ink/15 px-6 py-10 text-center">
                <p className="font-medium text-sm">No credits issued yet</p>
                <p className="text-sm text-brand-ink/55 mt-1">Issue a Care Credit to let a resident book a counseling session at no cost to them.</p>
              </div>
            ) : rows.length === 0 ? (
              <p className="text-sm text-brand-ink/55">No credits match.</p>
            ) : (
              <ul className="divide-y divide-brand-ink/[0.06]">
                <li className="hidden md:grid grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))] gap-3 pb-2 text-[11px] uppercase tracking-wide text-brand-ink/45">
                  <span>Resident</span><span>Amount</span><span>Status</span><span>Issued</span>
                </li>
                {pageRows.map((c) => {
                  const st = STATUS[c.status] || STATUS.available;
                  return (
                    <li key={c.credit_id} className="py-3 grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))] gap-x-3 gap-y-1 items-center">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold text-white shrink-0 ${avatarColorFor(c.resident_name)}`}>{(c.resident_name || '?')[0].toUpperCase()}</span>
                        <span className="font-medium truncate">{c.resident_name}</span>
                      </div>
                      <span className="text-sm font-semibold tabular-nums text-right md:text-left md:font-normal md:text-brand-ink/70">{peso(c.amount)}</span>
                      <span><span title={st.hint} className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full ${st.cls}`}>{st.label}</span></span>
                      <span className="text-sm text-brand-ink/55 text-right md:text-left">{fmtDate(c.created_at)}</span>
                    </li>
                  );
                })}
              </ul>
            )}

            {pageCount > 1 && (
              <div className="flex items-center justify-between mt-4 text-xs text-brand-ink/60">
                <span>Showing {safePage * PAGE + 1}–{Math.min(rows.length, (safePage + 1) * PAGE)} of {rows.length}</span>
                <div className="flex items-center gap-1">
                  <button type="button" disabled={safePage === 0} onClick={() => setPage(safePage - 1)} className="p-1.5 rounded-full border border-brand-ink/10 disabled:opacity-35" aria-label="Previous page"><IconChevronLeft size={15} /></button>
                  <span className="px-2">Page {safePage + 1} of {pageCount}</span>
                  <button type="button" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)} className="p-1.5 rounded-full border border-brand-ink/10 disabled:opacity-35" aria-label="Next page"><IconChevronRight size={15} /></button>
                </div>
              </div>
            )}

            {list.length > 0 && (
              <div className="flex flex-wrap gap-x-5 gap-y-1.5 mt-5 pt-4 border-t border-brand-ink/[0.06] text-[11px] text-brand-ink/55">
                <span className="flex items-center gap-1"><IconInfoCircle size={13} /> What the statuses mean:</span>
                {Object.values(STATUS).map((s) => <span key={s.label}><b className="font-semibold text-brand-ink/70">{s.label}</b> – {s.hint}</span>)}
              </div>
            )}
          </section>

          {issueModalOpen && (
            <IssueCreditsModal
              barangay={dash.barangay}
              onClose={() => setIssueModalOpen(false)}
              onIssued={() => { setIssueModalOpen(false); reload(); }}
            />
          )}
        </>
      )}
    </LguLayout>
  );
}

export default LguCareCredits;
