import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  IconClock, IconListNumbers, IconCategory, IconCalendarWeek, IconShieldLock, IconInfoCircle,
  IconArrowLeft, IconArrowRight, IconCheck, IconPencil, IconLoader2, IconArrowDownRight,
  IconArrowUpRight, IconMinus, IconHeartHandshake, IconPhone, IconSparkles, IconChevronRight,
  IconChartLine, IconAlertTriangle, IconBook2, IconMoodSmile, IconCircleCheck,
} from '@tabler/icons-react';
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import Layout from '../components/Layout';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';
import { useT, dateLocale } from '../utils/i18n';
import {
  DASS_INSTRUCTIONS, SCALE, ITEMS, SECTIONS, SAFETY_QUESTION, MAX_SCORE, SEVERITY, CUTOFFS,
  explain, RECOMMENDATIONS, fmtMonth, fmtShortMonth,
} from '../utils/dass21';

// Monthly Mental Wellness Check-In, based on the DASS-21 (21 original items,
// original 0-3 scale, past-week reference period, official x2 scoring and
// per-scale cut-offs -- scored on the server). One check-in per month; every
// month is kept. A separate, unscored safety question follows the 21 items.

// One flat list: the three sections in order, then the safety question.
const STEPS = [
  ...SECTIONS.flatMap((s, si) => s.items.map((n, i) => ({ kind: 'item', n, key: `q${n}`, section: s, sectionIndex: si, inSection: i }))),
  { kind: 'safety', key: 'safety' },
];
const ITEM_COUNT = 21;
const fmtDay = (ymd) => new Date(`${ymd}T12:00:00+08:00`).toLocaleDateString(dateLocale(), { month: 'long', day: 'numeric', year: 'numeric' });
const fmtDate = (iso) => new Date(iso).toLocaleDateString(dateLocale(), { month: 'long', day: 'numeric', year: 'numeric' });

