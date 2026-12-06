import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, Link, useSearchParams } from 'react-router-dom';
import { ComposedChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import {
  IconArrowLeft, IconCalendarEvent, IconClockHour4, IconCircleCheck, IconFlag, IconLock, IconNotes, IconPlus,
  IconPencil, IconTrash, IconSearch, IconX, IconHeartbeat, IconTimeline, IconVideo, IconUser, IconChecklist,
  IconAlertTriangle, IconArrowBackUp,
} from '@tabler/icons-react';
import PsychologistLayout from '../components/PsychologistLayout';
import PsychologistTopBar from '../components/PsychologistTopBar';
import { getJson } from '../utils/resourceApi';
import { confirmAction } from '../utils/confirm';
import { showToast } from '../utils/toast';
import { SEVERITY } from '../utils/dass21';
import { emojiForEntry, labelForEntry, LEVEL_FALLBACK_EMOJI } from '../utils/emotions';

const send = (path, method, body) => getJson(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const AVATAR = ['bg-emerald-100 text-emerald-700', 'bg-sky-100 text-sky-700', 'bg-violet-100 text-violet-700', 'bg-amber-100 text-amber-700', 'bg-teal-100 text-teal-700', 'bg-rose-100 text-rose-700'];
const avatarFor = (name) => { let h = 0; for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0; return AVATAR[h % AVATAR.length]; };
const initials = (name) => (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const dayOf = (d) => new Date(d.length === 10 ? `${d}T12:00:00+08:00` : d);
const fmtDate = (d) => (d ? dayOf(d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '—');
const fmtWhen = (d) => (d ? new Date(d).toLocaleString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
const todayPH = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
const card = 'bg-brand-surface rounded-2xl shadow-sm p-5';
const inputCls = 'w-full border border-brand-ink/15 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-primary/30';

const STATE = {
  pending: ['Pending', 'bg-slate-100 text-slate-700'],
  awaiting_payment: ['Confirmed · awaiting payment', 'bg-orange-100 text-orange-800'],
  rescheduled: ['Rescheduled', 'bg-violet-100 text-violet-800'],
  confirmed: ['Confirmed', 'bg-sky-100 text-sky-800'],
  needs_completion: ['Ended · not marked complete', 'bg-amber-100 text-amber-800'],
  completed: ['Completed', 'bg-green-100 text-green-700'],
  cancelled: ['Cancelled', 'bg-brand-ink/5 text-brand-ink/55'],
  declined: ['Declined', 'bg-brand-ink/5 text-brand-ink/55'],
};
const LEVEL_COLOR = { 1: '#C8664A', 2: '#DE9455', 3: '#AEB5B0', 4: '#6FAE8E', 5: '#2F5D50' };
const TABS = [['overview', 'Overview'], ['wellness', 'Wellness history'], ['sessions', 'Sessions'], ['notes', 'Private notes'], ['follow-ups', 'Follow-ups']];

function Modal({ title, onClose, children, wide }) {
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') onClose(); }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-start sm:items-center justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`bg-brand-surface rounded-2xl shadow-xl w-full ${wide ? 'max-w-2xl' : 'max-w-md'} my-6`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 pt-5 pb-3 border-b border-brand-ink/[0.06]">
          <p className="font-display text-lg font-semibold">{title}</p>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 rounded-full text-brand-ink/40 hover:text-brand-ink/70 hover:bg-brand-ink/5"><IconX size={18} /></button>
        </div>
        <div className="px-6 py-5 max-h-[75vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

// ---------------- Overview ----------------
function Overview({ p }) {
  const [now] = useState(() => Date.now());
  const c = p.client;
  const moods = p.wellness.mood_entries;
  const today = todayPH();
  const since30 = new Date(now - 30 * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  const checkinDays = new Set(moods.filter((m) => m.entry_date >= since30 && m.entry_date <= today).map((m) => m.entry_date)).size;
  const pastSessions = p.sessions.filter((s) => ['completed', 'needs_completion'].includes(s.state));
  const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b.mood_level, 0) / xs.length : null);
  const since14 = new Date(now - 14 * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  const recent = avg(moods.filter((m) => m.entry_date >= since14));
  const before = avg(moods.filter((m) => m.entry_date < since14 && m.entry_date >= new Date(now - 28 * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })));
  const trend = recent == null ? 'No check-ins in the last 2 weeks' : before == null ? 'Not enough earlier check-ins to compare'
    : recent - before > 0.4 ? 'Self-reported mood is a little brighter than the 2 weeks before' : before - recent > 0.4 ? 'Self-reported mood is a little lower than the 2 weeks before' : 'Self-reported mood is about the same as the 2 weeks before';
  const engagement = [
    c.first_session && `Working together since ${fmtDate(c.first_session)}`,
    `${c.completed_sessions} completed session${c.completed_sessions === 1 ? '' : 's'}`,
    c.next_session ? `next session ${fmtWhen(c.next_session.schedule)}` : 'no session scheduled yet',
  ].filter(Boolean).join(' · ');
  const tlIcon = { booking: IconCalendarEvent, session: IconCircleCheck, cancel: IconX, note: IconNotes, follow_up: IconFlag };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px] items-start">
      <div className="space-y-4 min-w-0">
        <section className={card}>
          <h2 className="font-display text-base font-semibold mb-1">Client overview</h2>
          <p className="text-sm text-brand-ink/60 mb-4">{engagement}.</p>
          <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-2.5 text-sm">
            {[
              ['Email', c.email], ['Age', c.age != null ? `${c.age} · ${c.age_group_label}` : 'Not on file'], ['Barangay', c.barangay || '—'], ['First appointment', fmtDate(c.first_session)],
              ['Completed sessions', c.completed_sessions], ['Last session', fmtDate(c.last_session)],
              ['Upcoming appointment', c.next_session ? fmtWhen(c.next_session.schedule) : 'None scheduled'],
              ['Follow-up', c.needs_follow_up ? c.follow_up_reasons.join(' · ') : 'Nothing due'],
              ['Wellness data', c.wellness_shared ? 'Shared with you' : 'Not shared by the client'],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 border-b border-brand-ink/[0.05] pb-2"><dt className="text-brand-ink/55">{k}</dt><dd className="font-medium text-right">{v}</dd></div>
            ))}
          </dl>
        </section>

        <section className={card}>
          <h2 className="font-display text-base font-semibold mb-3">Wellness progress summary</h2>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              ['Check-in days (last 30)', c.wellness_shared ? `${checkinDays}/30` : '—'],
              ['Past sessions completed', `${pastSessions.filter((s) => s.state === 'completed').length}/${pastSessions.length}`],
              ['Private notes', p.notes_count],
              ['Open follow-ups', c.open_follow_ups],
            ].map(([l, v]) => (
              <div key={l} className="rounded-xl bg-brand-bg px-3 py-3"><p className="text-xl font-semibold tabular-nums">{v}</p><p className="text-[11px] text-brand-ink/55 leading-tight mt-0.5">{l}</p></div>
            ))}
          </div>
          <p className="text-sm text-brand-ink/70 mt-4">{c.wellness_shared ? trend : 'Mood trends are hidden because this client has not turned on wellness sharing.'}</p>
          <p className="text-[11px] text-brand-ink/45 mt-1">Based on self-reported check-ins. It is not a clinical assessment or a recovery score.</p>
        </section>
      </div>

      <section className={card}>
        <h2 className="font-display text-base font-semibold mb-3 flex items-center gap-2"><IconTimeline size={18} className="text-brand-primary" /> Activity timeline</h2>
        {p.upcoming[0] && (
          <p className="text-xs rounded-xl bg-sky-50 text-sky-800 px-3 py-2 mb-3">Upcoming: session on {fmtWhen(p.upcoming[0].schedule)}</p>
        )}
        {p.timeline.length === 0 ? <p className="text-sm text-brand-ink/50">No activity yet.</p> : (
          <ol className="relative border-l border-brand-ink/10 ml-2 space-y-3">
            {p.timeline.slice(0, 25).map((e, i) => {
              const Icon = tlIcon[e.type] || IconClockHour4;
              return (
                <li key={i} className="ml-4">
                  <span className="absolute -left-[9px] mt-0.5 w-4 h-4 rounded-full bg-white border border-brand-ink/15 flex items-center justify-center"><Icon size={10} className="text-brand-primary" /></span>
                  <p className="text-sm text-brand-ink/80 leading-snug">{e.text}</p>
                  <p className="text-[11px] text-brand-ink/45">{fmtWhen(e.at)}</p>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}

// ---------------- Wellness history ----------------
const RANGES = [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 3 months'], ['all', 'All time'], ['custom', 'Custom range']];
function MoodTip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="rounded-xl bg-white shadow-lg border border-brand-ink/10 px-3 py-2 text-xs">
      <p className="text-brand-ink/55">{fmtDate(d.entry_date)}</p>
      <p className="font-medium mt-0.5">{emojiForEntry(d)} {labelForEntry(d)} <span className="text-brand-ink/45">· {d.mood_level}/5</span></p>
      {d.tags?.length > 0 && <p className="text-brand-ink/55 mt-0.5">Contributing: {d.tags.join(', ')}</p>}
    </div>
  );
}
function MoodDot({ cx, cy, payload }) {
  if (cx == null || cy == null) return null;
  return <circle cx={cx} cy={cy} r={5} fill={LEVEL_COLOR[payload.mood_level] || '#2F5D50'} stroke="#fff" strokeWidth={2} />;
}

function Wellness({ p }) {
  const [now] = useState(() => Date.now());
  const [range, setRange] = useState('30');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState(todayPH());
  if (!p.wellness.shared) {
    return <p className={`${card} text-sm text-brand-ink/70`}>This client has not turned on “Share my wellness data with my psychologists” in their Privacy Settings, so mood check-ins and assessment results are hidden. Session history, notes and follow-ups still work.</p>;
  }
  const all = p.wellness.mood_entries;
  const start = range === 'all' ? '' : range === 'custom' ? from : new Date(now - (Number(range) - 1) * 864e5).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  const end = range === 'custom' ? to : todayPH();
  const rows = all.filter((m) => (!start || m.entry_date >= start) && (!end || m.entry_date <= end)).map((m) => ({ ...m, label: dayOf(m.entry_date).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' }) }));
  const freq = {};
  rows.forEach((m) => { const k = labelForEntry(m); freq[k] = freq[k] || { n: 0, e: emojiForEntry(m) }; freq[k].n += 1; });
  const topFreq = Object.entries(freq).sort((a, b) => b[1].n - a[1].n).slice(0, 8);
  const tagFreq = {};
  rows.forEach((m) => (m.tags || []).forEach((t) => { tagFreq[t] = (tagFreq[t] || 0) + 1; }));

  return (
    <div className="space-y-4">
      <section className={card}>
        <div className="flex items-start justify-between gap-3 flex-wrap mb-3">
          <div>
            <h2 className="font-display text-base font-semibold">Mood check-in history</h2>
            <p className="text-xs text-brand-ink/50">Self-reported by the client, 1 (low) to 5 (calm). Not a diagnosis.</p>
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Date range">
            {RANGES.map(([k, l]) => (
              <button key={k} type="button" onClick={() => setRange(k)} aria-pressed={range === k} className={`text-xs font-medium px-3 py-1.5 rounded-full transition-colors ${range === k ? 'bg-brand-primary text-white' : 'border border-brand-ink/15 text-brand-ink/65 hover:bg-brand-primary/5'}`}>{l}</button>
            ))}
          </div>
        </div>
        {range === 'custom' && (
          <div className="flex flex-wrap gap-3 mb-3 text-xs">
            <label className="flex items-center gap-2">From <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="border border-brand-ink/15 rounded-lg px-2 py-1" /></label>
            <label className="flex items-center gap-2">To <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} className="border border-brand-ink/15 rounded-lg px-2 py-1" /></label>
          </div>
        )}
        {rows.length === 0 ? <p className="text-sm text-brand-ink/50 py-8 text-center">No check-ins in this period.</p> : (
          <>
            <div className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={rows} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="#1C24200F" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} interval="preserveStartEnd" minTickGap={18} />
                  <YAxis domain={[1, 5]} ticks={[1, 2, 3, 4, 5]} tickFormatter={(v) => LEVEL_FALLBACK_EMOJI[v]} tickLine={false} axisLine={false} width={32} fontSize={13} />
                  <Tooltip content={<MoodTip />} cursor={{ stroke: '#2F5D5030' }} />
                  <Line type="monotone" dataKey="mood_level" stroke="#2F5D5066" strokeWidth={2} dot={<MoodDot />} activeDot={{ r: 7 }} isAnimationActive={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="text-xs text-brand-ink/50 mt-1">{rows.length} check-in{rows.length === 1 ? '' : 's'} in this period.</p>
          </>
        )}
      </section>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className={card}>
          <h3 className="text-sm font-semibold mb-2">Emotions selected</h3>
          {topFreq.length === 0 ? <p className="text-sm text-brand-ink/50">None in this period.</p> : (
            <div className="flex flex-wrap gap-2">{topFreq.map(([l, v]) => <span key={l} className="text-xs rounded-full bg-brand-bg px-3 py-1.5">{v.e} {l} <b className="ml-0.5">×{v.n}</b></span>)}</div>
          )}
          {Object.keys(tagFreq).length > 0 && (
            <>
              <h3 className="text-sm font-semibold mt-4 mb-2">What the client said was contributing</h3>
              <div className="flex flex-wrap gap-2">{Object.entries(tagFreq).sort((a, b) => b[1] - a[1]).map(([t, n]) => <span key={t} className="text-xs rounded-full border border-brand-ink/10 px-3 py-1">{t} ×{n}</span>)}</div>
            </>
          )}
          <p className="text-[11px] text-brand-ink/45 mt-4">Voice journal entries and AI Companion chats stay private to the client and are never shown here.</p>
        </section>
        <section className={card}>
          <h3 className="text-sm font-semibold mb-2">Wellness check-ins (assessments)</h3>
          <p className="text-[11px] text-brand-ink/45 -mt-1 mb-2">Monthly DASS-21 screening: D = depression, A = anxiety, S = stress, each 0–42. A screening result, not a diagnosis.</p>
          {p.wellness.assessments.length === 0 ? <p className="text-sm text-brand-ink/50">No assessments yet.</p> : (
            <ul className="divide-y divide-brand-ink/[0.06]">
              {p.wellness.assessments.slice(0, 8).map((a) => (
                <li key={a.created_at} className="py-2 flex items-center gap-3 text-sm">
                  <span className="text-brand-ink/55 w-28 shrink-0 text-xs">{fmtDate(a.created_at)}</span>
                  <span className="flex-1">{a.safety_flag ? <span className="inline-flex items-center gap-1 text-red-700"><IconAlertTriangle size={14} /> Possible safety concern flagged</span> : ({ low: 'Feeling steady', moderate: 'Some strain showing', elevated: 'Carrying a lot right now' })[a.overall_band] || '—'}</span>
                  {a.instrument === 'dass21'
                    ? <span className="text-[11px] text-brand-ink/55" title="DASS-21, each 0-42">D {a.mood_score} {SEVERITY[a.depression_severity]?.label || ''} · A {a.anxiety_score} {SEVERITY[a.anxiety_severity]?.label || ''} · S {a.stress_score} {SEVERITY[a.stress_severity]?.label || ''}</span>
                    : <span className="text-[11px] text-brand-ink/45" title="Earlier quick check, each 0-15">M {a.mood_score} · A {a.anxiety_score} · S {a.stress_score} /15</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

// ---------------- Sessions ----------------
function SessionRow({ s, onOpen }) {
  const [l, cls] = STATE[s.state] || STATE.confirmed;
  return (
    <li>
      <button type="button" onClick={() => onOpen(s)} className="w-full text-left flex items-center gap-3 flex-wrap px-3 py-3 rounded-xl hover:bg-brand-primary/[0.04] transition-colors">
        <span className="text-sm font-medium w-56">{fmtWhen(s.schedule)}</span>
        <span className="text-xs text-brand-ink/55">{s.consultation_mode === 'face_to_face' ? 'Face-to-face' : 'Online'}</span>
        <span className={`ml-auto text-xs font-medium px-2.5 py-1 rounded-full ${cls}`}>{l}</span>
        {s.rescheduled && <span className="text-[11px] text-violet-700">rescheduled</span>}
      </button>
    </li>
  );
}

function Sessions({ p }) {
  const [now] = useState(() => Date.now());
  const [open, setOpen] = useState(null);
  const upcoming = p.sessions.filter((s) => new Date(s.schedule).getTime() > now && !['cancelled', 'declined', 'completed'].includes(s.state)).sort((a, b) => a.schedule.localeCompare(b.schedule));
  const past = p.sessions.filter((s) => !upcoming.includes(s));
  return (
    <div className="grid gap-4 lg:grid-cols-2 items-start">
      <section className={card}>
        <h2 className="font-display text-base font-semibold mb-2">Upcoming appointments</h2>
        {upcoming.length === 0 ? <p className="text-sm text-brand-ink/50">No upcoming appointments.</p> : <ul>{upcoming.map((s) => <SessionRow key={s.booking_id} s={s} onOpen={setOpen} />)}</ul>}
      </section>
      <section className={card}>
        <h2 className="font-display text-base font-semibold mb-2">Past sessions</h2>
        {past.length === 0 ? <p className="text-sm text-brand-ink/50">No past sessions yet.</p> : <ul>{past.map((s) => <SessionRow key={s.booking_id} s={s} onOpen={setOpen} />)}</ul>}
      </section>
      {open && (
        <Modal title="Session record" onClose={() => setOpen(null)}>
          <dl className="text-sm divide-y divide-brand-ink/[0.06]">
            {[
              ['Date & time', fmtWhen(open.schedule)], ['Type', open.consultation_mode === 'face_to_face' ? 'Face-to-face' : 'Online'],
              ['Session', open.session_type === 'group' ? 'Group' : 'Individual'], ['Status', (STATE[open.state] || STATE.confirmed)[0]],
              ['Completed', open.completed_at ? fmtWhen(open.completed_at) : 'Not marked complete'], ['Payment', open.payment || 'None'],
              ['Psychologist', 'You'], ['Client’s reason for booking', open.reason || '—'],
            ].map(([k, v]) => <div key={k} className="flex justify-between gap-3 py-2"><dt className="text-brand-ink/55">{k}</dt><dd className="font-medium text-right">{v}</dd></div>)}
          </dl>
          <div className="flex flex-wrap gap-2 mt-4">
            {!['cancelled', 'declined'].includes(open.state) && <Link to={`/session/${open.booking_id}`} className="inline-flex items-center gap-1.5 text-xs font-semibold px-3.5 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark"><IconVideo size={14} /> Open session room</Link>}
            <Link to="/psychologist/schedule" className="inline-flex items-center gap-1.5 text-xs font-medium px-3.5 py-2 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5">Manage in Schedule</Link>
          </div>
          <p className="text-[11px] text-brand-ink/45 mt-3">The session room has the shared session summary, which the client can read. Your private progress notes are in the Private notes tab.</p>
        </Modal>
      )}
    </div>
  );
}

// ---------------- Private notes ----------------
const EMPTY_NOTE = { title: '', booking_id: '', session_date: '', observations: '', follow_up_plan: '', additional_notes: '' };
function Notes({ residentId, sessions, onChanged }) {
  const [now] = useState(() => Date.now());
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null);
  const load = useCallback(() => send(`/psychologists/me/clients/${residentId}/notes`, 'GET').then((r) => (r.error ? setError(r.error) : (setError(''), setRows(r.data)))), [residentId]);
  useEffect(() => { load(); }, [load]);
  const pastSessions = sessions.filter((s) => new Date(s.schedule).getTime() <= now && !['cancelled', 'declined'].includes(s.state));
  const visible = (rows || []).filter((n) => !q || [n.title, n.observations, n.follow_up_plan, n.additional_notes].join(' ').toLowerCase().includes(q.toLowerCase()));

  const save = (f) => confirmAction({
    title: f.note_id ? 'Save Changes to Note' : 'Save Progress Note',
    message: 'Private progress notes are visible only to you. They are never shown to the client, barangay staff or administrators.',
    question: 'Are you sure you want to save this note?', cancelLabel: 'Keep Editing', confirmLabel: 'Yes, Save Note', tone: 'neutral',
    onConfirm: async () => {
      const body = { title: f.title, observations: f.observations, follow_up_plan: f.follow_up_plan, additional_notes: f.additional_notes, booking_id: f.booking_id ? Number(f.booking_id) : null, ...(f.booking_id ? {} : { session_date: f.session_date || null }) };
      const r = f.note_id ? await send(`/psychologists/me/progress-notes/${f.note_id}`, 'PATCH', body) : await send(`/psychologists/me/clients/${residentId}/notes`, 'POST', body);
      if (r.error) return { error: r.error };
      setEditing(null); showToast('Note saved.'); load(); onChanged();
      return undefined;
    },
  });
  const remove = (n) => confirmAction({
    title: 'Delete Note', message: `“${n.title}” will be permanently deleted.`, question: 'Are you sure you want to delete this note? This cannot be undone.',
    cancelLabel: 'Cancel', confirmLabel: 'Yes, Delete', tone: 'destructive',
    onConfirm: async () => { const r = await send(`/psychologists/me/progress-notes/${n.note_id}`, 'DELETE'); if (r.error) return { error: r.error }; showToast('Note deleted.'); load(); onChanged(); return undefined; },
  });

  return (
    <section className={card}>
      <div className="flex items-start justify-between gap-3 flex-wrap mb-3">
        <div>
          <h2 className="font-display text-base font-semibold flex items-center gap-2"><IconLock size={17} className="text-brand-primary" /> Private progress notes</h2>
          <p className="text-xs text-brand-ink/50">Only you can see these. Not shared with the client, the barangay or admins.</p>
        </div>
        <button type="button" onClick={() => setEditing({ ...EMPTY_NOTE, booking_id: pastSessions[0]?.booking_id || '' })} className="inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark"><IconPlus size={16} /> New note</button>
      </div>
      <label className="relative block mb-3">
        <span className="sr-only">Search notes</span>
        <IconSearch size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-ink/40" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your notes…" className={`${inputCls} pl-9`} />
      </label>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!rows && !error && <p className="text-sm text-brand-ink/50">Loading notes…</p>}
      {rows && visible.length === 0 && <p className="text-sm text-brand-ink/50 py-4">{rows.length ? 'No notes match your search.' : 'No progress notes yet. Add one after a session.'}</p>}
      <ul className="space-y-3">
        {visible.map((n) => (
          <li key={n.note_id} className="rounded-xl border border-brand-ink/[0.08] p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-brand-primary">Session · {fmtDate(n.session_date)}</p>
                <p className="font-semibold mt-0.5">{n.title}</p>
              </div>
              <div className="flex gap-1 shrink-0">
                <button type="button" onClick={() => setEditing({ ...EMPTY_NOTE, ...Object.fromEntries(Object.entries(n).map(([k, v]) => [k, v ?? ''])) })} aria-label="Edit note" className="p-1.5 rounded-full text-brand-ink/45 hover:text-brand-primary hover:bg-brand-primary/10"><IconPencil size={16} /></button>
                <button type="button" onClick={() => remove(n)} aria-label="Delete note" className="p-1.5 rounded-full text-brand-ink/45 hover:text-red-600 hover:bg-red-50"><IconTrash size={16} /></button>
              </div>
            </div>
            {[['Progress observations', n.observations], ['Follow-up plan', n.follow_up_plan], ['Additional notes', n.additional_notes]].filter(([, v]) => v).map(([l, v]) => (
              <div key={l} className="mt-2"><p className="text-xs font-medium text-brand-ink/55">{l}</p><p className="text-sm text-brand-ink/80 whitespace-pre-wrap">{v}</p></div>
            ))}
            <p className="text-[11px] text-brand-ink/40 mt-2">Saved {fmtWhen(n.created_at)}{n.updated_at ? ` · edited ${fmtWhen(n.updated_at)}` : ''}</p>
          </li>
        ))}
      </ul>
      {editing && (
        <Modal title={editing.note_id ? 'Edit progress note' : 'New progress note'} onClose={() => setEditing(null)} wide>
          <form onSubmit={(e) => { e.preventDefault(); save(editing); }} className="space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              <label className="block text-xs font-medium text-brand-ink/60">Session
                <select value={editing.booking_id} onChange={(e) => setEditing({ ...editing, booking_id: e.target.value })} className={`${inputCls} mt-1 bg-white`}>
                  <option value="">Not tied to a session</option>
                  {pastSessions.map((s) => <option key={s.booking_id} value={s.booking_id}>{fmtWhen(s.schedule)}</option>)}
                </select>
              </label>
              {!editing.booking_id && (
                <label className="block text-xs font-medium text-brand-ink/60">Date
                  <input type="date" value={editing.session_date || ''} max={todayPH()} onChange={(e) => setEditing({ ...editing, session_date: e.target.value })} className={`${inputCls} mt-1`} />
                </label>
              )}
            </div>
            <label className="block text-xs font-medium text-brand-ink/60">Title
              <input required maxLength={120} value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} className={`${inputCls} mt-1`} placeholder="e.g. Session 3: coping with exam stress" />
            </label>
            <label className="block text-xs font-medium text-brand-ink/60">Progress observations
              <textarea rows={5} value={editing.observations} onChange={(e) => setEditing({ ...editing, observations: e.target.value })} className={`${inputCls} mt-1`} />
            </label>
            <label className="block text-xs font-medium text-brand-ink/60">Follow-up plan
              <textarea rows={3} value={editing.follow_up_plan} onChange={(e) => setEditing({ ...editing, follow_up_plan: e.target.value })} className={`${inputCls} mt-1`} />
            </label>
            <label className="block text-xs font-medium text-brand-ink/60">Additional professional notes
              <textarea rows={3} value={editing.additional_notes} onChange={(e) => setEditing({ ...editing, additional_notes: e.target.value })} className={`${inputCls} mt-1`} />
            </label>
            <div className="flex gap-2 pt-1">
              <button type="button" onClick={() => setEditing(null)} className="flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5">Cancel</button>
              <button type="submit" className="flex-1 text-sm font-medium py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">Save</button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}

// ---------------- Follow-ups ----------------
function FollowUps({ residentId, onChanged }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [f, setF] = useState({ due_date: '', note: '' });
  const load = useCallback(() => send(`/psychologists/me/clients/${residentId}/follow-ups`, 'GET').then((r) => (r.error ? setError(r.error) : (setError(''), setRows(r.data)))), [residentId]);
  useEffect(() => { load(); }, [load]);
  const today = todayPH();
  const add = (e) => {
    e.preventDefault();
    if (!f.due_date) return;
    confirmAction({
      title: 'Add Follow-up Reminder', message: `You'll get a notification on ${fmtDate(f.due_date)}. The reminder is private to you.`,
      question: 'Add this follow-up?', cancelLabel: 'Cancel', confirmLabel: 'Yes, Add', tone: 'neutral',
      onConfirm: async () => { const r = await send(`/psychologists/me/clients/${residentId}/follow-ups`, 'POST', f); if (r.error) return { error: r.error }; setF({ due_date: '', note: '' }); showToast('Follow-up added.'); load(); onChanged(); return undefined; },
    });
  };
  const patch = async (row, body, msg) => { const r = await send(`/psychologists/me/follow-ups/${row.follow_up_id}`, 'PATCH', body); if (r.error) { showToast(r.error, 'error'); return; } showToast(msg); load(); onChanged(); };
  const remove = (row) => confirmAction({
    title: 'Delete Follow-up', message: 'The reminder will be removed.', question: 'Delete this follow-up?', cancelLabel: 'Cancel', confirmLabel: 'Yes, Delete', tone: 'destructive',
    onConfirm: async () => { const r = await send(`/psychologists/me/follow-ups/${row.follow_up_id}`, 'DELETE'); if (r.error) return { error: r.error }; load(); onChanged(); return undefined; },
  });
  const groups = rows ? [
    ['Overdue', rows.filter((r) => r.status === 'open' && r.due_date < today), 'text-red-700'],
    ['Due today', rows.filter((r) => r.status === 'open' && r.due_date === today), 'text-amber-700'],
    ['Upcoming', rows.filter((r) => r.status === 'open' && r.due_date > today), 'text-brand-ink/70'],
    ['Done', rows.filter((r) => r.status === 'done').reverse(), 'text-brand-ink/45'],
  ] : [];
  return (
    <div className="grid gap-4 lg:grid-cols-[340px_minmax(0,1fr)] items-start">
      <section className={card}>
        <h2 className="font-display text-base font-semibold mb-3">Add a follow-up</h2>
        <form onSubmit={add} className="space-y-3">
          <label className="block text-xs font-medium text-brand-ink/60">Follow-up date
            <input type="date" required min={today} value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} className={`${inputCls} mt-1`} />
          </label>
          <label className="block text-xs font-medium text-brand-ink/60">Private reminder
            <input maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} className={`${inputCls} mt-1`} placeholder="e.g. Check in after exams" />
          </label>
          <button type="submit" className="w-full text-sm font-medium py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">Add follow-up</button>
        </form>
        <p className="text-[11px] text-brand-ink/45 mt-3">You'll be notified when it's due. Clients don't see follow-ups.</p>
      </section>
      <section className={card}>
        <h2 className="font-display text-base font-semibold mb-3 flex items-center gap-2"><IconChecklist size={18} className="text-brand-primary" /> Follow-ups</h2>
        {error && <p className="text-sm text-red-600">{error}</p>}
        {!rows && !error && <p className="text-sm text-brand-ink/50">Loading…</p>}
        {rows && rows.length === 0 && <p className="text-sm text-brand-ink/50">No follow-ups for this client.</p>}
        {groups.filter(([, list]) => list.length).map(([title, list, cls]) => (
          <div key={title} className="mb-4">
            <p className={`text-xs font-semibold uppercase tracking-wide mb-1.5 ${cls}`}>{title} ({list.length})</p>
            <ul className="space-y-2">
              {list.map((r) => (
                <li key={r.follow_up_id} className="flex items-center gap-3 rounded-xl border border-brand-ink/[0.08] px-3 py-2.5">
                  <span className="text-sm font-medium w-28 shrink-0">{fmtDate(r.due_date)}</span>
                  <span className={`text-sm flex-1 min-w-0 ${r.status === 'done' ? 'line-through text-brand-ink/45' : 'text-brand-ink/75'}`}>{r.note || 'Follow up with client'}</span>
                  {r.status === 'open'
                    ? <button type="button" onClick={() => patch(r, { status: 'done' }, 'Marked done.')} className="text-xs font-medium px-3 py-1.5 rounded-full bg-emerald-50 text-emerald-800 hover:bg-emerald-100 inline-flex items-center gap-1"><IconCircleCheck size={14} /> Done</button>
                    : <button type="button" onClick={() => patch(r, { status: 'open' }, 'Reopened.')} className="text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5 inline-flex items-center gap-1"><IconArrowBackUp size={14} /> Reopen</button>}
                  <button type="button" onClick={() => remove(r)} aria-label="Delete follow-up" className="p-1.5 rounded-full text-brand-ink/40 hover:text-red-600 hover:bg-red-50"><IconTrash size={15} /></button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </div>
  );
}

// ---------------- Page ----------------
function PsychologistClientDetail() {
  const { residentId } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'overview';
  const [p, setP] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => send(`/psychologists/me/clients/${residentId}/profile`, 'GET').then((r) => (r.error ? setError(r.error) : (setError(''), setP(r.data)))), [residentId]);
  useEffect(() => { load(); }, [load]);
  const c = p?.client;
  const migrationMissing = useMemo(() => p && (!p.notes_available || !p.follow_ups_available), [p]);

  return (
    <PsychologistLayout>
      <Link to="/psychologist/clients" className="interactive-nav inline-flex items-center gap-1.5 text-sm text-brand-ink/60 hover:text-brand-primary mb-4"><IconArrowLeft size={15} /> Back to My Clients</Link>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!p && !error && <div className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className="h-28 rounded-2xl bg-brand-surface shadow-sm animate-pulse" />)}</div>}
      {p && (
        <>
          <div className="flex items-start justify-between gap-4 flex-wrap mb-5">
            <div className="flex items-center gap-4">
              <span className={`w-14 h-14 rounded-full font-semibold text-lg flex items-center justify-center shrink-0 ${avatarFor(c.name)}`}>{initials(c.name)}</span>
              <div>
                <h1 className="font-display text-xl font-semibold">{c.name}</h1>
                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                  <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${c.status === 'active' ? 'bg-emerald-100 text-emerald-800' : 'bg-brand-ink/5 text-brand-ink/55'}`}>{c.status === 'active' ? 'Active' : 'Inactive'}</span>
                  {c.needs_follow_up && <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800"><IconFlag size={11} /> {c.follow_up_reasons.join(' · ')}</span>}
                  <span className="text-xs text-brand-ink/50 inline-flex items-center gap-1"><IconUser size={13} /> {c.completed_sessions} completed · next {c.next_session ? fmtWhen(c.next_session.schedule) : 'not scheduled'}</span>
                </div>
              </div>
            </div>
            <PsychologistTopBar />
          </div>

          {migrationMissing && <p className="text-sm text-amber-800 bg-amber-50 rounded-xl px-4 py-2.5 mb-4">Private notes and follow-ups turn on after running <b>db/client_management.sql</b>.</p>}

          <div className="flex gap-1 border-b border-brand-ink/10 mb-5 overflow-x-auto overflow-y-hidden" role="tablist">
            {TABS.map(([k, l]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setParams(k === 'overview' ? {} : { tab: k }, { replace: true })}
                className={`shrink-0 text-sm font-medium px-4 py-2 -mb-px border-b-2 transition-colors ${tab === k ? 'border-brand-primary text-brand-primary' : 'border-transparent text-brand-ink/55 hover:text-brand-ink'}`}>
                {k === 'wellness' && <IconHeartbeat size={15} className="inline mr-1 -mt-0.5" />}{k === 'notes' && <IconLock size={14} className="inline mr-1 -mt-0.5" />}{l}
                {k === 'notes' && p.notes_count > 0 && <span className="ml-1.5 text-[11px] text-brand-ink/45">{p.notes_count}</span>}
                {k === 'follow-ups' && c.open_follow_ups > 0 && <span className="ml-1.5 text-[11px] font-semibold rounded-full bg-amber-100 text-amber-800 px-1.5">{c.open_follow_ups}</span>}
              </button>
            ))}
          </div>

          {tab === 'overview' && <Overview p={p} />}
          {tab === 'wellness' && <Wellness p={p} />}
          {tab === 'sessions' && <Sessions p={p} />}
          {tab === 'notes' && <Notes residentId={residentId} sessions={p.sessions} onChanged={load} />}
          {tab === 'follow-ups' && <FollowUps residentId={residentId} onChanged={load} />}
        </>
      )}
    </PsychologistLayout>
  );
}

export default PsychologistClientDetail;
