import { useEffect, useMemo, useState } from 'react';
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { Baby, User, UserRound, HelpCircle, Activity, Trophy, Lightbulb, ShieldCheck, TrendingUp, TrendingDown, Minus, Search } from 'lucide-react';
import ExportReportButton from './ExportReportButton';
import { getJson } from '../utils/resourceApi';
import { AGE_GROUPS, AGE_LABEL, AGE_SHORT, AGE_COLOR, RISK_LEVELS, RISK_LABEL, RISK_COLOR, shown, fewer, ageReportBuilder } from '../utils/ageReport';

// Age-based classification and mental health risk demographics (aggregates only).
//   endpoint   '/lgu/me/age-analytics' | '/admin/age-analytics' | '/psychologists/me/patient-age-analytics'
//   scope      'barangay' | 'city' | 'patients'
//   exportable shows the Export Report button (LGU / Super Admin)
const PERIODS = [['week', 'This Week'], ['month', 'This Month'], ['quarter', 'This Quarter']];
const GROUP_ICON = { minor: Baby, adult: User, senior: UserRound, unclassified: HelpCircle };

function Card({ icon: Icon, tone, label, value, sub, active, onClick }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag type={onClick ? 'button' : undefined} onClick={onClick} aria-pressed={onClick ? active : undefined}
      className={`text-left bg-brand-surface rounded-2xl shadow-sm p-4 min-w-0 border-2 transition-colors ${active ? 'border-brand-primary' : 'border-transparent'} ${onClick ? 'hover:border-brand-primary/30' : ''}`}>
      <div className="flex items-center gap-2 text-xs text-brand-ink/60"><span className={`w-8 h-8 rounded-lg flex items-center justify-center ${tone}`}><Icon size={16} /></span> <span className="truncate">{label}</span></div>
      <p className="font-display text-2xl font-semibold mt-2">{value}</p>
      {sub && <p className="text-[11px] text-brand-ink/50 mt-0.5">{sub}</p>}
    </Tag>
  );
}

function RiskTip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <div className="bg-white rounded-xl shadow-lg border border-brand-ink/10 px-3 py-2 text-xs">
      <p className="font-semibold mb-1">{label}</p>
      {RISK_LEVELS.slice().reverse().map((l) => (
        <p key={l} className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full" style={{ background: RISK_COLOR[l] }} /> {RISK_LABEL[l]}: <b>{row[`${l}_n`]}</b> ({row[l]}%)</p>
      ))}
    </div>
  );
}