async function api(path, opts = {}) {
  const res = await fetch(`${API_URL}${path}`, { ...opts, headers: { ...authHeader(), ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Something went wrong.'); e.status = res.status; e.data = data; throw e; }
  return data;
}

// ---------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------
function Fact({ icon: Icon, children }) {
  return (
    <div className="flex items-center gap-2.5 rounded-xl bg-brand-bg/70 px-3 py-2.5 text-sm text-brand-ink/75">
      <Icon size={17} className="text-brand-primary shrink-0" /> <span>{children}</span>
    </div>
  );
}

function SeverityPill({ severity }) {
  const t = useT();
  const s = SEVERITY[severity] || SEVERITY.normal;
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${s.tone}`}>{t(s.label)}</span>;
}

function Change({ now, before, label }) {
  const t = useT();
  if (before == null) return null;
  const d = now - before;
  if (d === 0) return <span className="inline-flex items-center gap-1 text-xs text-brand-ink/55"><IconMinus size={13} /> {t('Same as {month}', { month: label })}</span>;
  return d < 0
    ? <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700"><IconArrowDownRight size={14} /> {t('{n} lower than {month}', { n: Math.abs(d), month: label })}</span>
    : <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700"><IconArrowUpRight size={14} /> {t('{n} higher than {month}', { n: d, month: label })}</span>;
}

// Score bar with the official severity bands drawn underneath.
function ScoreBar({ scale, score, severity }) {
  const pct = Math.min(100, (score / MAX_SCORE) * 100);
  return (
    <div>
      <div className="relative h-2.5 rounded-full bg-brand-ink/10 overflow-hidden" role="img" aria-label={`${score} out of ${MAX_SCORE}, ${SEVERITY[severity]?.label}`}>
        <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${pct}%`, background: SEVERITY[severity]?.bar }} />
      </div>
      <div className="mt-1 flex h-1.5 overflow-hidden rounded-full" aria-hidden="true">
        {CUTOFFS[scale].map(([sev, lo, hi]) => (
          <span key={sev} className="h-full opacity-35" style={{ width: `${((hi - lo + 1) / (MAX_SCORE + 1)) * 100}%`, background: SEVERITY[sev].bar }} title={`${SEVERITY[sev].label}: ${lo}–${hi}`} />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Result view (a new check-in or one from history)
// ---------------------------------------------------------------------------
function ResultView({ result, previous, onBack, justSubmitted }) {
  const t = useT();
  const prevLabel = previous ? fmtShortMonth(previous.period_month) : null;
  const worst = Math.max(...SECTIONS.map((s) => SEVERITY[result[s.key].severity].rank));
  const needsSupport = worst >= 3;
  const focus = SECTIONS.filter((s) => SEVERITY[result[s.key].severity].rank >= 1);

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <button type="button" onClick={onBack} className="interactive-nav inline-flex items-center gap-1.5 text-sm text-brand-ink/60"><IconArrowLeft size={15} /> {t('Back to Wellness Check-In')}</button>

      <div className="bg-brand-surface rounded-2xl shadow-sm p-6 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-brand-primary">{justSubmitted ? t('Thank you for checking in') : t('Monthly check-in')}</p>
            <h1 className="font-display text-2xl font-semibold mt-1">{fmtMonth(result.period_month)}</h1>
            <p className="text-sm text-brand-ink/55">{t('Completed {date} · about the 7 days before', { date: fmtDate(result.created_at) })}</p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-bg px-3 py-1.5 text-xs text-brand-ink/60"><IconShieldLock size={14} /> {t('Only you can see this')}</span>
        </div>
        <p className="mt-4 rounded-xl bg-brand-bg/70 px-4 py-3 text-xs text-brand-ink/65 flex gap-2">
          <IconInfoCircle size={16} className="shrink-0 text-brand-ink/45" />
          {t('These results come from the DASS-21, a screening and self-reflection tool. They describe how the past week felt — they are not a diagnosis.')}
        </p>
      </div>

      {result.safety_flag && (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-5 sm:p-6">
          <p className="font-semibold text-rose-900 flex items-center gap-2"><IconHeartHandshake size={19} /> {t('You don’t have to go through this alone')}</p>
          <p className="text-sm text-rose-900/80 mt-1.5">{t('You mentioned thoughts of hurting yourself or that life isn’t worth living. Please reach out now — talking to someone can help.')}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <a href="tel:1553" className="interactive inline-flex items-center gap-1.5 rounded-full bg-rose-700 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800"><IconPhone size={15} /> {t('Call NCMH 1553 (free, 24/7)')}</a>
            <Link to="/crisis-companion" className="interactive inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-medium text-rose-800 ring-1 ring-rose-200">{t('Talk to the AI Crisis Companion')}</Link>
            <Link to="/booking" className="interactive inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-medium text-rose-800 ring-1 ring-rose-200">{t('Book a psychologist')}</Link>
          </div>
          <p className="text-xs text-rose-900/60 mt-3">{t('In immediate danger? Call 911. Your barangay health office has also been asked to check on you; they cannot see your answers or scores.')}</p>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        {SECTIONS.map((s) => {
          const r = result[s.key];
          return (
            <div key={s.key} className="bg-brand-surface rounded-2xl shadow-sm p-5 flex flex-col">
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: s.color }} />{t(s.full)}</p>
              </div>
              <div className="mt-3 flex items-end gap-2">
                <p className="font-display text-3xl font-semibold tabular-nums leading-none">{r.score}</p>
                <p className="text-sm text-brand-ink/45 pb-0.5">/ {MAX_SCORE}</p>
                <span className="ml-auto"><SeverityPill severity={r.severity} /></span>
              </div>
              <div className="mt-3"><ScoreBar scale={s.key} score={r.score} severity={r.severity} /></div>
              <p className="mt-3 text-sm text-brand-ink/70 flex-1">{explain(s.key, r.severity)}</p>
              <div className="mt-3"><Change now={r.score} before={previous?.[s.key]?.score} label={prevLabel} /></div>
            </div>
          );
        })}
      </div>

      {needsSupport && !result.safety_flag && (
        <div className="rounded-2xl bg-brand-primary/10 p-5 sm:p-6">
          <p className="font-semibold text-brand-primary flex items-center gap-2"><IconHeartHandshake size={19} /> {t('Extra support may help')}</p>
          <p className="text-sm text-brand-ink/75 mt-1.5">{t('Part of this past week looks like it has been hard. That’s nothing to be ashamed of — a psychologist can help you work through it. You can ask a question anonymously first, with no booking needed.')}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to="/booking" className="interactive inline-flex items-center gap-1.5 rounded-full bg-brand-primary px-4 py-2 text-sm font-semibold text-white hover:bg-brand-primary-dark">{t('Find a psychologist')} <IconChevronRight size={15} /></Link>
            <Link to="/resources/r/knowing-when-to-seek-support" className="interactive inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-medium text-brand-primary">{t('When extra support may help')}</Link>
          </div>
          <p className="text-xs text-brand-ink/50 mt-3">{t('If you ever feel unsafe, call NCMH 1553 (free, 24/7) or 911.')}</p>
        </div>
      )}

      <div className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
        <p className="font-medium flex items-center gap-2"><IconSparkles size={18} className="text-brand-primary" /> {focus.length ? t('Suggested for you') : t('Keep up what’s working')}</p>
        <p className="text-sm text-brand-ink/60 mt-1">
          {focus.length ? t('Small, practical steps based on this check-in. Try whichever feels right.') : t('Your answers were within the usual range in all three areas. These can help you stay steady.')}
        </p>
        <div className="mt-4 grid gap-4 md:grid-cols-3">
          {(focus.length ? focus : SECTIONS).map((s) => {
            const rec = RECOMMENDATIONS[s.key];
            return (
              <div key={s.key} className="rounded-xl border border-brand-ink/10 p-4">
                <p className="text-sm font-semibold">{t(rec.title)}</p>
                <ul className="mt-2 space-y-1 text-xs text-brand-ink/65 list-disc pl-4">{rec.tips.map((tip) => <li key={tip}>{t(tip)}</li>)}</ul>
                <div className="mt-3 space-y-1.5">
                  {rec.links.map((l) => (
                    <Link key={l.to} to={l.to} className="flex items-center gap-1.5 text-xs font-medium text-brand-primary hover:underline"><IconBook2 size={13} /> {t(l.label)}</Link>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        <Link to="/resources" className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-brand-primary hover:underline">{t('Explore all resources')} <IconChevronRight size={15} /></Link>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// History: trend chart + list
// ---------------------------------------------------------------------------
function History({ monthly, legacy, onOpen }) {
  const t = useT();
  const chart = useMemo(() => [...monthly].reverse().map((r) => ({
    month: fmtShortMonth(r.period_month),
    Depression: r.depression.score, Anxiety: r.anxiety.score, Stress: r.stress.score,
  })), [monthly]);

  return (
    <div className="space-y-5">
      <div className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
        <p className="font-medium flex items-center gap-2"><IconChartLine size={18} className="text-brand-primary" /> {t('Your monthly trend')}</p>
        <p className="text-xs text-brand-ink/50 mt-0.5">{t('Scores 0–42 per area. Lower means fewer difficulties that week.')}</p>
        {monthly.length < 2 ? (
          <p className="mt-4 rounded-xl bg-brand-bg/70 px-4 py-6 text-center text-sm text-brand-ink/55">
            {monthly.length === 0 ? t('Your trend will appear here after your monthly check-ins.') : t('Your trend appears after your second monthly check-in.')}
          </p>
        ) : (
          <div className="mt-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chart} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="rgba(28,36,32,0.08)" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: 'rgba(28,36,32,0.55)' }} axisLine={false} tickLine={false} />
                <YAxis domain={[0, MAX_SCORE]} ticks={[0, 14, 28, 42]} tick={{ fontSize: 11, fill: 'rgba(28,36,32,0.55)' }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderRadius: 12, border: '1px solid rgba(28,36,32,0.1)', fontSize: 12 }} />
                <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
                {SECTIONS.map((s) => <Line key={s.key} type="monotone" dataKey={s.key[0].toUpperCase() + s.key.slice(1)} stroke={s.color} strokeWidth={2} dot={{ r: 4 }} activeDot={{ r: 6 }} />)}
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      <div className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
        <p className="font-medium">{t('Previous check-ins')}</p>
        <p className="text-xs text-brand-ink/50 mt-0.5">{t('Only you can see this list.')}</p>
        {monthly.length === 0 && legacy.length === 0 && <p className="mt-4 text-sm text-brand-ink/55">{t('No check-ins yet.')}</p>}
        <ul className="mt-3 divide-y divide-brand-ink/10">
          {monthly.map((r, i) => {
            const prev = monthly[i + 1];
            return (
              <li key={r.result_id}>
                <button type="button" onClick={() => onOpen(r)} className="interactive w-full py-3.5 text-left flex items-center gap-4 hover:bg-brand-bg/50 rounded-lg px-2 -mx-2">
                  <div className="w-28 shrink-0">
                    <p className="text-sm font-medium">{fmtMonth(r.period_month)}</p>
                    <p className="text-[11px] text-brand-ink/45">{fmtDate(r.created_at)}</p>
                  </div>
                  <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                    {SECTIONS.map((s) => (
                      <span key={s.key} className="flex items-center gap-1.5 text-xs text-brand-ink/70">
                        <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
                        {t(s.title)} <b className="tabular-nums">{r[s.key].score}</b>
                        <span className="text-brand-ink/45">· {t(SEVERITY[r[s.key].severity]?.label)}</span>
                        {prev && (r[s.key].score === prev[s.key].score ? <IconMinus size={12} className="text-brand-ink/40" aria-label={t('no change')} />
                          : r[s.key].score < prev[s.key].score ? <IconArrowDownRight size={13} className="text-emerald-600" aria-label={t('lower')} /> : <IconArrowUpRight size={13} className="text-amber-600" aria-label={t('higher')} />)}
                      </span>
                    ))}
                  </div>
                  <IconChevronRight size={16} className="text-brand-ink/30 shrink-0" />
                </button>
              </li>
            );
          })}
        </ul>
        {legacy.length > 0 && (
          <details className="mt-3 rounded-xl bg-brand-bg/60 px-4 py-3">
            <summary className="cursor-pointer text-xs font-medium text-brand-ink/60">{t('Earlier quick checks ({count}) — older version, scored 0–15, not comparable', { count: legacy.length })}</summary>
            <ul className="mt-2 space-y-1.5">
              {legacy.map((r) => (
                <li key={r.result_id} className="text-xs text-brand-ink/60">
                  {fmtDate(r.created_at)} · {t('Mood')} {r.legacy.mood.score} · {t('Anxiety')} {r.legacy.anxiety.score} · {t('Stress')} {r.legacy.stress.score}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
function Assessment() {
  const t = useT();
  const user = JSON.parse(localStorage.getItem('openup_user') || 'null');
  const [data, setData] = useState(null); // GET /assessment/me
  const [loadError, setLoadError] = useState('');
  const [view, setView] = useState('home'); // home | consent | form | review | result
  const [consent, setConsent] = useState(false);
  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState({});
  const [fromReview, setFromReview] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [shown, setShown] = useState(null); // { result, justSubmitted }

  const load = useCallback(() => {
    api('/assessment/me').then((d) => { setData(d); setLoadError(''); }).catch((e) => setLoadError(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);

  const monthly = useMemo(() => (data?.results || []).filter((r) => r.instrument === 'dass21'), [data]);
  const legacy = useMemo(() => (data?.results || []).filter((r) => r.instrument !== 'dass21'), [data]);
  const previousOf = (r) => monthly.find((m) => m.period_month < r.period_month) || null;

  const step = STEPS[idx];
  const answered = answers[step?.key] !== undefined;
  const allAnswered = STEPS.every((s) => answers[s.key] !== undefined);

  const choose = (value) => setAnswers((a) => ({ ...a, [step.key]: value }));
  const next = () => {
    if (!answered) return;
    if (fromReview || idx === STEPS.length - 1) { setFromReview(false); setView('review'); return; }
    setIdx(idx + 1);
  };
  const back = () => {
    if (fromReview) { setFromReview(false); setView('review'); return; }
    if (idx === 0) { setView('consent'); return; }
    setIdx(idx - 1);
  };

  // Number keys 0-3 pick an answer; Enter goes next.
  useEffect(() => {
    if (view !== 'form') return undefined;
    const onKey = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (['0', '1', '2', '3'].includes(e.key)) setAnswers((a) => ({ ...a, [STEPS[idx].key]: Number(e.key) }));
      if (e.key === 'Enter' && answers[STEPS[idx].key] !== undefined) {
        if (fromReview || idx === STEPS.length - 1) { setFromReview(false); setView('review'); } else setIdx(idx + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [view, idx, answers, fromReview]);

  const submit = async () => {
    setSubmitError('');
    const payload = { user_id: user.user_id, answers: Object.fromEntries(STEPS.filter((s) => s.kind === 'item').map((s) => [s.key, answers[s.key]])), safety: answers.safety };
    try {
      const r = await api('/assessment', { method: 'POST', body: JSON.stringify(payload) });
      setShown({ result: r, justSubmitted: true });
      setView('result');
      setAnswers({}); setIdx(0); setConsent(false);
      load();
    } catch (e) {
      setSubmitError(e.message);
      if (e.status === 409) load();
      throw e; // keep the confirm dialog's error visible
    }
  };

  if (!user) return null;

  // ---- Result
  if (view === 'result' && shown) {
    return (
      <Layout>
        <ResultView result={shown.result} previous={previousOf(shown.result)} justSubmitted={shown.justSubmitted} onBack={() => { setShown(null); setView('home'); }} />
      </Layout>
    );
  }

  // ---- Consent
  if (view === 'consent') {
    return (
      <Layout>
        <div className="max-w-xl mx-auto bg-brand-surface rounded-2xl shadow-sm p-6 sm:p-8 checkin-enter">
          <h1 className="font-display text-xl font-semibold">{t('Before you begin')}</h1>
          <p className="text-brand-ink/60 text-sm mt-1 mb-5">{t('Please read this first.')}</p>
          <div className="space-y-4 text-sm">
            {[
              [t('How your answers are used'), t('Your answers are scored to show how the past week felt in three areas and to suggest helpful resources. Only the three scores are saved — not your individual answers. Nothing is used for research, insurance or anything outside OpenUp.')],
              [t('Who can see your results'), <>{t('Only you. Psychologists you’ve booked can see your scores only if you turn on “Share my wellness data with my psychologists” in')} <Link to="/privacy-settings" className="underline">{t('Privacy Settings')}</Link>{t('. Barangay (LGU) staff and admins cannot see your answers or scores.')}</>],
              [t('The safety question'), t('At the end there is one separate question about your safety. If you answer yes, your barangay health office is asked to check on you so you get help — they still won’t see your answers or scores.')],
              [t('Voluntary'), t('You can stop at any time without saving anything. Skipping a month never affects your access to OpenUp.')],
              [t('Not a diagnosis'), t('This is a screening and self-reflection tool, not a medical diagnosis, and no clinician reviews it in real time. If you need help now, call NCMH 1553 (free, 24/7) or 911.')],
            ].map(([title, d]) => (
              <div key={title} className="flex gap-3">
                <IconCircleCheck size={18} className="text-brand-primary shrink-0 mt-0.5" />
                <div><p className="font-medium text-brand-ink">{title}</p><p className="text-brand-ink/60 mt-0.5">{d}</p></div>
              </div>
            ))}
          </div>
          <label className="flex items-start gap-2.5 mt-6 cursor-pointer">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 w-4 h-4 accent-[#2F5D50] shrink-0" />
            <span className="text-sm text-brand-ink/80">{t('I’ve read this and agree to continue.')}</span>
          </label>
          <div className="flex gap-2 mt-5">
            <button onClick={() => setView('home')} className="flex-1 border border-brand-ink/15 py-2.5 rounded-full font-medium hover:bg-brand-ink/5">{t('Back')}</button>
            <button onClick={() => { setIdx(0); setView('form'); }} disabled={!consent} className="flex-1 bg-brand-primary text-white py-2.5 rounded-full font-medium hover:bg-brand-primary-dark disabled:opacity-40">{t('Begin')}</button>
          </div>
        </div>
      </Layout>
    );
  }

  // ---- Questions
  if (view === 'form') {
    const itemNo = step.kind === 'item' ? idx + 1 : null;
    const pct = (Object.keys(answers).filter((k) => k !== 'safety').length / ITEM_COUNT) * 100;
    const firstOfSection = step.kind === 'item' && step.inSection === 0;
    return (
      <Layout>
        <div className="max-w-2xl mx-auto">
          <div className="flex items-center justify-between gap-3 text-xs font-medium text-brand-ink/55 mb-2">
            <span className="inline-flex items-center gap-1.5">
              {step.kind === 'item'
                ? <><span className="h-2 w-2 rounded-full" style={{ background: step.section.color }} /> {t('Section {n} of 3', { n: step.sectionIndex + 1 })} · {t(step.section.full)}</>
                : <><IconHeartHandshake size={14} /> {t('One more question')}</>}
            </span>
            <span className="tabular-nums">{itemNo ? t('Question {n} of {total}', { n: itemNo, total: ITEM_COUNT }) : t('Safety check')}</span>
          </div>
          <div className="h-2 bg-brand-ink/10 rounded-full overflow-hidden" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-brand-primary rounded-full transition-[width] duration-300" style={{ width: `${pct}%` }} />
          </div>
          <div className="mt-2 flex gap-1" aria-hidden="true">
            {SECTIONS.map((s, i) => (
              <span key={s.key} className={`flex-1 text-center text-[10px] uppercase tracking-wide ${step.kind === 'item' && step.sectionIndex === i ? 'font-semibold text-brand-ink/70' : 'text-brand-ink/35'}`}>{t(s.title)}</span>
            ))}
          </div>

          <div key={step.key} className="checkin-enter mt-5 bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-7">
            {firstOfSection && (
              <p className="mb-4 rounded-xl bg-brand-bg/70 px-3 py-2 text-xs text-brand-ink/60">{DASS_INSTRUCTIONS}{t('__dass_english_note') !== '__dass_english_note' && <span className="block mt-1 text-brand-ink/50">{t('__dass_english_note')}</span>}</p>
            )}
            {step.kind === 'item' ? (
              <>
                <p className="text-xs font-medium text-brand-ink/45">{t('Over the past week…')}</p>
                <p className="mt-1.5 text-lg sm:text-xl font-medium leading-snug text-brand-ink min-h-14">{ITEMS[step.n]}</p>
                <div role="radiogroup" aria-label={t('How much did this apply to you?')} className="mt-5 grid gap-2">
                  {SCALE.map((o) => {
                    const on = answers[step.key] === o.value;
                    return (
                      <button
                        key={o.value} type="button" role="radio" aria-checked={on} onClick={() => choose(o.value)}
                        className={`interactive flex items-center gap-3 rounded-xl border px-4 py-3 text-left transition ${on ? 'border-brand-primary bg-brand-primary/[0.07] ring-1 ring-brand-primary' : 'border-brand-ink/12 hover:border-brand-ink/25 hover:bg-brand-bg/50'}`}
                      >
                        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${on ? 'bg-brand-primary text-white' : 'bg-brand-bg text-brand-ink/60'}`}>{on ? <IconCheck size={16} /> : o.value}</span>
                        <span className={`text-sm ${on ? 'text-brand-ink font-medium' : 'text-brand-ink/75'}`}>{o.label}</span>
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <>
                <p className="text-xs font-medium text-brand-ink/45">{t('This question is separate from the 21-item check-in and is not scored.')}</p>
                <p className="mt-1.5 text-lg sm:text-xl font-medium leading-snug">{t(SAFETY_QUESTION.text)}</p>
                <div role="radiogroup" aria-label={t('Safety question')} className="mt-5 grid grid-cols-2 gap-2">
                  {SAFETY_QUESTION.options.map((o) => {
                    const on = answers.safety === o.value;
                    return (
                      <button key={o.value} type="button" role="radio" aria-checked={on} onClick={() => choose(o.value)}
                        className={`interactive rounded-xl border px-4 py-3 text-sm transition ${on ? 'border-brand-primary bg-brand-primary/[0.07] ring-1 ring-brand-primary font-medium' : 'border-brand-ink/12 text-brand-ink/75 hover:bg-brand-bg/50'}`}>
                        {t(o.label)}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-4 text-xs text-brand-ink/55">{t('If you’re in danger right now, call 911 or NCMH 1553 (free, 24/7).')}</p>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 mt-5">
            <button onClick={back} className="interactive inline-flex items-center justify-center gap-1.5 flex-1 sm:flex-none sm:px-6 border border-brand-ink/15 py-2.5 rounded-full font-medium hover:bg-brand-ink/5"><IconArrowLeft size={16} /> {fromReview ? t('Review') : t('Previous')}</button>
            <span className="hidden sm:block flex-1 text-center text-xs text-brand-ink/40">{answered ? t('Press Enter to continue') : t('Choose an answer to continue')}</span>
            <button onClick={next} disabled={!answered} className="interactive inline-flex items-center justify-center gap-1.5 flex-1 sm:flex-none sm:px-6 bg-brand-primary text-white py-2.5 rounded-full font-medium hover:bg-brand-primary-dark disabled:opacity-40">
              {fromReview ? t('Back to review') : idx === STEPS.length - 1 ? t('Review answers') : t('Next')} <IconArrowRight size={16} />
            </button>
          </div>
        </div>
      </Layout>
    );
  }

  // ---- Review
  if (view === 'review') {
    const jump = (i) => { setIdx(i); setFromReview(true); setView('form'); };
    return (
      <Layout>
        <div className="max-w-2xl mx-auto checkin-enter">
          <h1 className="font-display text-2xl font-semibold">{t('Review your answers')}</h1>
          <p className="text-sm text-brand-ink/60 mt-1 mb-5">{t('Check everything looks right. Tap any answer to change it.')}</p>
          {SECTIONS.map((s) => (
            <div key={s.key} className="bg-brand-surface rounded-2xl shadow-sm p-4 sm:p-5 mb-4">
              <p className="font-medium flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full" style={{ background: s.color }} /> {s.full}</p>
              <ul className="mt-2 divide-y divide-brand-ink/[0.06]">
                {s.items.map((n) => {
                  const i = STEPS.findIndex((x) => x.key === `q${n}`);
                  return (
                    <li key={n}>
                      <button type="button" onClick={() => jump(i)} className="interactive w-full flex items-start gap-3 py-2.5 text-left group">
                        <span className="flex-1 text-sm text-brand-ink/75">{ITEMS[n]}</span>
                        <span className="text-xs font-medium text-brand-primary whitespace-nowrap">{SCALE[answers[`q${n}`]]?.short ?? '—'}</span>
                        <IconPencil size={14} className="text-brand-ink/30 group-hover:text-brand-primary shrink-0 mt-0.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          <div className="bg-brand-surface rounded-2xl shadow-sm p-4 sm:p-5 mb-4">
            <button type="button" onClick={() => jump(STEPS.length - 1)} className="interactive w-full flex items-start gap-3 text-left group">
              <span className="flex-1 text-sm text-brand-ink/75">{t(SAFETY_QUESTION.text)}</span>
              <span className="text-xs font-medium text-brand-primary whitespace-nowrap">{t(SAFETY_QUESTION.options.find((o) => o.value === answers.safety)?.label || '—')}</span>
              <IconPencil size={14} className="text-brand-ink/30 group-hover:text-brand-primary shrink-0 mt-0.5" />
            </button>
          </div>
          {submitError && <p role="alert" className="mb-3 rounded-xl bg-red-50 px-4 py-2.5 text-sm text-red-700">{submitError}</p>}
          <div className="flex gap-2">
            <button onClick={() => jump(STEPS.length - 1)} className="flex-1 sm:flex-none sm:px-6 border border-brand-ink/15 py-2.5 rounded-full font-medium hover:bg-brand-ink/5">{t('Previous')}</button>
            <button
              disabled={!allAnswered}
              onClick={() => confirmAction({
                title: t('Submit Check-In'),
                message: t('Your {month} check-in will be scored and saved. You can take the next one from {date}.', { month: fmtMonth(data?.this_month?.period || ''), date: data?.this_month?.next_available ? fmtDay(data.this_month.next_available) : t('next month') }),
                question: t('Are you ready to see your results?'),
                cancelLabel: t('Keep Reviewing'), confirmLabel: t('Yes, Submit'), tone: 'neutral',
                onConfirm: submit,
              })}
              className="flex-1 bg-brand-primary text-white py-2.5 rounded-full font-semibold hover:bg-brand-primary-dark disabled:opacity-40"
            >
              {t('Submit & see my results')}
            </button>
          </div>
        </div>
      </Layout>
    );
  }

  // ---- Home
  const tm = data?.this_month;
  const current = tm?.completed ? monthly.find((r) => r.result_id === tm.result_id) : null;
  return (
    <Layout>
      <div className="max-w-3xl mx-auto space-y-5">
        <div className="bg-brand-surface rounded-2xl shadow-sm p-6 sm:p-8">
          <div className="flex items-start gap-4">
            <span className="hidden sm:flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand-primary/10 text-brand-primary"><IconMoodSmile size={24} /></span>
            <div>
              <h1 className="font-display text-2xl font-semibold">{t('OpenUp Monthly Mental Wellness Check-In')}</h1>
              <p className="text-sm text-brand-ink/70 mt-2 leading-relaxed">
                {t('Taking care of your mental well-being starts with understanding how you feel. This short assessment helps you reflect on your emotional well-being, anxiety, and stress levels. Your answers will help you understand your current well-being and discover helpful resources and support.')}
              </p>
            </div>
          </div>
          <div className="mt-5 grid gap-2 sm:grid-cols-2">
            <Fact icon={IconClock}>{t('About 5–10 minutes')}</Fact>
            <Fact icon={IconListNumbers}>{t('21 short statements')}</Fact>
            <Fact icon={IconCategory}>{t('3 areas: mood, anxiety and stress')}</Fact>
            <Fact icon={IconCalendarWeek}>{t('Answer about the past 7 days')}</Fact>
          </div>
          <div className="mt-4 grid gap-2 sm:grid-cols-2 text-xs text-brand-ink/60">
            <p className="flex gap-2 rounded-xl border border-brand-ink/10 px-3 py-2.5"><IconInfoCircle size={16} className="shrink-0 text-brand-ink/40" /> {t('A screening and self-reflection tool based on the DASS-21 — not a medical diagnosis.')}</p>
            <p className="flex gap-2 rounded-xl border border-brand-ink/10 px-3 py-2.5"><IconShieldLock size={16} className="shrink-0 text-brand-ink/40" /> {t('Private and confidential. Only you can see your results unless you choose to share them with your psychologist.')}</p>
          </div>

          {loadError ? (
            <div className="mt-6 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 flex items-center justify-between gap-3">
              <span className="flex items-center gap-2"><IconAlertTriangle size={16} /> {loadError}</span>
              <button onClick={load} className="font-medium underline">{t('Try again')}</button>
            </div>
          ) : !data ? (
            <div className="mt-6 flex items-center justify-center gap-2 py-3 text-sm text-brand-ink/50"><IconLoader2 size={16} className="animate-spin" /> {t('Loading…')}</div>
          ) : data.available === false ? (
            <p className="mt-6 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">{t('The monthly check-in is being updated. Please check back soon.')}</p>
          ) : tm?.completed ? (
            <div className="mt-6 rounded-2xl bg-brand-primary/10 p-4 sm:flex sm:items-center sm:justify-between gap-4">
              <div>
                <p className="font-medium text-brand-primary flex items-center gap-2"><IconCircleCheck size={18} /> {t('{month} check-in completed', { month: fmtMonth(tm.period) })}</p>
                <p className="text-sm text-brand-ink/65 mt-0.5">{t('Your next check-in opens on {date}.', { date: fmtDay(tm.next_available) })}</p>
              </div>
              {current && <button onClick={() => { setShown({ result: current, justSubmitted: false }); setView('result'); }} className="mt-3 sm:mt-0 shrink-0 inline-flex items-center gap-1.5 rounded-full bg-brand-primary px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary-dark">{t('View my results')} <IconChevronRight size={15} /></button>}
            </div>
          ) : (
            <button onClick={() => setView('consent')} className="interactive mt-6 w-full inline-flex items-center justify-center gap-2 bg-brand-primary text-white py-3.5 rounded-full text-base font-semibold hover:bg-brand-primary-dark shadow-lg shadow-brand-primary/20">
              {t('Start {month} Check-In', { month: fmtMonth(tm.period) })} <IconArrowRight size={18} />
            </button>
          )}
        </div>

        {data && <History monthly={monthly} legacy={legacy} onOpen={(r) => { setShown({ result: r, justSubmitted: false }); setView('result'); }} />}

        <p className="text-[11px] text-brand-ink/40 text-center px-4">
          {t('Questions from the DASS-21 (Lovibond & Lovibond, 1995), a public-domain screening questionnaire. Scoring follows the official manual.')}
        </p>
      </div>
    </Layout>
  );
}

export default Assessment;
