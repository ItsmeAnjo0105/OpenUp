import { useEffect, useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import {
  IconReportAnalytics, IconChartBar, IconUsers, IconCalendarCheck, IconCash, IconReceipt2, IconSearch, IconX,
  IconArrowsSort, IconSortAscending, IconSortDescending, IconMap2, IconRefresh, IconBuildingCommunity,
} from '@tabler/icons-react';
import AdminLayout from '../components/AdminLayout';
import AdminTopBar from '../components/AdminTopBar';
import FinanceDashboard from '../components/finance/FinanceDashboard';
import ExportReportButton from '../components/ExportReportButton';
import { API_URL, authHeader } from '../config';
import { computeRange, formatRangeLabel, phToday } from '../utils/reportRange';
import { playHover, playClick } from '../utils/sound';
import AgeRiskAnalytics from '../components/AgeRiskAnalytics';

// Platform-wide analytics and per-barangay accomplishment, for one reporting
// period chosen at the top (default: last 12 months, Philippine time).

const C = { green: '#1E8A63', violet: '#6A5FC1', amber: '#C07A1C', gray: '#AEB5B0' };
const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;
const plain = (n) => Number(n || 0).toFixed(2);
const PERIODS = [['last12', 'Last 12 months'], ['month', 'This Month'], ['quarter', 'This Quarter'], ['year', 'This Year'], ['custom', 'Custom']];
const RISK_STYLE = {
  no_data: { bg: 'bg-brand-ink/10', text: 'text-brand-ink/40', label: 'No data' },
  low: { bg: 'bg-green-200', text: 'text-green-800', label: 'Low' },
  mild: { bg: 'bg-lime-200', text: 'text-lime-800', label: 'Mild' },
  moderate: { bg: 'bg-amber-200', text: 'text-amber-800', label: 'Moderate' },
  high: { bg: 'bg-orange-300', text: 'text-orange-900', label: 'High' },
  critical: { bg: 'bg-red-300', text: 'text-red-900', label: 'Critical' },
};
const HEATMAP_RANGES = [['week', 'This Week'], ['month', 'This Month'], ['quarter', 'This Quarter']];
const COLS = [
  ['name', 'Barangay'], ['resident_count', 'Residents'], ['new_residents', 'New'], ['session_count', 'Sessions'],
  ['completed_session_count', 'Completed'], ['care_credits_issued', 'Credits issued'], ['care_credits_used', 'Credits used'],
  ['budget_remaining', 'Budget left'], ['utilization', 'Budget used'],
];

// "September 2026" -> "Sep 26" on chart axes (tooltips keep the full label).
const shortTick = (l) => { const m = /^([A-Za-z]+) (\d{4})$/.exec(l || ''); return m ? `${m[1].slice(0, 3)} ${m[2].slice(2)}` : String(l || '').replace(/^Week of /, ''); };

function last12() {
  const today = phToday();
  const [y, m] = today.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 12, 1));
  const from = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
  return { key: 'last12', from, to: today, label: formatRangeLabel(from, today) };
}
const getJson = async (path) => {
  const res = await fetch(`${API_URL}${path}`, { headers: authHeader() });
  const body = await res.json().catch(() => ({}));
  return res.ok ? { data: body } : { error: body?.error || 'Could not load the report.' };
};

function Kpi({ icon, tint, label, value, sub }) {
  return (
    <div className="rounded-2xl bg-brand-surface shadow-sm p-5">
      <div className="flex items-center gap-2.5">
        <span className={`w-9 h-9 rounded-full flex items-center justify-center ${tint}`}>{icon}</span>
        <p className="text-xs text-brand-ink/55">{label}</p>
      </div>
      <p className="text-2xl font-semibold mt-3 tabular-nums">{value}</p>
      {sub && <p className="text-[11px] text-brand-ink/45 mt-0.5">{sub}</p>}
    </div>
  );
}

function ChartTip({ active, payload, label, money }) {
  if (!active || !payload?.length) return null;
  const total = payload.reduce((a, p) => a + Number(p.value || 0), 0);
  return (
    <div className="bg-white rounded-xl shadow-lg ring-1 ring-black/5 px-3 py-2 text-xs min-w-40">
      <p className="font-semibold mb-1">{label}</p>
      {payload.map((p) => (
        <p key={p.dataKey} className="flex items-center justify-between gap-4 py-0.5">
          <span className="flex items-center gap-1.5 text-brand-ink/70"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: p.color }} />{p.name}</span>
          <span className="font-medium tabular-nums">{money ? peso(p.value) : p.value}</span>
        </p>
      ))}
      {payload.length > 1 && !money && <p className="flex justify-between border-t border-brand-ink/10 mt-1 pt-1 text-brand-ink/60"><span>Total</span><span>{total}</span></p>}
    </div>
  );
}

