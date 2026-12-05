import { useEffect, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine } from 'recharts';
import {
  IconChartBar, IconUsers, IconUserCheck, IconMoodSmile, IconMoodSad, IconTrendingUp, IconTrendingDown,
  IconMinus, IconCircleCheck, IconAlertTriangle, IconAlertOctagon, IconInfoCircle, IconTable, IconChartHistogram,
} from '@tabler/icons-react';
import LguLayout from '../components/LguLayout';
import LguTopBar from '../components/LguTopBar';
import ExportReportButton from '../components/ExportReportButton';
import { buildWellness } from '../utils/lguReports';
import { API_URL, authHeader } from '../config';

// Reading guide for the index. Status colors always ship with an icon + label.
const BANDS = [
  { min: 75, key: 'healthy', label: 'Healthy', icon: IconCircleCheck, cls: 'bg-green-50 text-green-800', note: 'Most residents who checked in are doing okay or better.' },
  { min: 50, key: 'watch', label: 'Watch', icon: IconAlertTriangle, cls: 'bg-amber-50 text-amber-800', note: 'A sizeable share of residents are struggling. Worth monitoring.' },
  { min: 0, key: 'attention', label: 'Needs attention', icon: IconAlertOctagon, cls: 'bg-rose-50 text-rose-800', note: 'Fewer than half of residents who checked in are doing okay.' },
];
const bandFor = (index) => (index == null ? null : BANDS.find((b) => index >= b.min));

// Diverging: greens for doing well, neutral for okay, warm for struggling.
const LEVEL_COLORS = { 5: '#1F3F36', 4: '#4E8371', 3: '#A3ACA7', 2: '#D08A3C', 1: '#B4473F' };

const fmtDate = (iso, opts = { month: 'short', day: 'numeric' }) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-PH', opts);
const pct = (n, d) => (d > 0 ? Math.round((n / d) * 100) : 0);

function StatTile({ icon: Icon, label, value, sub }) {
  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-5">
      <div className="flex items-center gap-2 text-brand-ink/55 text-xs font-medium">
        <Icon size={15} className="text-brand-primary" /> {label}
      </div>
      <p className="text-2xl font-semibold mt-2">{value}</p>
      {sub && <p className="text-xs text-brand-ink/50 mt-1">{sub}</p>}
    </div>
  );
}

function WeekTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const w = payload[0].payload;
  return (
    <div className="bg-white rounded-xl shadow-md border border-brand-ink/10 px-3 py-2 text-xs">
      <p className="font-semibold text-brand-ink">
        {fmtDate(w.week_start)} – {fmtDate(w.week_end)}{w.is_current ? ' (this week)' : ''}
      </p>
      {w.checked_in === 0 ? (
        <p className="text-brand-ink/55 mt-1">No check-ins this week</p>
      ) : (
        <>
          <p className="text-brand-ink mt-1"><span className="font-semibold">{w.index}%</span> wellness index</p>
          <p className="text-brand-ink/60">{w.okay_or_better} of {w.checked_in} residents okay or better</p>
        </>
      )}
    </div>
  );
}

