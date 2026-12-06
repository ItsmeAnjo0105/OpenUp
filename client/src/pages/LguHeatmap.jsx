import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import {
  IconBulb, IconArrowRight, IconUsers, IconUserCheck, IconActivity, IconMoodSmile,
  IconAlertTriangle, IconShieldLock, IconArrowUpRight, IconArrowDownRight, IconMinus, IconInfoCircle, IconSearch, IconMap2, IconBuildingCommunity, IconHeartbeat,
} from '@tabler/icons-react';
import LguLayout from '../components/LguLayout';
import LguTopBar from '../components/LguTopBar';
import ExportReportButton from '../components/ExportReportButton';
import { buildMonitoring } from '../utils/lguReports';
import { API_URL, authHeader, getStoredUser } from '../config';
import { playHover, playClick } from '../utils/sound';
import CitywideMap, { BarangayDetail } from '../components/CitywideMap';
import { levelOf } from '../utils/mapLevels';

// Barangay Administrator: wellness monitoring for THEIR OWN barangay only
// (GET /lgu/me/monitoring). Aggregated counts and percentages; no names,
// entries, conversations, answers or notes. Counts of fewer than 5 people
// arrive from the server as "Fewer than 5".

const LEVEL_STYLE = {
  no_data: { card: 'bg-brand-ink/5 text-brand-ink/60', dot: 'bg-brand-ink/25', label: 'No data' },
  low: { card: 'bg-emerald-50 text-emerald-900', dot: 'bg-emerald-400', label: 'Low' },
  mild: { card: 'bg-lime-50 text-lime-900', dot: 'bg-lime-400', label: 'Mild' },
  moderate: { card: 'bg-amber-50 text-amber-900', dot: 'bg-amber-400', label: 'Moderate' },
  high: { card: 'bg-orange-50 text-orange-900', dot: 'bg-orange-400', label: 'High' },
  critical: { card: 'bg-rose-50 text-rose-900', dot: 'bg-rose-400', label: 'Critical' },
};
const LEVEL_MEANING = {
  no_data: 'No resident took part in wellness monitoring in this period. This is not the same as no distress.',
  low: 'No monitored resident is currently flagged.',
  mild: 'Up to 10% of monitored residents are flagged.',
  moderate: '11–25% of monitored residents are flagged.',
  high: '26–50% of monitored residents are flagged.',
  critical: 'More than half of monitored residents are flagged.',
};
const RANGES = [
  { key: 'week', label: 'This Week', noun: 'week' },
  { key: 'month', label: 'This Month', noun: 'month' },
  { key: 'quarter', label: 'This Quarter', noun: 'quarter' },
];
const BAR = '#2F5D50';
const GRID = '#E4EAE6';

function Change({ now, before, unit = '' }) {
  if (now == null || before == null) return <span className="text-[11px] text-brand-ink/40">No comparison</span>;
  const diff = now - before;
  const Icon = diff > 0 ? IconArrowUpRight : diff < 0 ? IconArrowDownRight : IconMinus;
  return (
    <span className="inline-flex items-center gap-0.5 text-[11px] text-brand-ink/60">
      <Icon size={13} className="text-brand-primary" aria-hidden="true" />
      {diff > 0 ? '+' : ''}{diff}{unit} vs previous
    </span>
  );
}

function Stat({ icon: Icon, label, value, hint, children }) {
  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-4 sm:p-5 min-w-0">
      <div className="flex items-center gap-2 text-xs text-brand-ink/55">
        <Icon size={16} className="text-brand-primary shrink-0" /> <span className="truncate">{label}</span>
      </div>
      <p className="font-display text-2xl font-semibold mt-2 tabular-nums">{value}</p>
      <div className="mt-1 min-h-4">{children}</div>
      {hint && <p className="text-[11px] text-brand-ink/45 mt-1 leading-snug">{hint}</p>}
    </div>
  );
}

function TipBox({ active, payload, valueLabel }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const v = payload[0].value;
  return (
    <div className="rounded-xl bg-white shadow-lg border border-brand-ink/10 px-3 py-2 text-xs">
      <p className="text-brand-ink/60">{p.range_label}</p>
      <p className="font-semibold text-brand-ink mt-0.5">{v == null ? 'Not enough residents to show' : `${v}${valueLabel}`}</p>
    </div>
  );
}

