import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  IconTarget, IconSearch, IconX, IconTicket, IconCircleCheck, IconUsers, IconWallet, IconRefresh, IconChevronRight, IconChevronLeft,
} from '@tabler/icons-react';
import LguLayout from '../components/LguLayout';
import LguTopBar from '../components/LguTopBar';
import CareCreditTabs from '../components/CareCreditTabs';
import { API_URL, authHeader } from '../config';
import { avatarColorFor } from '../utils/avatar';
import ExportReportButton from '../components/ExportReportButton';
import { buildAllocation } from '../utils/lguReports';

// How this barangay's Care Credits are spread across its residents, from the
// real Care_Credit records. Counts are credits; ₱ is their value.
const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '—');
const SORTS = [['allocated', 'Highest allocated'], ['recent', 'Recently issued'], ['unused', 'Most unused'], ['name', 'Name (A–Z)']];
const FILTERS = [['all', 'All'], ['unused', 'Has unused credits'], ['used', 'Fully used']];
const PAGE = 10;

function Tile({ icon, tint, label, value, sub }) {
  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-5">
      <div className="flex items-center gap-2.5">
        <span className={`w-9 h-9 rounded-full flex items-center justify-center ${tint}`}>{icon}</span>
        <p className="text-xs text-brand-ink/55">{label}</p>
      </div>
      <p className="text-2xl font-semibold mt-3 tabular-nums">{value}</p>
      {sub && <p className="text-[11px] text-brand-ink/45 mt-0.5">{sub}</p>}
    </div>
  );
}

function UsageBadge({ r }) {
  if (r.used === r.issued) return <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200">Fully used</span>;
  if (r.used > 0) return <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 ring-1 ring-sky-200">Partly used</span>;
  if (r.reserved > 0) return <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 ring-1 ring-violet-200">Reserved</span>;
  return <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 ring-1 ring-amber-200">Not yet used</span>;
}