function LguWellnessIndex() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [showTable, setShowTable] = useState(false);

  useEffect(() => {
    fetch(`${API_URL}/lgu/me/wellness-index`, { headers: authHeader() })
      .then((res) => res.json().then((body) => ({ ok: res.ok, status: res.status, body })))
      .then(({ ok, status, body }) => {
        if (ok) setData(body);
        else if (status === 404 && !body?.error) setError('The server is running an older version. Restart the backend server and try again.');
        else setError(body?.error || 'Could not load the wellness index.');
      })
      .catch(() => setError('Could not reach the server.'));
  }, []);

  const band = bandFor(data?.index);
  const smallSample = data && data.checked_in_count > 0 && data.checked_in_count < data.small_sample_threshold;
  const weekly = (data?.weekly || []).map((w) => ({ ...w, label: fmtDate(w.week_start) }));
  const weeksWithData = weekly.filter((w) => w.checked_in > 0).length;
  const maxFactor = Math.max(1, ...(data?.factors || []).map((f) => f.residents));

  return (
    <LguLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
            <IconChartBar size={22} className="text-brand-primary" /> Community Wellness Index
          </h1>
          <p className="text-brand-ink/60 text-sm">
            How residents{data?.barangay?.name ? ` of ${data.barangay.name}` : ''} are feeling, based on their mood check-ins.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
          <ExportReportButton reportName="Community Wellness Report" auditKey="lgu-community-wellness" periods={['week', 'month', 'quarter', 'year']} build={buildWellness} />
          <LguTopBar />
        </div>
      </div>

      {error && <p className="text-sm text-red-600 mb-4 mt-4">{error}</p>}
      {!data && !error && <p className="text-sm text-brand-ink/50 mt-6">Loading…</p>}

      {data && (
        <div className="space-y-6 mt-6">
          {/* Headline */}
          <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-5">
              <div>
                <p className="text-xs text-brand-ink/50">
                  Wellness index · last {data.window_days} days ({fmtDate(data.window_start)} – {fmtDate(data.window_end, { month: 'short', day: 'numeric', year: 'numeric' })})
                </p>
                {data.index != null ? (
                  <div className="flex items-center gap-3 flex-wrap mt-1">
                    <p className="text-5xl font-semibold">{data.index}%</p>
                    {band && (
                      <span className={`inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full ${band.cls}`}>
                        <band.icon size={14} /> {band.label}
                      </span>
                    )}
                  </div>
                ) : (
                  <p className="text-3xl font-semibold mt-1">No check-ins yet</p>
                )}
                {data.index != null ? (
                  <p className="text-sm text-brand-ink/70 mt-2">
                    <span className="font-semibold text-brand-ink">{data.okay_or_better_count} of {data.checked_in_count}</span> residents who checked in were feeling
                    “Okay” or better on their most recent check-in.
                  </p>
                ) : (
                  <p className="text-sm text-brand-ink/60 mt-2">
                    None of your {data.resident_count} registered resident{data.resident_count === 1 ? '' : 's'} logged a mood check-in in the last {data.window_days} days.
                    The index appears once residents use the Mood Tracker.
                  </p>
                )}
                {band && <p className="text-xs text-brand-ink/50 mt-1">{band.note}</p>}
              </div>

              <div className="md:text-right shrink-0">
                <p className="text-xs text-brand-ink/50">Compared with the previous {data.window_days} days</p>
                {data.delta != null ? (
                  <p className={`inline-flex items-center gap-1 text-lg font-semibold mt-1 ${data.delta > 0 ? 'text-green-700' : data.delta < 0 ? 'text-rose-700' : 'text-brand-ink/70'}`}>
                    {data.delta > 0 ? <IconTrendingUp size={18} /> : data.delta < 0 ? <IconTrendingDown size={18} /> : <IconMinus size={18} />}
                    {data.delta > 0 ? '+' : ''}{data.delta} pts
                  </p>
                ) : (
                  <p className="text-sm text-brand-ink/50 mt-1">Not enough data to compare</p>
                )}
                {data.previous_index != null && (
                  <p className="text-xs text-brand-ink/50">Previously {data.previous_index}% ({data.previous_checked_in_count} resident{data.previous_checked_in_count === 1 ? '' : 's'})</p>
                )}
              </div>
            </div>

            {smallSample && (
              <p className="flex items-start gap-1.5 text-xs text-amber-800 bg-amber-50 rounded-xl p-3 mt-4">
                <IconInfoCircle size={14} className="shrink-0 mt-px" />
                Small sample: only {data.checked_in_count} resident{data.checked_in_count === 1 ? '' : 's'} checked in, so one person changes the index a lot. Read it as an early signal, not a trend.
              </p>
            )}
          </div>

          {/* Key numbers */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatTile icon={IconUsers} label="Registered residents" value={data.resident_count} sub="Resident accounts in your barangay" />
            <StatTile
              icon={IconUserCheck} label="Checked in (30 days)" value={data.checked_in_count}
              sub={data.participation_rate != null ? `${data.participation_rate}% participation · ${data.check_ins} check-in${data.check_ins === 1 ? '' : 's'}` : 'No residents yet'}
            />
            <StatTile icon={IconMoodSmile} label="Okay or better" value={data.okay_or_better_count} sub={data.checked_in_count ? `${pct(data.okay_or_better_count, data.checked_in_count)}% of those who checked in` : '—'} />
            <StatTile icon={IconMoodSad} label="Struggling or low" value={data.below_okay_count} sub={data.checked_in_count ? `${pct(data.below_okay_count, data.checked_in_count)}% of those who checked in` : '—'} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Mood breakdown */}
            <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
              <h2 className="font-display text-base font-semibold">Mood breakdown</h2>
              <p className="text-xs text-brand-ink/50 mb-4">Each resident counted once, by their most recent check-in in the last {data.window_days} days.</p>
              {data.checked_in_count === 0 ? (
                <p className="text-sm text-brand-ink/50">No check-ins in this period.</p>
              ) : (
                <ul className="space-y-3">
                  {data.distribution.map((g) => {
                    const share = pct(g.residents, data.checked_in_count);
                    return (
                      <li key={g.level} title={`${g.residents} resident${g.residents === 1 ? '' : 's'} (${share}%)`}>
                        <div className="flex items-baseline justify-between gap-3 text-sm">
                          <span className="font-medium">
                            {g.label} <span className="text-xs font-normal text-brand-ink/45">· {g.examples}</span>
                          </span>
                          <span className="text-brand-ink/70 shrink-0">{g.residents} <span className="text-xs text-brand-ink/45">({share}%)</span></span>
                        </div>
                        <div className="h-2.5 rounded-full bg-brand-ink/5 mt-1.5 overflow-hidden">
                          <div className="h-full rounded-full" style={{ width: `${share}%`, backgroundColor: LEVEL_COLORS[g.level] }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="text-[11px] text-brand-ink/45 mt-4">Great, Good and Okay count toward the index; Struggling and Low do not.</p>
            </div>

            {/* Factors */}
            <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
              <h2 className="font-display text-base font-semibold">What's affecting residents who feel low</h2>
              <p className="text-xs text-brand-ink/50 mb-4">
                Factors residents picked when they checked in as Struggling or Low in the last {data.window_days} days. A resident can pick several.
              </p>
              {data.low_mood_residents === 0 ? (
                <p className="text-sm text-brand-ink/50">No residents checked in as Struggling or Low in this period.</p>
              ) : data.factors.length === 0 ? (
                <p className="text-sm text-brand-ink/50">
                  {data.low_mood_residents} resident{data.low_mood_residents === 1 ? '' : 's'} checked in as Struggling or Low, but didn't pick any factors.
                </p>
              ) : (
                <>
                  <ul className="space-y-3">
                    {data.factors.map((f) => (
                      <li key={f.factor}>
                        <div className="flex items-baseline justify-between text-sm">
                          <span className="font-medium">{f.factor}</span>
                          <span className="text-brand-ink/70">{f.residents} resident{f.residents === 1 ? '' : 's'}</span>
                        </div>
                        <div className="h-2.5 rounded-full bg-brand-ink/5 mt-1.5 overflow-hidden">
                          <div className="h-full rounded-full bg-brand-primary" style={{ width: `${(f.residents / maxFactor) * 100}%` }} />
                        </div>
                      </li>
                    ))}
                  </ul>
                  <p className="text-[11px] text-brand-ink/45 mt-4">
                    {data.low_mood_residents_with_factors} of {data.low_mood_residents} residents who felt low shared at least one factor.
                  </p>
                </>
              )}
            </div>
          </div>

          {/* Weekly trend */}
          <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
            <div className="flex items-start justify-between gap-3 mb-4">
              <div>
                <h2 className="font-display text-base font-semibold">Weekly trend</h2>
                <p className="text-xs text-brand-ink/50">
                  Wellness index per week (Mon–Sun), last {weekly.length} weeks. Weeks with no check-ins have no bar; a sliver at the bottom means 0%. Hover a week for details.
                </p>
              </div>
              <button
                onClick={() => setShowTable((v) => !v)}
                className="shrink-0 inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5"
              >
                {showTable ? <><IconChartHistogram size={14} /> Chart</> : <><IconTable size={14} /> Table</>}
              </button>
            </div>

            {weeksWithData === 0 ? (
              <p className="text-sm text-brand-ink/50">No residents checked in during the last {weekly.length} weeks.</p>
            ) : showTable ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-brand-ink/50 border-b border-brand-ink/10">
                      <th className="py-2 pr-3 font-medium">Week</th>
                      <th className="py-2 pr-3 font-medium text-right">Checked in</th>
                      <th className="py-2 pr-3 font-medium text-right">Okay or better</th>
                      <th className="py-2 font-medium text-right">Index</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...weekly].reverse().map((w) => (
                      <tr key={w.week_start} className="border-b border-brand-ink/5">
                        <td className="py-2 pr-3">{fmtDate(w.week_start)} – {fmtDate(w.week_end)}{w.is_current && <span className="text-xs text-brand-ink/45"> (this week)</span>}</td>
                        <td className="py-2 pr-3 text-right">{w.checked_in}</td>
                        <td className="py-2 pr-3 text-right">{w.checked_in ? w.okay_or_better : '—'}</td>
                        <td className="py-2 text-right font-medium">{w.index != null ? `${w.index}%` : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={weekly} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="rgba(28,36,32,0.06)" />
                  <XAxis dataKey="label" axisLine={false} tickLine={false} fontSize={11} interval={0} />
                  <YAxis axisLine={false} tickLine={false} fontSize={11} width={40} domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(v) => `${v}%`} />
                  <ReferenceLine y={75} stroke="rgba(28,36,32,0.25)" strokeDasharray="4 4" />
                  <ReferenceLine y={50} stroke="rgba(28,36,32,0.25)" strokeDasharray="4 4" />
                  <Tooltip content={<WeekTooltip />} cursor={{ fill: 'rgba(47,93,80,0.06)' }} />
                  <Bar dataKey="index" fill="#2F5D50" radius={[4, 4, 0, 0]} maxBarSize={36} minPointSize={3} />
                </BarChart>
              </ResponsiveContainer>
            )}
            {weeksWithData > 0 && !showTable && (
              <p className="text-[11px] text-brand-ink/45 mt-2">Dashed lines mark 75% (Healthy) and 50% (Watch).</p>
            )}
          </div>

          {/* How it's calculated */}
          <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
            <h2 className="font-display text-base font-semibold flex items-center gap-2">
              <IconInfoCircle size={17} className="text-brand-primary" /> How this is calculated
            </h2>
            <ul className="text-sm text-brand-ink/70 mt-3 space-y-1.5 list-disc pl-5">
              <li>Residents log their mood in the Mood Tracker. Each mood maps to one of five levels (Great, Good, Okay, Struggling, Low).</li>
              <li>For each resident who checked in during the last {data.window_days} days, only their <span className="font-medium">most recent</span> check-in counts.</li>
              <li><span className="font-medium">Wellness index</span> = residents whose latest mood is Okay or better ÷ residents who checked in.</li>
              <li>Residents who didn't check in are not counted either way. Check participation before drawing conclusions.</li>
            </ul>
            <div className="flex flex-wrap gap-2 mt-4">
              {BANDS.map((b) => (
                <span key={b.key} className={`inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full ${b.cls}`}>
                  <b.icon size={13} /> {b.label}: {b.min === 75 ? '75–100%' : b.min === 50 ? '50–74%' : 'below 50%'}
                </span>
              ))}
            </div>
            <p className="text-[11px] text-brand-ink/45 mt-3">
              A community-level guide, not a clinical assessment. Only totals are shown here. Individual residents' moods are never displayed.
            </p>
          </div>
        </div>
      )}
    </LguLayout>
  );
}

export default LguWellnessIndex;