// Insights and program suggestions, built only from the numbers on screen.
function buildInsights(d, noun) {
  const out = [];
  const c = d.current;
  const p = d.previous;
  if (c.monitored_residents === 0) {
    out.push({ text: `No resident logged a mood check-in or took an assessment this ${noun}, so there is no monitoring data. This does not mean there is no distress.`, action: 'Encourage residents to do the daily mood check-in, for example through barangay announcements or health-worker visits.' });
    return out;
  }
  const level = LEVEL_STYLE[d.level].label;
  out.push({ text: `The barangay's monitoring level is ${level} for this ${noun}, based on ${c.monitored_residents} monitored resident${c.monitored_residents === 1 ? '' : 's'}${d.limited_sample ? ' — fewer than 5, so read it with care' : ''}.` });

  if (c.engagement_rate != null) {
    if (c.engagement_rate < 30) {
      out.push({ text: `${c.engagement_rate}% of registered residents logged a mood check-in this ${noun}.`, action: 'Organize a mental wellness awareness activity and remind residents that daily check-ins are private and quick.' });
    } else {
      out.push({ text: `${c.engagement_rate}% of registered residents logged a mood check-in this ${noun}.` });
    }
  }
  if (p.active_residents > 0) {
    const diff = c.active_residents - p.active_residents;
    if (diff !== 0) out.push({ text: `Active residents ${diff > 0 ? 'increased' : 'decreased'} from ${p.active_residents} to ${c.active_residents} compared with the previous ${noun}.`, ...(diff < 0 ? { action: 'Consider a check-in reminder drive or a community wellness event to re-engage residents.' } : {}) });
  }
  if (c.flagged_rate != null && p.flagged_rate != null && c.flagged_rate !== p.flagged_rate) {
    const up = c.flagged_rate > p.flagged_rate;
    out.push({ text: `The share of monitored residents with a distress flag ${up ? 'rose' : 'fell'} from ${p.flagged_rate}% to ${c.flagged_rate}%.`, ...(up ? { action: 'Coordinate with verified psychologists in the Psychologist Directory and review follow-ups in Manage Residents.' } : {}) });
  }
  if (c.elevated_band_rate != null && c.elevated_band_rate >= 30) {
    out.push({ text: `${c.elevated_band_rate}% of residents who took a wellness check this ${noun} reported a high level of strain (mood, anxiety or stress).`, action: 'Schedule a community wellness program, such as stress-management or peer-support sessions, and promote Care Credits for counseling.' });
  }
  const top = d.mood_distribution?.[0];
  if (top) {
    const hard = /stress|anx|sad|angry|tired|overwhelm|lonely|down/i.test(top.mood);
    out.push({ text: `"${top.mood}" was the most common mood logged this ${noun} (${top.share}% of check-ins).`, ...(hard ? { action: 'A short awareness session on coping with everyday stress could help.' } : {}) });
  }
  const crisis = d.crisis.crisis_sessions + d.crisis.crisis_queue_requests;
  if (crisis > 0) {
    out.push({ text: `${crisis} urgent connection${crisis === 1 ? '' : 's'} to a psychologist happened this ${noun} through crisis escalation.`, action: 'Follow your barangay safeguarding procedure for follow-ups; details stay with the psychologist and resident.' });
  }
  return out;
}

// City-wide heatmap: every barangay's monitoring LEVEL (GET /lgu/citywide-overview).
// Barangay-level totals only -- no resident is ever listed. Barangays with
// fewer than 5 monitored residents show "Too few to rate" with counts hidden.
const CITY_STYLE = {
  ...LEVEL_STYLE,
  limited: { card: 'bg-brand-ink/5 text-brand-ink/60 border border-dashed border-brand-ink/20', dot: 'bg-brand-ink/25', label: 'Too few to rate' },
};
const CITY_FILTERS = ['all', 'no_data', 'limited', 'low', 'mild', 'moderate', 'high', 'critical'];

