import { useEffect, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { IconArrowUpRight, IconArrowDownRight, IconMinus } from '@tabler/icons-react';
import { API_URL, authHeader } from '../config';

// Barangay engagement: how many DIFFERENT residents logged at least one mood
// check-in per week or month (GET /lgu/me/engagement). Counts only -- the
// server never sends names or moods for this chart.

const BAR = '#2F5D50'; // brand primary
const BAR_PARTIAL = '#8DAA9F'; // same hue, lighter: the current period, still in progress
const GRID = '#E4EAE6';
const VIEWS = [
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
  { key: 'yearly', label: 'Yearly' },
];
const SUMMARY_LABELS = {
  weekly: { current: 'Active residents this week', previous: 'Active residents last week', change: 'Change vs last week' },
  monthly: { current: 'Active residents this month', previous: 'Active residents last month', change: 'Change vs last month' },
  yearly: { current: (y) => `Active residents in ${y}`, previous: (y) => `Same period in ${y - 1}`, change: (y) => `Change vs ${y - 1}` },
};
const SUBTITLE = {
  weekly: 'Weekly active residents based on submitted mood check-ins.',
  monthly: 'Monthly active residents based on submitted mood check-ins.',
  yearly: 'Active residents per month in the selected year, based on submitted mood check-ins.',
};

const label = (v, year) => (typeof v === 'function' ? v(year) : v);

function SummaryCard({ title, value, hint, children }) {
  return (
    <div className="rounded-xl border border-brand-ink/8 bg-brand-bg/60 px-4 py-3 min-w-0">
      <p className="text-xs text-brand-ink/55 truncate">{title}</p>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="font-display text-2xl font-semibold text-brand-ink tabular-nums">{value}</span>
        {children}
      </div>
      {hint && <p className="text-[11px] text-brand-ink/45 mt-0.5 truncate">{hint}</p>}
    </div>
  );
}

function ChangeValue({ pct }) {
  if (pct == null) return <span className="font-display text-2xl font-semibold text-brand-ink/40">—</span>;
  const Icon = pct > 0 ? IconArrowUpRight : pct < 0 ? IconArrowDownRight : IconMinus;
  return (
    <span className="inline-flex items-center gap-1 font-display text-2xl font-semibold text-brand-ink tabular-nums">
      <Icon size={20} className="text-brand-primary shrink-0" aria-hidden="true" />
      {pct > 0 ? '+' : ''}{pct}%
    </span>
  );
}

function ChartTooltip({ active, payload, format }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-xl bg-white shadow-lg border border-brand-ink/10 px-3 py-2 text-xs">
      <p className="text-brand-ink/60">{p.range_label}</p>
      <p className="mt-0.5 font-semibold text-brand-ink">{p.future ? 'No data yet' : format(p)}</p>
    </div>
  );
}

// Default: the barangay engagement chart. Other dashboards (e.g. the
// psychologist's session activity) pass their own `config` with the same shape.
const lguConfig = (barangayName) => ({
  endpoint: '/lgu/me/engagement',
  title: `Barangay ${barangayName} Engagement`,
  subtitle: SUBTITLE,
  summaryLabels: SUMMARY_LABELS,
  valueKey: 'active_residents',
  seriesName: 'Active residents',
  tooltip: (p) => `${p.active_residents} active resident${p.active_residents === 1 ? '' : 's'}`,
  changeHint: 'Unique residents, not check-ins',
  noCompareHint: 'No check-ins in the earlier period to compare',
  emptyText: 'No mood check-ins from residents in this period yet.',
  footnote: (view) => `Each resident counts once per ${view === 'weekly' ? 'week' : 'month'}, however many check-ins they log. The lighter bar is the current ${view === 'weekly' ? 'week' : 'month'}, still in progress.`,
  errorText: 'Could not load engagement data.',
});