function SortIcon({ k, sort }) {
  if (sort[0] !== k) return <IconArrowsSort size={12} className="opacity-40" />;
  return sort[1] === 'asc' ? <IconSortAscending size={12} /> : <IconSortDescending size={12} />;
}

function Legend({ items }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-brand-ink/60">
      {items.map(([c, l]) => <span key={l} className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: c }} />{l}</span>)}
    </div>
  );
}

function StackedChart({ data, series, height = 190, money = false }) {
  return (
    <div style={{ height }} className="-ml-2">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 6, right: 6, bottom: 0, left: 0 }} barCategoryGap={data.length > 16 ? '14%' : '26%'}>
          <CartesianGrid vertical={false} stroke="#1C2420" strokeOpacity={0.07} />
          <XAxis dataKey="label" axisLine={false} tickLine={false} fontSize={11} tick={{ fill: '#1C2420', fillOpacity: 0.55 }} interval="preserveStartEnd" minTickGap={10} tickFormatter={shortTick} />
          <YAxis axisLine={false} tickLine={false} fontSize={11} width={money ? 52 : 28} allowDecimals={false} tick={{ fill: '#1C2420', fillOpacity: 0.55 }}
            tickFormatter={money ? (v) => (v >= 1000 ? `₱${v / 1000}k` : `₱${v}`) : undefined} />
          <Tooltip content={<ChartTip money={money} />} cursor={{ fill: '#2F5D50', fillOpacity: 0.06 }} />
          {series.map(([key, name, color], i) => (
            <Bar key={key} dataKey={key} name={name} stackId="s" fill={color} stroke="#FFFFFF" strokeWidth={series.length > 1 ? 2 : 0} maxBarSize={38}
              radius={i === series.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function AdminReports() {
  const [periodKey, setPeriodKey] = useState('last12');
  const [range, setRange] = useState(last12);
  const [custom, setCustom] = useState({ from: '', to: phToday() });
  const [customErr, setCustomErr] = useState('');
  const [platform, setPlatform] = useState(null); // { key, data } | { key, error }
  const [acc, setAcc] = useState(null);
  const [tick, setTick] = useState(0);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState(['session_count', 'desc']);
  const [onlyActive, setOnlyActive] = useState(false);
  const [heatmap, setHeatmap] = useState(null);
  const [heatmapRange, setHeatmapRange] = useState('week');

  const key = `${range.from}|${range.to}|${tick}`;
  useEffect(() => {
    let alive = true;
    const q = `?from=${range.from}&to=${range.to}`;
    getJson(`/admin/platform-report${q}`).then((r) => { if (alive) setPlatform({ key, ...r }); });
    getJson(`/admin/accomplishment-report${q}`).then((r) => { if (alive) setAcc({ key, ...r }); });
    return () => { alive = false; };
  }, [key, range.from, range.to]);

  useEffect(() => {
    let alive = true;
    getJson(`/admin/heatmap-overview?range=${heatmapRange}`).then((r) => { if (alive) setHeatmap(r); });
    return () => { alive = false; };
  }, [heatmapRange]);

  const loading = !platform || platform.key !== key;
  const p = platform?.data;
  const rows = useMemo(() => (Array.isArray(acc?.data) ? acc.data : []).map((r) => ({ ...r, utilization: r.budget_funded > 0 ? Math.round((r.budget_spent / r.budget_funded) * 100) : null })), [acc]);
  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter((r) => (!q || r.name.toLowerCase().includes(q)) && (!onlyActive || r.resident_count > 0 || r.session_count > 0 || r.budget_funded > 0));
    const [k, dir] = sort;
    return [...list].sort((a, b) => {
      const x = a[k] ?? -1; const y = b[k] ?? -1;
      const c = typeof x === 'string' ? x.localeCompare(y) : x - y;
      return dir === 'asc' ? c : -c;
    });
  }, [rows, search, sort, onlyActive]);
  const totals = useMemo(() => {
    const s = (k) => visibleRows.reduce((a, r) => a + Number(r[k] || 0), 0);
    const funded = s('budget_funded');
    return { resident_count: s('resident_count'), new_residents: s('new_residents'), session_count: s('session_count'), completed_session_count: s('completed_session_count'),
      care_credits_issued: s('care_credits_issued'), care_credits_used: s('care_credits_used'), budget_remaining: s('budget_remaining'), utilization: funded > 0 ? Math.round((s('budget_spent') / funded) * 100) : null };
  }, [visibleRows]);

  const choose = (k) => {
    playClick(); setPeriodKey(k); setCustomErr('');
    if (k === 'last12') setRange(last12());
    else if (k !== 'custom') setRange(computeRange(k).range);
  };
  const applyCustom = (e) => {
    e.preventDefault();
    const { range: r, error } = computeRange('custom', custom);
    if (error) { setCustomErr(error); return; }
    setCustomErr(''); setRange(r);
  };
  const toggleSort = (k) => setSort(([sk, dir]) => [k, sk === k && dir === 'desc' ? 'asc' : 'desc']);

  // Export builders use the export dialog's own period.
  const buildPlatform = async (r) => {
    const { data, error } = await getJson(`/admin/platform-report?from=${r.from}&to=${r.to}`);
    if (error) return { error };
    return {
      report: {
        title: 'Platform Analytics Report', org: 'OpenUp — all barangays',
        summary: [
          ['Total collected', peso(data.payments.total_collected)], ['Platform fees', peso(data.payments.platform_fees)], ['Psychologist payouts', peso(data.payments.psychologist_payouts)],
          ['New residents', String(data.totals.new_residents)], ['New psychologists', String(data.totals.new_psychologists)], ['Sessions', `${data.totals.sessions} (${data.totals.completed} completed)`],
        ],
        columns: ['Period', 'Resident signups', 'Psychologist signups', 'Sessions completed', 'Confirmed', 'Pending', 'Cancelled / declined', 'Collected (PHP)', 'Platform fees (PHP)'],
        rows: data.signups.map((sg, i) => [sg.label, sg.residents, sg.psychologists, data.sessions[i].completed, data.sessions[i].confirmed, data.sessions[i].pending, data.sessions[i].cancelled, plain(data.revenue[i].collected), plain(data.revenue[i].fees)]),
        numeric: [1, 2, 3, 4, 5, 6, 7, 8],
        footer: 'Signups by registration date; sessions by session date; money by the date it was paid. Pending payments are those waiting today.',
      },
    };
  };
  const buildAccomplishment = async (r) => {
    const { data, error } = await getJson(`/admin/accomplishment-report?from=${r.from}&to=${r.to}`);
    if (error) return { error };
    const list = data.filter((b) => b.resident_count > 0 || b.session_count > 0 || b.budget_funded > 0 || b.care_credits_issued > 0);
    const sum = (k) => list.reduce((a, b) => a + Number(b[k] || 0), 0);
    return {
      report: {
        title: 'Accomplishment Report — All Barangays', org: 'OpenUp — all barangays',
        summary: [['Barangays with activity', String(list.length)], ['Residents', String(sum('resident_count'))], ['Sessions', `${sum('session_count')} (${sum('completed_session_count')} completed)`],
          ['Care Credits issued', peso(sum('care_credits_issued'))], ['Care Credits used', peso(sum('care_credits_used'))], ['Budget remaining (today)', peso(sum('budget_remaining'))]],
        columns: ['Barangay', 'Residents', 'New residents', 'Sessions', 'Confirmed', 'Completed', 'Credits issued (PHP)', 'Credits used (PHP)', 'Budget funded (PHP)', 'Budget spent (PHP)', 'Budget remaining (PHP)'],
        rows: list.map((b) => [b.name, b.resident_count, b.new_residents, b.session_count, b.confirmed_session_count, b.completed_session_count, plain(b.care_credits_issued), plain(b.care_credits_used), plain(b.budget_funded), plain(b.budget_spent), plain(b.budget_remaining)]),
        numeric: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
        footer: 'Barangays with no residents, sessions, credits or funding are left out. Sessions by session date; Care Credits by issue date; budget as of today.',
      },
    };
  };

  return (
    <AdminLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
            <IconReportAnalytics size={22} className="text-brand-primary" /> Reports
          </h1>
          <p className="text-brand-ink/60 text-sm">Accomplishment reporting and risk patterns across every barangay.</p>
        </div>
        <AdminTopBar />
      </div>

      {/* One period for the whole page */}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1 bg-brand-surface rounded-full p-1 shadow-sm" role="group" aria-label="Reporting period">
          {PERIODS.map(([k, l]) => (
            <button key={k} type="button" aria-pressed={periodKey === k} onClick={() => choose(k)} onMouseEnter={playHover}
              className={`text-xs font-medium px-3 py-1.5 rounded-full transition ${periodKey === k ? 'bg-brand-primary text-white' : 'text-brand-ink/65 hover:bg-brand-ink/5'}`}>{l}</button>
          ))}
        </div>
        {periodKey === 'custom' && (
          <form onSubmit={applyCustom} className="flex flex-wrap items-center gap-2 text-xs">
            <input type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} aria-label="Start date" className="px-2.5 py-1.5 rounded-lg border border-brand-ink/15 bg-white" />
            <span className="text-brand-ink/40">to</span>
            <input type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} aria-label="End date" className="px-2.5 py-1.5 rounded-lg border border-brand-ink/15 bg-white" />
            <button type="submit" className="font-medium px-3 py-1.5 rounded-lg bg-brand-ink/5 hover:bg-brand-ink/10">Apply</button>
            {customErr && <span className="text-red-600">{customErr}</span>}
          </form>
        )}
        <span className="text-xs text-brand-ink/50 sm:ml-auto">{range.label} · Philippine time</span>
      </div>

      {platform?.error && platform.key === key && (
        <div className="mt-5 bg-red-50 text-red-700 rounded-2xl p-4 flex items-center justify-between gap-3 text-sm">
          <span>{platform.error}</span>
          <button type="button" onClick={() => setTick((n) => n + 1)} className="flex items-center gap-1.5 font-medium px-3 py-1.5 rounded-full bg-white ring-1 ring-red-200"><IconRefresh size={14} /> Try again</button>
        </div>
      )}

      {!p && !platform?.error && <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-5">{[0, 1, 2, 3].map((i) => <div key={i} className="h-32 rounded-2xl bg-brand-surface shadow-sm animate-pulse" />)}</div>}

      {p && (
        <div className={`transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-5 mb-5">
            <Kpi icon={<IconCash size={18} />} tint="bg-emerald-100 text-emerald-700" label="Total collected" value={peso(p.payments.total_collected)} sub={`${p.payments.paid_count} paid payment${p.payments.paid_count === 1 ? '' : 's'} in period`} />
            <Kpi icon={<IconReceipt2 size={18} />} tint="bg-violet-100 text-violet-700" label="Platform fees" value={peso(p.payments.platform_fees)} sub={`Payouts to psychologists ${peso(p.payments.psychologist_payouts)}`} />
            <Kpi icon={<IconCalendarCheck size={18} />} tint="bg-sky-100 text-sky-700" label="Sessions" value={p.totals.sessions.toLocaleString()} sub={`${p.totals.completed} completed · ${p.totals.pending} pending · ${p.payments.pending_count} payment${p.payments.pending_count === 1 ? '' : 's'} waiting`} />
            <Kpi icon={<IconUsers size={18} />} tint="bg-amber-100 text-amber-700" label="New signups" value={(p.totals.new_residents + p.totals.new_psychologists).toLocaleString()} sub={`${p.totals.new_residents} residents · ${p.totals.new_psychologists} psychologists`} />
          </div>

          <section className="bg-brand-surface rounded-2xl shadow-sm p-6 mb-5">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
              <div>
                <h2 className="font-display text-base font-semibold flex items-center gap-1.5"><IconChartBar size={16} className="text-brand-primary" /> Platform analytics</h2>
                <p className="text-xs text-brand-ink/50">Platform-wide trends for the selected period. Hover a bar for exact numbers.</p>
              </div>
              <ExportReportButton reportName="Platform Analytics Report" auditKey="admin-platform" periods={['week', 'month', 'quarter', 'year', 'custom']} build={buildPlatform} />
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-8 gap-y-6">
              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                  <p className="text-sm font-medium">Sessions</p>
                  <Legend items={[[C.green, 'Completed'], [C.violet, 'Confirmed'], [C.amber, 'Pending'], [C.gray, 'Cancelled / declined']]} />
                </div>
                <StackedChart data={p.sessions} series={[['completed', 'Completed', C.green], ['confirmed', 'Confirmed', C.violet], ['pending', 'Pending', C.amber], ['cancelled', 'Cancelled / declined', C.gray]]} />
              </div>
              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                  <p className="text-sm font-medium">New signups</p>
                  <Legend items={[[C.green, 'Residents'], [C.violet, 'Psychologists']]} />
                </div>
                <StackedChart data={p.signups} series={[['residents', 'Residents', C.green], ['psychologists', 'Psychologists', C.violet]]} />
              </div>
              <div className="xl:col-span-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                  <p className="text-sm font-medium">Money collected</p>
                  <Legend items={[[C.green, 'Collected'], [C.violet, 'Platform fees (part of collected)']]} />
                </div>
                <div style={{ height: 180 }} className="-ml-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={p.revenue} margin={{ top: 6, right: 6, bottom: 0, left: 0 }} barGap={2} barCategoryGap={p.revenue.length > 16 ? '14%' : '26%'}>
                      <CartesianGrid vertical={false} stroke="#1C2420" strokeOpacity={0.07} />
                      <XAxis dataKey="label" axisLine={false} tickLine={false} fontSize={11} tick={{ fill: '#1C2420', fillOpacity: 0.55 }} interval="preserveStartEnd" minTickGap={10} tickFormatter={shortTick} />
                      <YAxis axisLine={false} tickLine={false} fontSize={11} width={52} tick={{ fill: '#1C2420', fillOpacity: 0.55 }} tickFormatter={(v) => (v >= 1000 ? `₱${v / 1000}k` : `₱${v}`)} />
                      <Tooltip content={<ChartTip money />} cursor={{ fill: '#2F5D50', fillOpacity: 0.06 }} />
                      <Bar dataKey="collected" name="Collected" fill={C.green} radius={[4, 4, 0, 0]} maxBarSize={30} />
                      <Bar dataKey="fees" name="Platform fees" fill={C.violet} radius={[4, 4, 0, 0]} maxBarSize={30} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
            <p className="text-[11px] text-brand-ink/45 mt-4">Signups by registration date · sessions by session date · money by the date it was paid. “Payments waiting” counts unpaid payments today.</p>
          </section>
        </div>
      )}

      <section className="bg-brand-surface rounded-2xl shadow-sm p-6 mb-5">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="font-display text-base font-semibold flex items-center gap-1.5"><IconBuildingCommunity size={16} className="text-brand-primary" /> Accomplishment report</h2>
            <p className="text-xs text-brand-ink/50">Per barangay for the selected period. Residents and budget are as of today. Click a column to sort.</p>
          </div>
          <ExportReportButton reportName="Accomplishment Report" auditKey="admin-accomplishment" periods={['week', 'month', 'quarter', 'year', 'custom']} disabled={rows.length === 0} build={buildAccomplishment} />
        </div>

        {acc?.error && <p className="text-sm text-red-600 mb-3">{acc.error}</p>}
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <label className="relative flex-1 min-w-48 max-w-sm">
            <span className="sr-only">Search barangays</span>
            <IconSearch size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-ink/40" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search barangay…" className="w-full pl-9 pr-9 py-2 text-sm rounded-xl border border-brand-ink/15 bg-white" />
            {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-3 top-1/2 -translate-y-1/2 text-brand-ink/40"><IconX size={14} /></button>}
          </label>
          <label className="flex items-center gap-2 text-xs text-brand-ink/65 cursor-pointer select-none">
            <input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} className="accent-brand-primary" /> Only barangays with activity
          </label>
          <span className="ml-auto text-xs text-brand-ink/45">{visibleRows.length} of {rows.length} barangays</span>
        </div>

        {!acc ? <div className="h-40 rounded-xl bg-brand-ink/5 animate-pulse" /> : rows.length === 0 ? <p className="text-sm text-brand-ink/50">No barangays found.</p> : (
          <div className="overflow-x-auto -mx-2">
            <table className="w-full text-sm min-w-[760px]">
              <thead>
                <tr className="text-left text-[11px] text-brand-ink/50 uppercase tracking-wide">
                  {COLS.map(([k, l]) => (
                    <th key={k} className={`px-2 pb-2 font-medium ${k === 'name' ? '' : 'text-right'}`} aria-sort={sort[0] === k ? (sort[1] === 'asc' ? 'ascending' : 'descending') : 'none'}>
                      <button type="button" onClick={() => toggleSort(k)} className={`inline-flex items-center gap-1 hover:text-brand-ink ${k === 'name' ? '' : 'flex-row-reverse'}`}>{l} <SortIcon k={k} sort={sort} /></button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((r) => (
                  <tr key={r.barangay_id} className="border-t border-brand-ink/[0.07] hover:bg-brand-bg/60">
                    <td className="px-2 py-2.5 font-medium">{r.name}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-brand-ink/70">{r.resident_count}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-brand-ink/70">{r.new_residents || '—'}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-brand-ink/70">{r.session_count}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-brand-ink/70">{r.completed_session_count}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-brand-ink/70">{peso(r.care_credits_issued)}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-brand-ink/70">{peso(r.care_credits_used)}</td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-brand-ink/70">{r.budget_funded > 0 ? peso(r.budget_remaining) : '—'}</td>
                    <td className="px-2 py-2.5 text-right">
                      {r.utilization == null ? <span className="text-brand-ink/35">No funding</span> : (
                        <span className="inline-flex items-center gap-2 justify-end">
                          <span className="w-16 h-1.5 rounded-full bg-brand-ink/10 overflow-hidden"><span className="block h-full rounded-full" style={{ width: `${Math.min(100, r.utilization)}%`, background: C.green }} /></span>
                          <span className="tabular-nums text-xs text-brand-ink/70 w-9 text-right">{r.utilization}%</span>
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-brand-ink/15 font-semibold">
                  <td className="px-2 py-2.5">Total</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{totals.resident_count}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{totals.new_residents}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{totals.session_count}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{totals.completed_session_count}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{peso(totals.care_credits_issued)}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{peso(totals.care_credits_used)}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums">{peso(totals.budget_remaining)}</td>
                  <td className="px-2 py-2.5 text-right tabular-nums text-xs">{totals.utilization != null ? `${totals.utilization}%` : '—'}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      <section className="bg-brand-surface rounded-2xl shadow-sm p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="font-display text-base font-semibold flex items-center gap-1.5"><IconMap2 size={16} className="text-brand-primary" /> Mental health heatmap — all barangays</h2>
            <p className="text-xs text-brand-ink/50">Risk band = share of monitored residents flagged in the window. Barangays with too few monitored residents aren't rated, to protect privacy.</p>
          </div>
          <div className="flex gap-1 bg-brand-bg rounded-full p-1" role="group" aria-label="Heatmap window">
            {HEATMAP_RANGES.map(([k, l]) => (
              <button key={k} type="button" aria-pressed={heatmapRange === k} onClick={() => { playClick(); setHeatmapRange(k); }}
                className={`text-xs font-medium px-3 py-1.5 rounded-full ${heatmapRange === k ? 'bg-brand-primary text-white' : 'text-brand-ink/65 hover:bg-brand-ink/5'}`}>{l}</button>
            ))}
          </div>
        </div>
        {heatmap?.error && <p className="text-sm text-red-600 mb-3">{heatmap.error}</p>}
        {!heatmap ? <div className="h-40 rounded-xl bg-brand-ink/5 animate-pulse" /> : !Array.isArray(heatmap.data) || heatmap.data.length === 0 ? <p className="text-sm text-brand-ink/50">No barangays found.</p> : (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2">
            {heatmap.data.map((b) => {
              const st = RISK_STYLE[b.risk_band] || RISK_STYLE.no_data;
              return (
                <div key={b.barangay_id} className={`rounded-xl px-2.5 py-3 ${st.bg} ${st.text}`} title={`${b.name}: ${st.label}`}>
                  <p className="text-xs font-semibold leading-tight truncate">{b.name}</p>
                  <p className="text-[10px] opacity-75 mt-0.5 leading-snug">
                    {b.suppressed ? `Too few to rate (<${b.min_group_size} monitored)` : b.monitored_count === 0 ? `No data · ${b.resident_count} registered` : `${b.high_risk_count} of ${b.monitored_count} monitored flagged`}
                  </p>
                </div>
              );
            })}
          </div>
        )}
        <div className="flex flex-wrap gap-3 mt-4 text-[11px] text-brand-ink/55">
          {Object.entries(RISK_STYLE).map(([k, s]) => <span key={k} className="flex items-center gap-1.5"><span className={`w-2.5 h-2.5 rounded-sm ${s.bg}`} /> {s.label}</span>)}
        </div>
      </section>
      <section className="mt-10" aria-label="Citywide age and risk demographics">
        <AgeRiskAnalytics endpoint="/admin/age-analytics" scope="city" exportable title="Citywide Age & Mental Health Risk Demographics" orgOf={() => 'Cebu City — all barangays'} />
      </section>
      <section className="mt-10" aria-labelledby="sub-analytics-title">
        <h2 id="sub-analytics-title" className="font-display text-xl font-semibold">Subscription Analytics</h2>
        <p className="text-sm text-brand-ink/60 mb-4">Subscription and session earnings with their own date and account filters. Download the same figures as PDF or Excel.</p>
        <FinanceDashboard mode="reports" />
      </section>
    </AdminLayout>
  );
}

export default AdminReports;