function cityInsights(list, mineId, noun) {
  const out = [];
  const rated = list.filter((b) => !['no_data', 'limited'].includes(b.risk_band) && b.flagged_rate != null);
  const top = [...rated].filter((b) => b.flagged_rate > 0)
    .sort((a, b) => b.flagged_rate - a.flagged_rate || b.high_risk_count - a.high_risk_count)[0];
  if (top) out.push(`Among barangays with at least ${top.min_group_size} monitored residents, ${top.name} has the highest share of flagged residents this ${noun} (${top.high_risk_count} of ${top.monitored_count}, ${top.flagged_rate}%).`);
  else if (rated.length) out.push(`No rated barangay has flagged residents this ${noun}.`);
  const rising = rated.filter((b) => b.previous_flagged_rate != null && b.current_assessment_flag_rate != null && b.current_assessment_flag_rate > b.previous_flagged_rate);
  if (rising.length) out.push(`Distress flags from wellness checks increased compared with the previous ${noun} in: ${rising.map((b) => b.name).join(', ')}.`);
  const lowEng = list.filter((b) => b.engagement_rate != null && b.engagement_rate < 20);
  if (lowEng.length) out.push(`Low check-in engagement (under 20% of registered residents) in: ${lowEng.map((b) => b.name).join(', ')}.`);
  const few = list.filter((b) => b.risk_band === 'limited').length;
  const none = list.filter((b) => b.risk_band === 'no_data').length;
  if (few || none) out.push(`${few ? `${few} barangay${few === 1 ? ' has' : 's have'} too few monitored residents to rate` : ''}${few && none ? ', and ' : ''}${none ? `${none} ${none === 1 ? 'has' : 'have'} no monitoring data` : ''} this ${noun} — this does not mean there is no distress.`);
  const mine = list.find((b) => b.barangay_id === mineId);
  if (mine) out.push(`Your barangay is at a ${CITY_STYLE[mine.risk_band]?.label || 'No data'} level.`);
  return out;
}