function EngagementChart({ barangayName, config }) {
  const cfg = config || lguConfig(barangayName);
  const [view, setView] = useState('weekly');
  const [year, setYear] = useState(null);
  // The response is stored with the request it answers, so a slow reply for
  // an old filter can never overwrite the current one.
  const [result, setResult] = useState({ key: null, data: null, error: '' });
  const requestKey = `${view}:${view === 'yearly' ? year || 'now' : ''}`;

  useEffect(() => {
    let cancelled = false;
    const q = new URLSearchParams({ view, ...(view === 'yearly' && year ? { year: String(year) } : {}) });
    fetch(`${API_URL}${cfg.endpoint}?${q}`, { headers: authHeader() })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (cancelled) return;
        setResult(ok ? { key: requestKey, data: d, error: '' } : { key: requestKey, data: null, error: d.error || cfg.errorText });
      })
      .catch(() => { if (!cancelled) setResult({ key: requestKey, data: null, error: 'Could not reach the server.' }); });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, year, requestKey]);

  const loading = result.key !== requestKey;
  const data = result.data; // keep showing the last data while the next loads
  const shownYear = data?.year;
  const labels = cfg.summaryLabels[data?.view || view];
  const series = data?.series || [];
  const hasAny = series.some((s) => s[cfg.valueKey] > 0);
  const lastIndex = series.reduce((idx, s, i) => (s.future ? idx : i), -1);

  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-base font-semibold">{cfg.title}</h2>
          <p className="text-xs text-brand-ink/50 mt-0.5">{cfg.subtitle[view]}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {view === 'yearly' && data?.available_years?.length > 0 && (
            <select
              aria-label="Year"
              value={year || shownYear || ''}
              onChange={(e) => setYear(Number(e.target.value))}
              className="text-xs font-medium rounded-full border border-brand-ink/15 bg-white px-3 py-1.5"
            >
              {data.available_years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          )}
          <div className="inline-flex rounded-full bg-brand-bg p-0.5" role="tablist" aria-label="Time range">
            {VIEWS.map((v) => (
              <button
                key={v.key}
                type="button"
                role="tab"
                aria-selected={view === v.key}
                onClick={() => setView(v.key)}
                className={`text-xs font-medium px-3 py-1.5 rounded-full transition-colors ${
                  view === v.key ? 'bg-brand-primary text-white shadow-sm' : 'text-brand-ink/60 hover:text-brand-ink'
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {result.error && !data ? (
        <p className="text-sm text-red-600 mt-6">{result.error}</p>
      ) : (
        <div className={`transition-opacity duration-200 ${loading ? 'opacity-60' : 'opacity-100'}`} aria-busy={loading}>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-5">
            <SummaryCard
              title={label(labels.current, shownYear)}
              value={data ? data.summary.current : '—'}
              hint={data?.summary.current_range && `${data.summary.current_range}${data.view === 'yearly' && shownYear !== new Date().getFullYear() ? '' : ' (so far)'}`}
            />
            <SummaryCard
              title={label(labels.previous, shownYear)}
              value={data ? data.summary.previous : '—'}
              hint={data?.summary.previous_range}
            />
            <SummaryCard
              title={label(labels.change, shownYear)}
              value={null}
              hint={data && data.summary.change_pct == null ? cfg.noCompareHint : cfg.changeHint}
            >
              <ChangeValue pct={data?.summary.change_pct} />
            </SummaryCard>
          </div>

          <div className="mt-6 h-56 sm:h-64 engagement-chart">
            {data && !hasAny ? (
              <div className="h-full flex items-center justify-center rounded-xl border border-dashed border-brand-ink/15">
                <p className="text-sm text-brand-ink/50">{cfg.emptyText}</p>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={series} margin={{ top: 8, right: 4, bottom: 0, left: -12 }} barCategoryGap="22%">
                  <CartesianGrid vertical={false} stroke={GRID} />
                  <XAxis dataKey="label" axisLine={false} tickLine={false} fontSize={11} tick={{ fill: 'rgba(28,36,32,0.6)' }} interval={0} tickMargin={8} />
                  <YAxis axisLine={false} tickLine={false} fontSize={11} tick={{ fill: 'rgba(28,36,32,0.5)' }} width={36} allowDecimals={false} domain={[0, (max) => Math.max(4, Math.ceil(max * 1.15))]} />
                  <Tooltip content={<ChartTooltip format={cfg.tooltip} />} cursor={{ fill: 'rgba(47,93,80,0.07)', radius: 6 }} />
                  <Bar dataKey={cfg.valueKey} name={cfg.seriesName} radius={[4, 4, 0, 0]} maxBarSize={44} animationDuration={450} animationEasing="ease-out">
                    {series.map((s, i) => (
                      <Cell key={s.start} fill={i === lastIndex && s.range_label.includes('so far') ? BAR_PARTIAL : BAR} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
          <p className="text-[11px] text-brand-ink/45 mt-2">{cfg.footnote(view)}</p>

          {/* Same numbers as a table for screen readers. */}
          <table className="sr-only">
            <caption>{cfg.seriesName} per {view === 'weekly' ? 'week' : 'month'}</caption>
            <thead><tr><th>Period</th><th>{cfg.seriesName}</th></tr></thead>
            <tbody>
              {series.map((s) => <tr key={s.start}><td>{s.range_label}</td><td>{s.future ? 'No data yet' : s[cfg.valueKey]}</td></tr>)}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default EngagementChart;