function AgeRiskAnalytics({ endpoint, scope, exportable, title = 'Age & Mental Health Risk Demographics', orgOf, onSelectBarangay }) {
  const [range, setRange] = useState('month');
  const [state, setState] = useState({ key: null, data: null, error: '' });
  const [group, setGroup] = useState(null); // selected age group
  const [rankGroup, setRankGroup] = useState('all');
  const [rankLevel, setRankLevel] = useState('hc');
  const [rankSearch, setRankSearch] = useState('');
  const [brgy, setBrgy] = useState(null);

  useEffect(() => {
    let on = true;
    getJson(`${endpoint}?range=${range}`).then(({ data, error }) => { if (on) setState({ key: range, data: data || null, error: error || '' }); });
    return () => { on = false; };
  }, [endpoint, range]);

  const d = state.data;
  const loading = state.key !== range;
  const s = d?.summary;
  const min = d?.min_group_size || 5;
  const noun = d?.period?.noun || range;

  const chartRows = useMemo(() => (s ? AGE_GROUPS.filter((k) => s.groups[k].levels && s.groups[k].monitored > 0).map((k) => ({
    name: AGE_SHORT[k], key: k,
    ...Object.fromEntries(RISK_LEVELS.map((l) => [l, s.groups[k].levels[l].pct ?? 0])),
    ...Object.fromEntries(RISK_LEVELS.map((l) => [`${l}_n`, s.groups[k].levels[l].count])),
  })) : []), [s]);

  const ranking = useMemo(() => {
    if (!d?.barangays) return [];
    const q = rankSearch.trim().toLowerCase();
    const metric = (b) => {
      const src = rankGroup === 'all' ? b : b.groups[rankGroup];
      if (!src || src.suppressed || !src.levels) return null;
      return rankLevel === 'hc' ? src.hc_pct : src.levels[rankLevel]?.pct ?? null;
    };
    return d.barangays.filter((b) => !q || b.name.toLowerCase().includes(q))
      .map((b) => ({ ...b, metric: metric(b) }))
      .sort((a, b) => (b.metric ?? -1) - (a.metric ?? -1) || a.name.localeCompare(b.name));
  }, [d, rankGroup, rankLevel, rankSearch]);
  const selBrgy = d?.barangays?.find((b) => b.barangay_id === brgy) || null;

  if (state.error) return <p className="text-sm text-red-600 bg-red-50 rounded-xl px-4 py-2.5">{state.error}</p>;
  if (!d) return <div className="h-72 rounded-2xl bg-brand-surface animate-pulse" />;

  const g = (k) => s.groups[k];
  const regValue = (k) => (g(k).registered == null ? fewer(min) : g(k).registered);
  const regSub = (k) => (g(k).registered == null ? 'Hidden to protect minors' : `${shown(g(k).registered_pct, '%')} of registered${g(k).suppressed ? ' · too few monitored to rate' : g(k).monitored != null ? ` · ${g(k).monitored} monitored` : ''}`);
  const most = s.most_affected;
  const metricLabel = rankLevel === 'hc' ? 'High + Critical %' : `${RISK_LABEL[rankLevel]} %`;
  const sel = group ? g(group) : null;

  return (
    <section className={`space-y-4 transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-semibold">{title}</h2>
          <p className="text-xs text-brand-ink/55 mt-0.5">
            {scope === 'patients' ? `Your ${d.patients} patient${d.patients === 1 ? '' : 's'} only` : scope === 'city' ? 'All barangays' : `Barangay ${d.barangay?.name || ''}`} · {d.period.label} · totals only
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {PERIODS.map(([k, label]) => (
            <button key={k} type="button" onClick={() => setRange(k)} className={`text-xs font-medium px-3.5 py-2 rounded-full ${range === k ? 'bg-brand-primary text-white' : 'border border-brand-ink/15 text-brand-ink/70 hover:bg-brand-ink/5'}`}>{label}</button>
          ))}
          {exportable && <ExportReportButton reportName="Age & Mental Health Risk Demographics Report" auditKey={`${scope}-age-demographics`} periods={['week', 'month', 'quarter', 'year', 'custom']} build={ageReportBuilder(endpoint, orgOf)} />}
        </div>
      </div>

      {/* Demographics overview */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
        {AGE_GROUPS.map((k) => {
          const Icon = GROUP_ICON[k];
          return <Card key={k} icon={Icon} tone={k === 'minor' ? 'bg-violet-50 text-violet-700' : k === 'adult' ? 'bg-sky-50 text-sky-700' : 'bg-teal-50 text-teal-700'} label={`Total ${AGE_LABEL[k]}`} value={regValue(k)} sub={regSub(k)} active={group === k} onClick={() => setGroup(group === k ? null : k)} />;
        })}
        <Card icon={HelpCircle} tone="bg-gray-100 text-gray-600" label="Unclassified" value={g('unclassified').registered ?? '—'} sub={`${shown(g('unclassified').registered_pct, '%')} · no birthdate on file`} />
        <Card icon={Activity} tone="bg-emerald-50 text-emerald-700" label="Total monitored" value={s.monitored ?? fewer(min)} sub={`of ${s.registered} registered this ${noun}`} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        {/* Risk by age group */}
        <div className="bg-brand-surface rounded-2xl shadow-sm p-4 sm:p-5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-sm">Mental health risk by age group</h3>
            {most && <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-red-50 text-red-700 inline-flex items-center gap-1"><Trophy size={12} /> Most affected: {AGE_SHORT[most.group]} · {most.hc_pct}% High + Critical</span>}
          </div>
          <p className="text-[11px] text-brand-ink/50 mt-0.5">Share of each group's monitored residents at each level (so groups of different sizes compare fairly). Click a bar for its numbers.</p>
          {chartRows.length === 0 ? (
            <p className="text-sm text-brand-ink/55 py-10 text-center">No age group has at least {min} monitored residents this {noun} yet.</p>
          ) : (
            <div className="h-56 mt-3">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartRows} layout="vertical" margin={{ left: 8, right: 16 }} onClick={(e) => e?.activePayload?.[0] && setGroup(e.activePayload[0].payload.key)}>
                  <CartesianGrid horizontal={false} stroke="#E4EAE6" />
                  <XAxis type="number" domain={[0, 100]} unit="%" tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="name" width={64} tick={{ fontSize: 12 }} />
                  <Tooltip content={<RiskTip />} cursor={{ fill: 'rgba(47,93,80,0.06)' }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} formatter={(v) => RISK_LABEL[v]} />
                  {RISK_LEVELS.map((l, i) => <Bar key={l} dataKey={l} stackId="r" fill={RISK_COLOR[l]} stroke="#fff" strokeWidth={1} radius={i === RISK_LEVELS.length - 1 ? [0, 4, 4, 0] : 0} className="cursor-pointer" />)}
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          <div className="overflow-x-auto mt-3">
            <table className="w-full text-xs min-w-[520px]">
              <thead><tr className="text-brand-ink/50 text-left"><th className="py-1.5 font-medium">Age group</th><th className="font-medium text-right">Monitored</th>{RISK_LEVELS.map((l) => <th key={l} className="font-medium text-right">{RISK_LABEL[l]}</th>)}<th className="font-medium text-right">Flagged</th><th className="font-medium text-right">High + Crit.</th></tr></thead>
              <tbody>
                {AGE_GROUPS.map((k) => (
                  <tr key={k} onClick={() => setGroup(k)} className={`border-t border-brand-ink/8 cursor-pointer ${group === k ? 'bg-brand-primary/5' : 'hover:bg-brand-ink/3'} ${most?.group === k ? 'font-semibold' : ''}`}>
                    <td className="py-2">{AGE_SHORT[k]}{most?.group === k ? ' ★' : ''}</td>
                    {g(k).suppressed ? <td colSpan={8} className="text-right text-brand-ink/50">Fewer than {min} monitored — hidden to protect privacy</td>
                      : !g(k).levels || !g(k).monitored ? <td colSpan={8} className="text-right text-brand-ink/45">No monitored residents this {noun}</td> : (
                        <>
                          <td className="text-right">{g(k).monitored}</td>
                          {RISK_LEVELS.map((l) => <td key={l} className="text-right">{g(k).levels[l].count} <span className="text-brand-ink/45">({g(k).levels[l].pct ?? 0}%)</span></td>)}
                          <td className="text-right">{g(k).flagged}</td>
                          <td className="text-right">{shown(g(k).hc_pct, '%')}</td>
                        </>
                      )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Selected group / trends */}
        <div className="bg-brand-surface rounded-2xl shadow-sm p-4 sm:p-5 min-w-0">
          <h3 className="font-semibold text-sm">High + Critical trend by age group</h3>
          <p className="text-[11px] text-brand-ink/50 mt-0.5">Is risk rising or falling? Last 6 periods of the same length.</p>
          {d.trend.filter((t) => t.all != null).length < 2 && (
            <p className="text-[11px] text-amber-700 bg-amber-50 rounded-lg px-2.5 py-1.5 mt-2">Not enough history yet — the trend fills in as residents keep checking in each {noun}.</p>
          )}
          <div className="h-48 mt-3">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={d.trend} margin={{ left: -12, right: 8 }}>
                <CartesianGrid stroke="#E4EAE6" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 9 }} interval="preserveStartEnd" />
                <YAxis unit="%" tick={{ fontSize: 10 }} domain={[0, 'auto']} />
                <Tooltip formatter={(v, n) => [v == null ? 'Not enough data' : `${v}%`, n === 'all' ? 'All monitored' : AGE_SHORT[n]]} />
                <Legend wrapperStyle={{ fontSize: 11 }} formatter={(v) => (v === 'all' ? 'All monitored' : AGE_SHORT[v])} />
                <Line dataKey="all" stroke={AGE_COLOR.all} strokeDasharray="4 3" strokeWidth={2} dot={{ r: 3 }} connectNulls />
                {AGE_GROUPS.map((k) => <Line key={k} dataKey={k} stroke={AGE_COLOR[k]} strokeWidth={group && group !== k ? 1 : 2.5} strokeOpacity={group && group !== k ? 0.35 : 1} dot={{ r: 3 }} connectNulls />)}
              </LineChart>
            </ResponsiveContainer>
          </div>
          {sel && (
            <div className="mt-3 rounded-xl bg-brand-bg p-3 text-sm">
              <p className="font-semibold">{AGE_LABEL[group]}</p>
              {sel.suppressed ? <p className="text-xs text-brand-ink/60 mt-1">Fewer than {min} monitored residents this {noun}, so their risk figures are hidden.</p>
                : !sel.levels || !sel.monitored ? <p className="text-xs text-brand-ink/60 mt-1">No monitored residents in this group this {noun}.</p> : (
                  <p className="text-xs text-brand-ink/70 mt-1 leading-relaxed">
                    {sel.monitored} monitored · {sel.flagged} flagged · <b>{shown(sel.hc_pct, '%')}</b> at High or Critical
                    {sel.previous_hc_pct != null && <> (previous {noun}: {sel.previous_hc_pct}%)</>}.
                  </p>
                )}
            </div>
          )}
        </div>
      </div>

      {/* Most at-risk barangays */}
      {d.barangays && (
        <div className="bg-brand-surface rounded-2xl shadow-sm p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-sm">Most at-risk barangays</h3>
            <div className="flex flex-wrap items-center gap-2">
              <select value={rankGroup} onChange={(e) => setRankGroup(e.target.value)} aria-label="Age group" className="border border-brand-ink/15 rounded-full px-3 py-1.5 text-xs bg-white">
                <option value="all">All ages</option>
                {AGE_GROUPS.map((k) => <option key={k} value={k}>{AGE_SHORT[k]}</option>)}
              </select>
              <select value={rankLevel} onChange={(e) => setRankLevel(e.target.value)} aria-label="Risk level" className="border border-brand-ink/15 rounded-full px-3 py-1.5 text-xs bg-white">
                <option value="hc">High + Critical</option>
                {RISK_LEVELS.slice().reverse().map((l) => <option key={l} value={l}>{RISK_LABEL[l]}</option>)}
              </select>
              <div className="relative">
                <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-ink/40" />
                <input value={rankSearch} onChange={(e) => setRankSearch(e.target.value)} placeholder="Barangay…" aria-label="Filter barangay" className="border border-brand-ink/15 rounded-full pl-8 pr-3 py-1.5 text-xs w-36" />
              </div>
            </div>
          </div>
          <p className="text-[11px] text-brand-ink/50 mt-0.5">Ranked by {metricLabel.toLowerCase()} of monitored residents{rankGroup !== 'all' ? ` among ${AGE_SHORT[rankGroup].toLowerCase()}` : ''}. Barangays with too few monitored residents are listed last, without figures.</p>
          <div className="overflow-x-auto mt-3">
            <table className="w-full text-xs min-w-[720px]">
              <thead><tr className="text-brand-ink/50 text-left"><th className="py-1.5 font-medium w-8">#</th><th className="font-medium">Barangay</th><th className="font-medium text-right">Registered</th><th className="font-medium text-right">Monitored</th><th className="font-medium text-right">Flagged</th><th className="font-medium text-right">{metricLabel}</th><th className="font-medium pl-4">Most affected age group</th><th className="font-medium text-right">Vs previous</th></tr></thead>
              <tbody>
                {ranking.map((b, i) => {
                  const Trend = b.change == null ? Minus : b.change > 0 ? TrendingUp : b.change < 0 ? TrendingDown : Minus;
                  const rated = b.monitored != null;
                  return (
                    <tr key={b.barangay_id} onClick={() => { setBrgy(b.barangay_id); onSelectBarangay?.(b.barangay_id); }} className={`border-t border-brand-ink/8 cursor-pointer ${brgy === b.barangay_id ? 'bg-brand-primary/5' : 'hover:bg-brand-ink/3'}`}>
                      <td className="py-2 text-brand-ink/45">{b.metric != null ? i + 1 : '—'}</td>
                      <td className="font-medium">{b.name}{d.barangay?.barangay_id === b.barangay_id ? ' (You)' : ''}</td>
                      <td className="text-right">{b.registered}</td>
                      <td className="text-right">{rated ? b.monitored : b.suppressed ? fewer(min) : 0}</td>
                      <td className="text-right">{rated ? b.flagged : '—'}</td>
                      <td className="text-right font-semibold">{b.metric != null ? `${b.metric}%` : <span className="font-normal text-brand-ink/45">{b.suppressed ? 'Too few to rate' : 'No data'}</span>}</td>
                      <td className="pl-4">{b.most_affected ? `${AGE_SHORT[b.most_affected.group]} (${b.most_affected.hc_pct}%)` : '—'}</td>
                      <td className="text-right"><span className={`inline-flex items-center gap-1 ${b.change > 0 ? 'text-red-600' : b.change < 0 ? 'text-green-700' : 'text-brand-ink/45'}`}><Trend size={13} /> {b.change == null ? '—' : `${b.change > 0 ? '+' : ''}${b.change} pts`}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {selBrgy && (
            <div className="mt-3 rounded-xl bg-brand-bg p-3">
              <p className="text-sm font-semibold">{selBrgy.name} — age groups</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2 text-xs">
                {[...AGE_GROUPS, 'unclassified'].map((k) => {
                  const x = selBrgy.groups[k];
                  return (
                    <div key={k} className="rounded-lg bg-white px-3 py-2">
                      <p className="text-brand-ink/55">{AGE_SHORT[k]}</p>
                      <p className="font-semibold">{x.registered == null ? fewer(min) : `${x.registered} registered`}</p>
                      {k !== 'unclassified' && <p className="text-brand-ink/60">{x.suppressed ? 'Too few to rate' : x.hc_pct == null ? 'No monitored residents' : `${x.hc_pct}% High + Critical`}</p>}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Recommendations */}
      {s.recommendations.length > 0 && (
        <div className="bg-brand-surface rounded-2xl shadow-sm p-4 sm:p-5">
          <h3 className="font-semibold text-sm flex items-center gap-1.5"><Lightbulb size={16} className="text-brand-primary" /> Suggested programs</h3>
          <div className="grid gap-2.5 sm:grid-cols-2 mt-3">
            {s.recommendations.map((r) => (
              <div key={r.program} className="rounded-xl border border-brand-ink/8 p-3">
                <p className="text-sm font-semibold flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full" style={{ background: AGE_COLOR[r.group] || AGE_COLOR.all }} /> {r.program}
                </p>
                <p className="text-xs text-brand-ink/65 mt-1 leading-relaxed">{r.reason}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      <p className="text-[11px] text-brand-ink/50 flex items-start gap-1.5"><ShieldCheck size={13} className="shrink-0 mt-px" /> {d.note} Ages come from registered birthdates; no birthdate, exact age or personal record is shown.</p>
    </section>
  );
}

export default AgeRiskAnalytics;