function SummaryCard({ icon: Icon, tone, value, label, hint }) {
  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-4 flex items-center gap-3 min-w-0">
      <span className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${tone}`}><Icon size={22} /></span>
      <div className="min-w-0">
        <p className="font-display text-2xl font-semibold leading-tight">{value}</p>
        <p className="text-xs text-brand-ink/60 truncate">{label}</p>
        {hint && <p className="text-[10px] text-brand-ink/40 truncate">{hint}</p>}
      </div>
    </div>
  );
}

function CitywideHeatmap({ range, noun, mineId, onOpenMine }) {
  const [state, setState] = useState({ key: null, list: [], error: '' });
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [flyTo, setFlyTo] = useState(null); // { id, n }: zoom only when the user picks a barangay
  const [age, setAge] = useState(null); // aggregated age groups per barangay (same period)

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_URL}/lgu/me/age-analytics?range=${range}`, { headers: authHeader() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled) setAge(d ? { min: d.min_group_size, byId: new Map((d.barangays || []).map((b) => [b.barangay_id, b])) } : null); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [range]);

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_URL}/lgu/citywide-overview?range=${range}`, { headers: authHeader() })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => { if (!cancelled) setState(ok && Array.isArray(d) ? { key: range, list: d, error: '' } : { key: range, list: [], error: d?.error || 'Could not load the heatmap.' }); })
      .catch(() => { if (!cancelled) setState({ key: range, list: [], error: 'Could not reach the server.' }); });
    return () => { cancelled = true; };
  }, [range]);

  const loading = state.key !== range;
  const list = state.list;
  const q = search.trim().toLowerCase();
  const visible = list
    .filter((b) => filter === 'all' || b.risk_band === filter)
    .filter((b) => !q || b.name.toLowerCase().includes(q));
  const visibleIds = useMemo(() => new Set(visible.map((b) => b.barangay_id)), [visible]);
  const insights = useMemo(() => cityInsights(list, mineId, noun), [list, mineId, noun]);
  // Selected barangay: the clicked pin, else your own barangay.
  const selected = list.find((b) => b.barangay_id === selectedId) || list.find((b) => b.barangay_id === mineId) || null;

  // Summary (aggregates of the same barangay totals).
  const sum = useMemo(() => {
    const rated = list.filter((b) => b.flagged_rate != null && b.high_risk_count != null);
    const mon = rated.reduce((a, b) => a + b.monitored_count, 0);
    const flg = rated.reduce((a, b) => a + b.high_risk_count, 0);
    return {
      monitored: list.filter((b) => b.monitored_count > 0).length,
      registered: list.reduce((a, b) => a + (b.resident_count || 0), 0),
      wellness: mon ? Math.round(100 - (flg / mon) * 100) : null,
      rated: rated.length,
      highRisk: list.filter((b) => ['high', 'critical'].includes(b.risk_band)).length,
    };
  }, [list]);

  const select = (id) => { setSelectedId(id); setSheetOpen(true); setFlyTo((f) => ({ id, n: (f?.n || 0) + 1 })); };
  const onSearchKey = (e) => { if (e.key === 'Enter' && visible[0]) select(visible[0].barangay_id); };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <SummaryCard icon={IconBuildingCommunity} tone="bg-emerald-50 text-emerald-700" value={`${sum.monitored} / ${list.length || '—'}`} label="Barangays monitored" hint={`With check-ins this ${noun}`} />
        <SummaryCard icon={IconUsers} tone="bg-sky-50 text-sky-700" value={sum.registered.toLocaleString()} label="Registered residents" hint="Across all barangays" />
        <SummaryCard icon={IconHeartbeat} tone="bg-green-50 text-green-700" value={sum.wellness != null ? `${sum.wellness}%` : '—'} label="Overall wellness" hint={sum.rated ? `Not flagged · ${sum.rated} rated barangay${sum.rated === 1 ? '' : 's'}` : 'Not enough data yet'} />
        <SummaryCard icon={IconAlertTriangle} tone="bg-red-50 text-red-600" value={sum.highRisk} label="High-risk barangays" hint="High or Critical level" />
      </div>

      <div className="bg-brand-surface rounded-2xl shadow-sm p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-base font-semibold">{list[0]?.city || 'City'} — {list.length} Barangays</h2>
          <div className="relative w-full sm:w-auto">
            <IconSearch size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-brand-ink/40" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={onSearchKey} placeholder="Search barangay..." aria-label="Search barangay" className="border border-brand-ink/15 rounded-full pl-9 pr-4 py-1.5 text-xs w-full sm:w-56" />
          </div>
        </div>
        <p className="text-xs text-brand-ink/50 mt-1">
          Monitoring level per barangay this {noun}: flagged residents out of monitored residents. Click a pin for its totals — no resident details are ever shown.
        </p>
        <div className="flex flex-wrap gap-2 mt-3">
          {CITY_FILTERS.map((key) => (
            <button
              key={key}
              onClick={() => { playClick(); setFilter(key); }}
              onMouseEnter={playHover}
              className={`interactive text-[11px] font-medium px-3 py-1.5 rounded-full ${filter === key ? 'bg-brand-ink text-white' : 'border border-brand-ink/15 text-brand-ink/60'}`}
            >
              {key === 'all' ? 'All levels' : CITY_STYLE[key].label}
            </button>
          ))}
        </div>
        {q && visible.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-3">
            {visible.slice(0, 8).map((b) => (
              <button key={b.barangay_id} type="button" onClick={() => select(b.barangay_id)} className="text-xs px-2.5 py-1 rounded-full bg-brand-primary/10 text-brand-primary hover:bg-brand-primary/15">{b.name}</button>
            ))}
          </div>
        )}
        {state.error && <p className="text-sm text-red-600 mt-3">{state.error}</p>}
        {!loading && visible.length === 0 && list.length > 0 && <p className="text-sm text-brand-ink/50 mt-3">No barangays match this search or level.</p>}

        <div className={`mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] transition-opacity duration-200 ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          <CitywideMap list={list} visibleIds={visibleIds} selectedId={selected?.barangay_id ?? null} onSelect={select} mineId={mineId} fitKey={list.length} flyTo={flyTo} />
          <aside className="hidden lg:block rounded-2xl border border-brand-ink/8 p-5 self-start" aria-label="Selected barangay">
            {selected
              ? <BarangayDetail b={selected} age={age?.byId.get(selected.barangay_id)} minGroup={age?.min} noun={noun} isMine={selected.barangay_id === mineId} onOpenMine={onOpenMine} />
              : <p className="text-sm text-brand-ink/55">Click a pin on the map to see that barangay's totals.</p>}
          </aside>
        </div>
        {selected && !sheetOpen && (
          <button type="button" onClick={() => setSheetOpen(true)} className="lg:hidden mt-3 w-full flex items-center justify-between gap-3 rounded-2xl border border-brand-ink/10 px-4 py-3 text-left">
            <span className="min-w-0">
              <span className="block text-sm font-semibold truncate">{selected.name}{selected.barangay_id === mineId ? ' (You)' : ''}</span>
              <span className="block text-xs text-brand-ink/55">{levelOf(selected).label} · tap for details</span>
            </span>
            <span className="w-3 h-3 rounded-full shrink-0" style={{ background: levelOf(selected).color }} />
          </button>
        )}
      </div>

      {/* Mobile / tablet: the selected barangay in a bottom sheet */}
      {selected && sheetOpen && selectedId != null && (
        <div className="lg:hidden fixed inset-0 z-[60]" role="dialog" aria-modal="true" aria-label={`${selected.name} details`}>
          <div className="absolute inset-0 bg-black/30" onClick={() => setSheetOpen(false)} />
          <div className="absolute inset-x-0 bottom-0 bg-brand-surface rounded-t-3xl shadow-2xl p-5 pt-3 max-h-[78dvh] overflow-y-auto">
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-brand-ink/15" aria-hidden="true" />
            <BarangayDetail b={selected} age={age?.byId.get(selected.barangay_id)} minGroup={age?.min} noun={noun} isMine={selected.barangay_id === mineId} onOpenMine={() => { setSheetOpen(false); onOpenMine(); }} onClose={() => setSheetOpen(false)} />
          </div>
        </div>
      )}

      {insights.length > 0 && (
        <div className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
          <h3 className="text-sm font-semibold flex items-center gap-1.5"><IconBulb size={16} className="text-brand-primary" /> City-wide insight</h3>
          <ul className="mt-2 space-y-1.5">
            {insights.map((i) => <li key={i} className="text-sm text-brand-ink/75 flex gap-2"><span className="mt-2 w-1 h-1 rounded-full bg-brand-primary/70 shrink-0" />{i}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

function LguHeatmap() {
  const [range, setRange] = useState('week');
  const [view, setView] = useState('weekly');
  const [metric, setMetric] = useState('active_residents');
  const [result, setResult] = useState({ key: null, data: null, error: '' });
  const user = getStoredUser();

  useEffect(() => {
    let cancelled = false;
    fetch(`${API_URL}/lgu/me/monitoring?range=${range}`, { headers: authHeader() })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => { if (!cancelled) setResult(ok ? { key: range, data: d, error: '' } : { key: range, data: null, error: d.error || 'Could not load monitoring data.' }); })
      .catch(() => { if (!cancelled) setResult({ key: range, data: null, error: 'Could not reach the server.' }); });
    return () => { cancelled = true; };
  }, [range]);

  const loading = result.key !== range;
  const d = result.data;
  const noun = RANGES.find((r) => r.key === range).noun;
  const insights = useMemo(() => (d ? buildInsights(d, noun) : []), [d, noun]);
  const level = d ? LEVEL_STYLE[d.level] : null;
  const series = d ? (view === 'weekly' ? d.weekly : d.monthly) : [];
  const metricLabel = metric === 'active_residents' ? ' active residents' : ' mood check-ins';

  return (
    <LguLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
            <IconMap2 size={22} className="text-brand-primary" /> Mental Health Heatmap
          </h1>
          <p className="text-brand-ink/60 text-sm">
            City-wide barangay wellness levels, and detailed monitoring for your barangay.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
          <ExportReportButton reportName="Mental Health Monitoring Report" auditKey="lgu-monitoring" periods={['week', 'month', 'quarter', 'year']} build={buildMonitoring} />
          <LguTopBar />
        </div>
      </div>

      <div className="flex flex-wrap gap-2 mt-6 mb-5">
        {RANGES.map((r) => (
          <button
            key={r.key}
            onClick={() => { playClick(); setRange(r.key); }}
            onMouseEnter={playHover}
            className={`interactive text-xs font-medium px-3.5 py-2 rounded-full ${range === r.key ? 'bg-brand-primary text-white' : 'border border-brand-ink/15 text-brand-ink/70'}`}
          >
            {r.label}
          </button>
        ))}
        {loading && <span className="text-xs text-brand-ink/45 self-center ml-1">Loading…</span>}
      </div>

      <CitywideHeatmap range={range} noun={noun} mineId={user?.barangay_id} onOpenMine={() => document.getElementById('my-barangay')?.scrollIntoView({ behavior: 'smooth' })} />

      <h2 id="my-barangay" className="font-display text-lg font-semibold mt-8 mb-3 scroll-mt-6">{d ? `Your barangay: ${d.barangay.name}` : 'Your barangay'}</h2>
      {result.error && !d && <p className="text-sm text-red-600">{result.error}</p>}
      {!d && !result.error && <div className="h-64 rounded-2xl bg-brand-surface animate-pulse" />}

      {d && (
        <div className={`space-y-5 transition-opacity duration-200 ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          {/* Overview + level */}
          <div className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6 grid gap-5 md:grid-cols-[1fr_auto] md:items-center">
            <div className="min-w-0">
              <h2 className="font-display text-lg font-semibold">Barangay {d.barangay.name}</h2>
              <p className="text-sm text-brand-ink/60 mt-1">
                {d.registered_residents} registered resident{d.registered_residents === 1 ? '' : 's'} · Monitoring period {d.period.from} – {d.period.to}
              </p>
              <p className="text-xs text-brand-ink/50 mt-3 leading-relaxed">
                <span className="font-medium text-brand-ink/70">Registered</span>: all residents in your barangay.{' '}
                <span className="font-medium text-brand-ink/70">Monitored</span>: logged a mood check-in or took a wellness check this {noun}, or flagged by your office.{' '}
                <span className="font-medium text-brand-ink/70">Active</span>: logged at least one mood check-in.{' '}
                <span className="font-medium text-brand-ink/70">Flagged</span>: monitored residents whose wellness check raised a safety concern, or flagged by your office.
              </p>
            </div>
            <div className={`rounded-2xl px-5 py-4 md:w-72 ${level.card}`}>
              <p className="text-xs font-medium opacity-70">Monitoring level</p>
              <p className="font-display text-2xl font-semibold mt-1 flex items-center gap-2">
                <span className={`w-3 h-3 rounded-full ${level.dot}`} aria-hidden="true" /> {level.label}
              </p>
              <p className="text-xs mt-1.5 leading-snug opacity-80">
                {d.level === 'no_data' ? LEVEL_MEANING.no_data : `${d.current.flagged_residents.label} of ${d.current.monitored_residents} monitored residents flagged. ${LEVEL_MEANING[d.level]}`}
              </p>
              {d.limited_sample && <p className="text-[11px] mt-1.5 opacity-70">Based on fewer than {d.min_group_size} monitored residents.</p>}
            </div>
          </div>

          {/* Key numbers */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Stat icon={IconUsers} label="Registered residents" value={d.registered_residents} hint="Everyone registered in your barangay" />
            <Stat icon={IconUserCheck} label={`Monitored this ${noun}`} value={d.current.monitored_residents}>
              <Change now={d.current.monitored_residents} before={d.previous.monitored_residents} />
            </Stat>
            <Stat icon={IconActivity} label={`Active residents this ${noun}`} value={d.current.active_residents} hint={d.current.engagement_rate != null ? `${d.current.engagement_rate}% of registered residents` : null}>
              <Change now={d.current.active_residents} before={d.previous.active_residents} />
            </Stat>
            <Stat icon={IconMoodSmile} label={`Mood check-ins this ${noun}`} value={d.current.mood_check_ins}>
              <Change now={d.current.mood_check_ins} before={d.previous.mood_check_ins} />
            </Stat>
          </div>

          {/* Engagement & mood check-in trends */}
          <div className="grid gap-5 lg:grid-cols-3">
            <div className="lg:col-span-2 bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold">Resident engagement</h2>
                  <p className="text-xs text-brand-ink/50 mt-0.5">
                    {metric === 'active_residents' ? 'Different residents who logged a mood check-in' : 'Total mood check-ins logged'} per {view === 'weekly' ? 'week (last 12 weeks)' : 'month (last 6 months)'}.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <div className="inline-flex rounded-full bg-brand-bg p-0.5" role="tablist" aria-label="Measure">
                    {[['active_residents', 'Active residents'], ['check_ins', 'Check-ins']].map(([k, l]) => (
                      <button key={k} role="tab" aria-selected={metric === k} onClick={() => setMetric(k)} className={`text-xs font-medium px-3 py-1.5 rounded-full ${metric === k ? 'bg-brand-primary text-white' : 'text-brand-ink/60'}`}>{l}</button>
                    ))}
                  </div>
                  <div className="inline-flex rounded-full bg-brand-bg p-0.5" role="tablist" aria-label="Interval">
                    {[['weekly', 'Weekly'], ['monthly', 'Monthly']].map(([k, l]) => (
                      <button key={k} role="tab" aria-selected={view === k} onClick={() => setView(k)} className={`text-xs font-medium px-3 py-1.5 rounded-full ${view === k ? 'bg-brand-primary text-white' : 'text-brand-ink/60'}`}>{l}</button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="h-56 mt-5">
                {series.every((s) => !s[metric]) ? (
                  <div className="h-full flex items-center justify-center rounded-xl border border-dashed border-brand-ink/15 text-sm text-brand-ink/50">No mood check-ins in this time span yet.</div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={series} margin={{ top: 8, right: 4, bottom: 0, left: -12 }} barCategoryGap="22%">
                      <CartesianGrid vertical={false} stroke={GRID} />
                      <XAxis dataKey="label" axisLine={false} tickLine={false} fontSize={11} interval={0} tickMargin={8} tick={{ fill: 'rgba(28,36,32,0.6)' }} />
                      <YAxis axisLine={false} tickLine={false} fontSize={11} width={36} allowDecimals={false} domain={[0, (max) => Math.max(4, Math.ceil(max * 1.15))]} tick={{ fill: 'rgba(28,36,32,0.5)' }} />
                      <Tooltip content={<TipBox valueLabel={metricLabel} />} cursor={{ fill: 'rgba(47,93,80,0.07)' }} />
                      <Bar dataKey={metric} fill={BAR} radius={[4, 4, 0, 0]} maxBarSize={44} animationDuration={450} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </div>

            <div className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
              <h2 className="font-display text-base font-semibold">Moods logged this {noun}</h2>
              <p className="text-xs text-brand-ink/50 mt-0.5">Share of all mood check-ins.</p>
              {d.mood_distribution ? (
                <ul className="mt-4 space-y-2.5">
                  {d.mood_distribution.slice(0, 6).map((m) => (
                    <li key={m.mood}>
                      <div className="flex justify-between text-xs"><span>{m.mood}</span><span className="tabular-nums text-brand-ink/60">{m.share}%</span></div>
                      <div className="h-2 rounded-full bg-brand-bg mt-1 overflow-hidden"><div className="h-full rounded-full bg-brand-primary" style={{ width: `${m.share}%` }} /></div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-brand-ink/50 mt-4">Shown when at least {d.min_group_size} residents logged a check-in this {noun}, so no one can be identified.</p>
              )}
            </div>
          </div>

          {/* Wellness index trend */}
          <div className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
            <h2 className="font-display text-base font-semibold">Wellness index by week</h2>
            <p className="text-xs text-brand-ink/50 mt-0.5">Share of each week’s active residents whose latest mood was “Okay” or better. Weeks with fewer than {d.min_group_size} active residents are left out.</p>
            <div className="h-48 mt-4">
              {d.weekly.every((w) => w.wellness_index == null) ? (
                <div className="h-full flex items-center justify-center rounded-xl border border-dashed border-brand-ink/15 text-sm text-brand-ink/50 text-center px-4">Not enough residents checked in during these weeks to show a wellness index.</div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={d.weekly} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
                    <CartesianGrid vertical={false} stroke={GRID} />
                    <XAxis dataKey="label" axisLine={false} tickLine={false} fontSize={11} interval={0} tickMargin={8} tick={{ fill: 'rgba(28,36,32,0.6)' }} />
                    <YAxis axisLine={false} tickLine={false} fontSize={11} width={40} domain={[0, 100]} tickFormatter={(v) => `${v}%`} tick={{ fill: 'rgba(28,36,32,0.5)' }} />
                    <Tooltip content={<TipBox valueLabel="% Okay or better" />} />
                    <Line dataKey="wellness_index" stroke={BAR} strokeWidth={2} dot={{ r: 4, fill: BAR }} connectNulls={false} animationDuration={450} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* Distress & crisis indicators */}
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
              <h2 className="font-display text-base font-semibold flex items-center gap-1.5"><IconAlertTriangle size={17} className="text-brand-primary" /> Distress indicators</h2>
              <p className="text-xs text-brand-ink/50 mt-0.5">This {noun} ({d.period.from} – {d.period.to}) compared with the previous {noun}. Monitoring signals, not diagnoses.</p>
              <dl className="mt-4 divide-y divide-brand-ink/8 text-sm">
                {[
                  ['Residents flagged', d.current.flagged_residents.label, d.previous.flagged_residents.label],
                  ['Share of monitored residents flagged', d.current.flagged_rate != null ? `${d.current.flagged_rate}%` : '—', d.previous.flagged_rate != null ? `${d.previous.flagged_rate}%` : '—'],
                  ['Wellness checks showing high strain', d.current.elevated_band_rate != null ? `${d.current.elevated_band_rate}%` : '—', d.previous.elevated_band_rate != null ? `${d.previous.elevated_band_rate}%` : '—'],
                  ['Voice journal entries flagged by the AI check', d.distress.journal_entries_flagged, d.distress.previous_journal_entries_flagged],
                  ['AI Companion messages flagged as possible crisis', d.distress.companion_messages_flagged, d.distress.previous_companion_messages_flagged],
                ].map(([label, now, before]) => (
                  <div key={label} className="flex items-center justify-between gap-3 py-2.5">
                    <dt className="text-brand-ink/70">{label}</dt>
                    <dd className="text-right shrink-0"><span className="font-semibold tabular-nums">{now}</span><span className="block text-[11px] text-brand-ink/45">previous: {before}</span></dd>
                  </div>
                ))}
              </dl>
              <p className="text-[11px] text-brand-ink/45 mt-3">“—” means fewer than {d.min_group_size} residents were involved, so the share isn’t shown.</p>
            </div>

            <div className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
              <h2 className="font-display text-base font-semibold flex items-center gap-1.5"><IconShieldLock size={17} className="text-brand-primary" /> Crisis follow-up</h2>
              <p className="text-xs text-brand-ink/50 mt-0.5">Urgent support this {noun}. Details stay with the resident and psychologist.</p>
              <dl className="mt-4 divide-y divide-brand-ink/8 text-sm">
                {[
                  ['Urgent sessions with a psychologist', d.crisis.crisis_sessions],
                  ['Waiting for an available psychologist', d.crisis.crisis_queue_requests],
                  ['Emergency escalations by psychologists', d.crisis.psychologist_escalations],
                  ['Residents involved', d.crisis.residents_in_crisis_workflows.label],
                ].map(([label, value]) => (
                  <div key={label} className="flex items-center justify-between gap-3 py-2.5">
                    <dt className="text-brand-ink/70">{label}</dt>
                    <dd className="font-semibold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              <Link to="/lgu/residents" onMouseEnter={playHover} onClick={playClick} className="interactive-nav inline-flex items-center gap-1 text-xs font-medium text-brand-primary mt-4">
                Review follow-ups in Manage Residents <IconArrowRight size={13} />
              </Link>
            </div>
          </div>

          {/* Insights & recommendations */}
          <div className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
            <h2 className="font-display text-base font-semibold flex items-center gap-1.5 mb-1"><IconBulb size={17} className="text-brand-primary" /> Insights & program suggestions</h2>
            <p className="text-xs text-brand-ink/50 mb-4">Based only on the numbers above. Suggestions are for program planning, not clinical decisions.</p>
            <ul className="space-y-3">
              {insights.map((i) => (
                <li key={i.text} className="text-sm">
                  <p className="text-brand-ink/80">{i.text}</p>
                  {i.action && <p className="text-xs text-brand-primary mt-1 flex items-start gap-1"><IconArrowRight size={13} className="shrink-0 mt-0.5" /> {i.action}</p>}
                </li>
              ))}
            </ul>
            <p className="flex items-start gap-1.5 text-[11px] text-brand-ink/45 mt-5">
              <IconInfoCircle size={13} className="shrink-0 mt-px" />
              Need extra support for residents? See verified psychologists in the <Link to="/lgu/psychologists" className="underline">Psychologist Directory</Link>.
            </p>
          </div>
        </div>
      )}
    </LguLayout>
  );
}

export default LguHeatmap;