function LguResourceAllocation() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('allocated');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);

  useEffect(() => {
    let alive = true;
    fetch(`${API_URL}/lgu/me/resource-allocation`, { headers: authHeader() })
      .then((res) => res.json().then((body) => ({ ok: res.ok, body })))
      .then(({ ok, body }) => { if (alive) { if (ok) { setData(body); setError(''); } else setError(body?.error || 'Could not load allocation data.'); } })
      .catch(() => { if (alive) setError('Could not reach the server.'); });
    return () => { alive = false; };
  }, [tick]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (data?.residents || []).filter((r) => {
      if (filter === 'unused' && r.used === r.issued) return false;
      if (filter === 'used' && r.used !== r.issued) return false;
      return !q || r.name.toLowerCase().includes(q);
    });
    const cmp = {
      allocated: (a, b) => b.allocated - a.allocated || a.name.localeCompare(b.name),
      recent: (a, b) => String(b.last_issued_at).localeCompare(String(a.last_issued_at)),
      unused: (a, b) => (b.issued - b.used) - (a.issued - a.used) || b.allocated - a.allocated,
      name: (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
    }[sort];
    return [...list].sort(cmp);
  }, [data, search, sort, filter]);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = rows.slice(safePage * PAGE, safePage * PAGE + PAGE);

  const t = data?.totals;
  const usedPct = t && t.allocated > 0 ? Math.round((t.used_value / t.allocated) * 1000) / 10 : 0;
  const reachPct = t && t.resident_count > 0 ? Math.round((t.residents_reached / t.resident_count) * 100) : 0;

  return (
    <LguLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
            <IconTarget size={22} className="text-brand-primary" /> Resource Allocation
          </h1>
          <p className="text-brand-ink/60 text-sm">How Care Credits have been allocated across your residents.</p>
        </div>
        <LguTopBar />
      </div>
      <CareCreditTabs />

      {error && (
        <div className="mt-5 bg-red-50 text-red-700 rounded-2xl p-4 flex items-center justify-between gap-3 text-sm">
          <span>{error}</span>
          <button type="button" onClick={() => setTick((n) => n + 1)} className="flex items-center gap-1.5 font-medium px-3 py-1.5 rounded-full bg-white ring-1 ring-red-200"><IconRefresh size={14} /> Try again</button>
        </div>
      )}
      {!data && !error && <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-6">{[0, 1, 2, 3].map((i) => <div key={i} className="h-32 rounded-2xl bg-brand-surface shadow-sm animate-pulse" />)}</div>}

      {data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-6 mb-5">
            <Tile icon={<IconWallet size={18} />} tint="bg-emerald-100 text-emerald-700" label="Total allocated" value={peso(t.allocated)} sub={`${peso(t.budget_remaining)} left in budget`} />
            <Tile icon={<IconTicket size={18} />} tint="bg-amber-100 text-amber-700" label="Credits issued" value={t.issued.toLocaleString()} sub="credits given to residents" />
            <Tile icon={<IconCircleCheck size={18} />} tint="bg-sky-100 text-sky-700" label="Used in sessions" value={t.used.toLocaleString()} sub={`${peso(t.used_value)} of value`} />
            <Tile icon={<IconUsers size={18} />} tint="bg-violet-100 text-violet-700" label="Residents reached" value={`${t.residents_reached} of ${t.resident_count}`} sub={`${reachPct}% of your residents`} />
          </div>

          <section className="bg-brand-surface rounded-2xl shadow-sm p-6 mb-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
              <h2 className="font-display text-base font-semibold">Credit usage</h2>
              <span className="text-xs text-brand-ink/55">of <b className="font-semibold text-brand-ink/80">{peso(t.allocated)}</b> allocated</span>
            </div>
            {t.issued > 0 ? (
              <>
                <div className="flex h-3 rounded-full overflow-hidden bg-brand-ink/10" role="img" aria-label={`${usedPct}% of allocated value used`}>
                  <div className="h-full bg-brand-primary" style={{ width: `${usedPct}%` }} />
                  <div className="h-full bg-amber-200 border-l-2 border-white" style={{ width: `${100 - usedPct}%` }} />
                </div>
                <div className="flex flex-wrap justify-between gap-3 mt-3 text-xs">
                  <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-brand-primary" /><b className="font-semibold">{t.used}</b> used <span className="text-brand-ink/50">· {peso(t.used_value)}</span></span>
                  <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-amber-200" /><b className="font-semibold">{t.available + t.reserved}</b> not yet used{t.reserved ? <span className="text-brand-ink/50"> ({t.reserved} reserved for a booking)</span> : null} <span className="text-brand-ink/50">· {peso(t.allocated - t.used_value)}</span></span>
                </div>
              </>
            ) : <p className="text-sm text-brand-ink/55">No credits issued yet.</p>}
          </section>

          <section className="bg-brand-surface rounded-2xl shadow-sm p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h2 className="font-display text-base font-semibold">By resident</h2>
              <div className="flex flex-wrap items-center gap-3">
                <Link to="/lgu/care-credits" className="inline-flex items-center gap-1 text-sm font-medium text-brand-primary hover:underline">Issue Care Credits <IconChevronRight size={15} /></Link>
                <ExportReportButton reportName="Resource Allocation Report" auditKey="lgu-resource-allocation" periods={['month', 'quarter', 'year']} personal
                  disabled={data.residents.length === 0} build={(range) => buildAllocation(range, data.barangay)} />
              </div>
            </div>

            {data.residents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-brand-ink/15 px-6 py-10 text-center text-sm text-brand-ink/55">
                No credits allocated yet. Credits you issue from OpenUp Care Credits will appear here.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap gap-2 mb-4">
                  <label className="relative flex-1 min-w-48">
                    <span className="sr-only">Search residents</span>
                    <IconSearch size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-ink/40" />
                    <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }} placeholder="Search residents…" className="w-full pl-9 pr-9 py-2 text-sm rounded-xl border border-brand-ink/15 bg-white" />
                    {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-3 top-1/2 -translate-y-1/2 text-brand-ink/40"><IconX size={14} /></button>}
                  </label>
                  <div className="flex gap-1" role="group" aria-label="Filter">
                    {FILTERS.map(([k, l]) => (
                      <button key={k} type="button" aria-pressed={filter === k} onClick={() => { setFilter(k); setPage(0); }}
                        className={`text-xs font-medium px-3 py-2 rounded-xl border ${filter === k ? 'bg-brand-primary text-white border-brand-primary' : 'border-brand-ink/10 text-brand-ink/65 hover:bg-brand-ink/5'}`}>{l}</button>
                    ))}
                  </div>
                  <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort" className="text-sm px-3 py-2 rounded-xl border border-brand-ink/15 bg-white">
                    {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </div>

                {rows.length === 0 ? <p className="text-sm text-brand-ink/55">No residents match.</p> : (
                  <ul className="divide-y divide-brand-ink/[0.06]">
                    <li className="hidden md:grid grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))] gap-3 pb-2 text-[11px] uppercase tracking-wide text-brand-ink/45">
                      <span>Resident</span><span>Credits</span><span>Allocated</span><span>Used</span><span>Last issued</span>
                    </li>
                    {pageRows.map((r) => (
                      <li key={r.resident_id} className="py-3 grid grid-cols-2 md:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))] gap-x-3 gap-y-1.5 items-center">
                        <div className="col-span-2 md:col-span-1 flex items-center gap-2.5 min-w-0">
                          <span className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold text-white shrink-0 ${avatarColorFor(r.name)}`}>{(r.name || '?')[0].toUpperCase()}</span>
                          <span className="font-medium truncate">{r.name}</span>
                          <UsageBadge r={r} />
                        </div>
                        <span className="text-sm text-brand-ink/70"><span className="md:hidden text-brand-ink/45">Credits: </span>{r.issued}</span>
                        <span className="text-sm text-brand-ink/70 tabular-nums"><span className="md:hidden text-brand-ink/45">Allocated: </span>{peso(r.allocated)}</span>
                        <span className="text-sm text-brand-ink/70"><span className="md:hidden text-brand-ink/45">Used: </span>{r.used} of {r.issued} <span className="text-brand-ink/45 tabular-nums">· {peso(r.used_value)}</span></span>
                        <span className="text-sm text-brand-ink/55"><span className="md:hidden text-brand-ink/45">Last issued: </span>{fmtDate(r.last_issued_at)}</span>
                      </li>
                    ))}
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
              </>
            )}
          </section>
        </>
      )}
    </LguLayout>
  );
}

export default LguResourceAllocation;
