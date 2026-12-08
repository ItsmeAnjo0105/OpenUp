import { useEffect, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { IconAlertTriangle, IconLock, IconTrendingUp, IconTrendingDown, IconMinus, IconUsers, IconInfoCircle } from '@tabler/icons-react';
import LguLayout from '../components/LguLayout';
import LguTopBar from '../components/LguTopBar';
import { API_URL, authHeader, getStoredUser } from '../config';
import { lguRoleOf } from '../utils/lguAccess';

// Risk Alerts SUMMARY for GAD / SK personnel: barangay totals only. No names,
// reference IDs, case details or links to residents -- those stay with the LGU
// Administrator. Any count under 5 is shown as "Fewer than 5".
const PRIORITY = [
  ['critical', 'Critical', 'bg-red-100 text-red-800'],
  ['high', 'High', 'bg-orange-100 text-orange-800'],
  ['moderate', 'Moderate', 'bg-amber-100 text-amber-800'],
  ['low', 'Low', 'bg-emerald-100 text-emerald-800'],
];
const RANGES = [['week', 'Last 7 days'], ['month', 'Last 30 days'], ['quarter', 'Last 90 days']];
const shown = (n) => (n == null ? 'Fewer than 5' : n.toLocaleString());
const day = (s) => new Date(`${s}T12:00:00+08:00`).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });

function Tile({ label, value, hint, tone }) {
  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-5">
      <p className="text-xs font-medium text-brand-ink/55">{label}</p>
      <p className={`mt-2 font-semibold ${value == null ? 'text-base text-brand-ink/50' : `text-2xl ${tone || ''}`}`}>{shown(value)}</p>
      {hint && <p className="text-xs text-brand-ink/45 mt-1">{hint}</p>}
    </div>
  );
}

function WeekTip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const w = payload[0].payload;
  return (
    <div className="bg-white rounded-xl shadow-md border border-brand-ink/10 px-3 py-2 text-xs">
      <p className="font-semibold">{day(w.from)} – {day(w.to)}</p>
      <p className="text-brand-ink/70 mt-0.5">{w.alerts == null ? 'Fewer than 5 alerts (hidden for privacy)' : `${w.alerts} alerts`}</p>
    </div>
  );
}

