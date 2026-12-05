import { Link } from 'react-router-dom';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, LabelList } from 'recharts';
import { IconArrowRight, IconTrendingUp, IconTrendingDown, IconMinus } from '@tabler/icons-react';
import { emojiForEntry, labelForEntry, LEVEL_FALLBACK_EMOJI, LEVEL_FALLBACK_LABEL } from '../utils/emotions';
import { useT, tr, dateLocale } from '../utils/i18n';

// The last 7 days of mood check-ins (1 = low ... 5 = calm). Mood is a scale with
// a direction, so colour runs warm (low) -> neutral gray (okay) -> green (good),
// and every bar also carries its emoji, so colour is never the only cue.
const LEVEL_COLOR = { 1: '#C8664A', 2: '#DE9455', 3: '#AEB5B0', 4: '#6FAE8E', 5: '#2F5D50' };
// Mood dates are stored by UTC day (server: toISOString), so keys match that.
const key = (d) => d.toISOString().split('T')[0];
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function buildWeek(entries, offsetDays = 0) {
  return [...Array(7)].map((_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i) - offsetDays);
    const entry = entries.find((e) => e.entry_date === key(d));
    return {
      date: d,
      label: i === 6 && !offsetDays ? tr('Today') : d.toLocaleDateString(dateLocale(), { weekday: 'short', timeZone: 'UTC' }),
      sub: String(d.getUTCDate()),
      mood: entry ? entry.mood_level : null,
      empty: entry ? null : 0.35, // a faint stub so a missed day reads as "no check-in", not "zero"
      emoji: entry ? emojiForEntry(entry) : '',
      name: entry ? labelForEntry(entry) : null,
    };
  });
}

function DayTick({ x, y, payload, data }) {
  const d = data[payload.index];
  const today = d?.label === 'Today';
  return (
    <g transform={`translate(${x},${y + 4})`}>
      <text textAnchor="middle" fontSize={12} fontWeight={today ? 700 : 500} fill={today ? '#2F5D50' : '#1C2420B3'} dy={10}>{d?.label}</text>
      <text textAnchor="middle" fontSize={10.5} fill="#1C242073" dy={25}>{d?.sub}</text>
    </g>
  );
}

function TipContent({ active, payload }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-xl bg-white shadow-lg border border-brand-ink/10 px-3 py-2 text-sm">
      <p className="text-xs text-brand-ink/50">{d.date.toLocaleDateString(dateLocale(), { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })}</p>
      {d.mood ? (
        <p className="font-medium mt-0.5"><span className="mr-1">{d.emoji}</span>{d.name} <span className="text-brand-ink/45 font-normal">· {d.mood}/5</span></p>
      ) : <p className="text-brand-ink/55 mt-0.5">{tr('No check-in')}</p>}
    </div>
  );
}

function WeeklyMoodChart({ entries }) {
  const t = useT();
  const week = buildWeek(entries);
  const prev = buildWeek(entries, 7);
  const logged = week.filter((d) => d.mood);
  const mean = avg(logged.map((d) => d.mood));
  const prevMean = avg(prev.filter((d) => d.mood).map((d) => d.mood));
  const counts = {};
  for (const d of logged) counts[d.name] = (counts[d.name] || 0) + 1;
  // 'Most often' only when a mood actually repeats; otherwise show the latest check-in.
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  const repeats = top && top[1] > 1;
  const latest = logged[logged.length - 1];
  const common = repeats ? top : latest ? [latest.name] : null;
  const commonEmoji = common ? logged.find((d) => d.name === common[0])?.emoji : null;
  let trend = null;
  if (mean != null && prevMean != null && logged.length >= 2) {
    const diff = mean - prevMean;
    trend = diff > 0.4 ? { Icon: IconTrendingUp, text: 'Brighter than last week', cls: 'text-emerald-700 bg-emerald-50' }
      : diff < -0.4 ? { Icon: IconTrendingDown, text: 'A bit lower than last week', cls: 'text-amber-800 bg-amber-50' }
        : { Icon: IconMinus, text: 'About the same as last week', cls: 'text-brand-ink/65 bg-brand-ink/5' };
  }
  const avgLevel = mean != null ? Math.round(mean) : null;

  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <p className="font-display text-lg font-semibold">{t('Your mood this week')}</p>
          <p className="text-sm text-brand-ink/55">{t('Checked in on {n} of 7 days', { n: logged.length })}</p>
        </div>
        <Link to="/mood-tracker" className="inline-flex items-center gap-1 text-sm font-medium text-brand-primary rounded-full px-3 py-1.5 hover:bg-brand-primary/10 transition-colors">
          Mood Tracker <IconArrowRight size={15} />
        </Link>
      </div>

      {logged.length > 0 && (
        <div className="grid grid-cols-2 gap-3 mt-4">
          <div className="rounded-xl bg-brand-bg px-3.5 py-2.5">
            <p className="text-[11px] uppercase tracking-wide text-brand-ink/45 font-medium">{repeats ? 'Most often' : 'Latest check-in'}</p>
            <p className="text-sm font-semibold mt-0.5">{commonEmoji} {common?.[0]}</p>
          </div>
          <div className="rounded-xl bg-brand-bg px-3.5 py-2.5">
            <p className="text-[11px] uppercase tracking-wide text-brand-ink/45 font-medium">{t('Overall')}</p>
            <p className="text-sm font-semibold mt-0.5">{LEVEL_FALLBACK_EMOJI[avgLevel]} Mostly {LEVEL_FALLBACK_LABEL[avgLevel]?.toLowerCase()}</p>
          </div>
        </div>
      )}

      <div className="mt-4 h-52" role="img" aria-label={`Mood for the last 7 days: ${week.map((d) => `${d.label} ${d.name || 'no check-in'}`).join(', ')}`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={week} margin={{ top: 22, right: 4, left: -8, bottom: 8 }} barCategoryGap="28%">
            <CartesianGrid vertical={false} stroke="#1C24200F" />
            <YAxis domain={[0, 5]} ticks={[1, 2, 3, 4, 5]} tickFormatter={(v) => LEVEL_FALLBACK_EMOJI[v]} axisLine={false} tickLine={false} width={34} fontSize={13} />
            <XAxis dataKey="label" axisLine={false} tickLine={false} interval={0} height={40} tick={<DayTick data={week} />} />
            <Tooltip content={<TipContent />} cursor={{ fill: '#2F5D500D', radius: 8 }} />
            <Bar dataKey="empty" stackId="m" fill="#1C242012" radius={[4, 4, 4, 4]} isAnimationActive={false} />
            <Bar dataKey="mood" stackId="m" radius={[6, 6, 0, 0]} maxBarSize={44}>
              {week.map((d) => <Cell key={d.label + d.sub} fill={LEVEL_COLOR[d.mood] || 'transparent'} />)}
              <LabelList dataKey="emoji" position="top" style={{ fontSize: 16 }} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap mt-2">
        <div className="flex items-center gap-2 text-[11px] text-brand-ink/55" aria-hidden="true">
          <span>{t('Low')}</span>
          {[1, 2, 3, 4, 5].map((l) => <span key={l} className="w-4 h-2 rounded-sm" style={{ background: LEVEL_COLOR[l] }} />)}
          <span>{t('Calm')}</span>
        </div>
        {trend && <span className={`inline-flex items-center gap-1 text-xs font-medium rounded-full px-2.5 py-1 ${trend.cls}`}><trend.Icon size={14} /> {trend.text}</span>}
      </div>
      {logged.length === 0 && <p className="text-sm text-brand-ink/55 mt-2">{t('No check-ins this week yet. Pick how you feel above to start your chart.')}</p>}
    </div>
  );
}

export default WeeklyMoodChart;