function LguRiskSummary() {
  const role = lguRoleOf(getStoredUser());
  const [range, setRange] = useState('month');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    fetch(`${API_URL}/lgu/me/risk-summary?range=${range}`, { headers: authHeader() })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => { if (!alive) return; if (ok) { setData(d); setError(''); } else setError(d.error || 'Could not load the summary.'); })
      .catch(() => alive && setError('Could not reach the server.'));
    return () => { alive = false; };
  }, [range]);

  const trend = data?.trend;
  const TrendIcon = !trend ? IconMinus : trend.change_pct > 0 ? IconTrendingUp : trend.change_pct < 0 ? IconTrendingDown : IconMinus;
  const chart = (data?.weekly || []).map((w) => ({ ...w, label: day(w.from), value: w.alerts ?? 0 }));

  return (
    <LguLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2"><IconAlertTriangle size={22} className="text-brand-primary" /> Risk Alerts Summary</h1>
          <p className="text-brand-ink/60 text-sm">Barangay totals only, to help plan programs. Individual alerts stay with the LGU Administrator.</p>
        </div>
        <LguTopBar />
      </div>

      <div className="flex flex-wrap items-center gap-2 mt-6" role="tablist" aria-label="Period">
        {RANGES.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={range === k} onClick={() => setRange(k)}
            className={`text-xs font-medium px-3 py-1.5 rounded-full border ${range === k ? 'bg-brand-primary text-white border-brand-primary' : 'bg-brand-surface border-brand-ink/15 text-brand-ink/70'}`}>{l}</button>
        ))}
      </div>

      {error && <p className="text-sm text-red-600 mt-4">{error}</p>}
      {!data && !error && <p className="text-sm text-brand-ink/50 mt-4">Loading…</p>}

      {data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mt-4">
            <Tile label="Risk alerts" value={data.alerts.total} hint={`${day(data.range.from)} – ${day(data.range.to)}`} />
            <Tile label="High + Critical alerts" value={data.high_and_critical} tone="text-red-700" />
            <Tile label="Residents with alerts" value={data.residents_with_alerts} hint={`of ${data.registered_residents.toLocaleString()} registered`} />
            <div className="bg-brand-surface rounded-2xl shadow-sm p-5">
              <p className="text-xs font-medium text-brand-ink/55">Compared with the previous period</p>
              {trend ? (
                <p className={`mt-2 text-2xl font-semibold flex items-center gap-1.5 ${trend.change_pct > 0 ? 'text-red-700' : trend.change_pct < 0 ? 'text-emerald-700' : ''}`}>
                  <TrendIcon size={22} /> {trend.change_pct > 0 ? '+' : ''}{trend.change_pct}%
                </p>
              ) : <p className="mt-2 text-base font-semibold text-brand-ink/50">Not enough alerts to compare</p>}
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-[1fr_340px] mt-4">
            <section className="bg-brand-surface rounded-2xl shadow-sm p-5">
              <h2 className="font-display text-base font-semibold">Alerts per week (last 8 weeks)</h2>
              <p className="text-xs text-brand-ink/50 mb-3">Weeks with fewer than 5 alerts show as empty to protect privacy.</p>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chart} margin={{ top: 6, right: 6, bottom: 0, left: -18 }}>
                    <CartesianGrid vertical={false} stroke="#1C242014" />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#1C242099' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#1C242099' }} axisLine={false} tickLine={false} />
                    <Tooltip content={<WeekTip />} cursor={{ fill: '#2F5D500F' }} />
                    <Bar dataKey="value" fill="#2F5D50" radius={[4, 4, 0, 0]} maxBarSize={36} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </section>
            <div className="space-y-4">
              <section className="bg-brand-surface rounded-2xl shadow-sm p-5">
                <h2 className="font-display text-base font-semibold">Alerts by level</h2>
                <ul className="mt-3 space-y-2 text-sm">
                  {PRIORITY.map(([k, l, pill]) => (
                    <li key={k} className="flex items-center justify-between gap-2">
                      <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${pill}`}>{l}</span>
                      <span className={data.alerts[k] == null ? 'text-xs text-brand-ink/50' : 'font-semibold tabular-nums'}>{shown(data.alerts[k])}</span>
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-brand-ink/50 mt-3">Open cases being followed up: <b className="text-brand-ink/75">{shown(data.open_cases)}</b></p>
              </section>
              <section className={`rounded-2xl shadow-sm p-5 ${role === 'sk' ? 'bg-sky-50/70 ring-1 ring-sky-200' : 'bg-brand-surface'}`}>
                <h2 className="font-display text-base font-semibold flex items-center gap-1.5"><IconUsers size={17} className="text-brand-primary" /> Residents with alerts by age</h2>
                <ul className="mt-3 space-y-2 text-sm">
                  {[['youth', 'Youth (15–30, SK range)'], ['adult', 'Adults (31 and older)'], ['unknown', 'No birthdate on file']].map(([k, l]) => (
                    <li key={k} className="flex items-center justify-between gap-2">
                      <span className={k === 'youth' && role === 'sk' ? 'font-medium' : 'text-brand-ink/70'}>{l}</span>
                      <span className={data.by_age_group[k] == null ? 'text-xs text-brand-ink/50' : 'font-semibold tabular-nums'}>{shown(data.by_age_group[k])}</span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </div>

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <p className="text-xs text-brand-ink/60 bg-brand-surface rounded-2xl shadow-sm p-4 flex gap-2"><IconLock size={15} className="shrink-0 mt-px" /> No names, reference numbers or case details are shown here. If a situation needs your office (for example a VAWC concern), the LGU Administrator refers that specific case to you.</p>
            <p className="text-xs text-brand-ink/60 bg-brand-surface rounded-2xl shadow-sm p-4 flex gap-2"><IconInfoCircle size={15} className="shrink-0 mt-px" /> Alerts come from residents' own check-ins, screenings and crisis events. They are monitoring signals, not diagnoses. Counts under {data.min_group_size} are hidden so nobody can be identified.</p>
          </div>
        </>
      )}
    </LguLayout>
  );
}

export default LguRiskSummary;
