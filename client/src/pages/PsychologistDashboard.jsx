import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import {
  IconCalendarEvent, IconFileText, IconCircleCheck, IconWallet, IconChevronRight, IconLeaf, IconMessages,
  IconNotes, IconClockHour4, IconWriting, IconVideo, IconUser, IconChecklist, IconFlag,
} from '@tabler/icons-react';
import PsychologistLayout from '../components/PsychologistLayout';
import PsychologistTopBar from '../components/PsychologistTopBar';
import EngagementChart from '../components/EngagementChart';
import { API_URL, authHeader, getStoredUser } from '../config';
import { playHover, playClick } from '../utils/sound';

const MOOD_COLORS = { improving: '#2F5D50', stable: '#E8A33D', needs_attention: '#D9534F' };
const MOOD_LABELS = { improving: 'Improving', stable: 'Stable', needs_attention: 'Declining' };

// At-a-glance lists keep clients anonymous (same masking as the Reports page);
// each row links to the client's own page, where the psychologist sees who it is.
function anonymizeResidentId(residentId) {
  return `Anonymous #${1000 + Number(residentId)}`;
}

// Same weekly / monthly / yearly chart as the barangay dashboard, fed by the
// psychologist's own sessions.
const SESSION_CHART = {
  endpoint: '/psychologists/me/session-activity',
  title: 'Your session activity',
  subtitle: {
    weekly: 'Sessions per week (not cancelled or declined), up to today.',
    monthly: 'Sessions per month (not cancelled or declined), up to today.',
    yearly: 'Sessions per month in the selected year, up to today.',
  },
  summaryLabels: {
    weekly: { current: 'Sessions this week', previous: 'Sessions last week', change: 'Change vs last week' },
    monthly: { current: 'Sessions this month', previous: 'Sessions last month', change: 'Change vs last month' },
    yearly: { current: (y) => `Sessions in ${y}`, previous: (y) => `Same period in ${y - 1}`, change: (y) => `Change vs ${y - 1}` },
  },
  valueKey: 'sessions',
  seriesName: 'Sessions',
  tooltip: (p) => `${p.sessions} session${p.sessions === 1 ? '' : 's'} · ${p.completed} marked completed`,
  changeHint: 'Sessions held, by session date',
  noCompareHint: 'No sessions in the earlier period to compare',
  emptyText: 'No sessions in this period yet.',
  footnote: (view) => `Counts sessions by their scheduled date in Philippine time. The lighter bar is the current ${view === 'weekly' ? 'week' : 'month'}, still in progress.`,
  errorText: 'Could not load session activity.',
};

const STATE = {
  upcoming: ['Upcoming', 'bg-sky-100 text-sky-800'],
  in_progress: ['Starting now', 'bg-emerald-100 text-emerald-800'],
  needs_completion: ['Ended · mark complete', 'bg-amber-100 text-amber-800'],
  completed: ['Completed', 'bg-green-100 text-green-700'],
  pending: ['Request pending', 'bg-slate-100 text-slate-700'],
  awaiting_payment: ['Awaiting payment', 'bg-orange-100 text-orange-800'],
};

function PsychologistDashboard() {
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');
  const [followUps, setFollowUps] = useState([]);
  const user = getStoredUser();

  useEffect(() => {
    fetch(`${API_URL}/psychologists/me/follow-ups`, { headers: authHeader() })
      .then((res) => (res.ok ? res.json() : []))
      .then((rows) => setFollowUps(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    fetch(`${API_URL}/psychologists/me/dashboard-summary`, { headers: authHeader() })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => (ok ? setSummary(data) : setError(data?.error || 'Could not load dashboard.')))
      .catch(() => setError('Could not load dashboard.'));
  }, []);

  const moodData = summary?.mood_distribution
    ? ['improving', 'stable', 'needs_attention'].map((key) => ({
        key,
        label: MOOD_LABELS[key],
        percent: summary.mood_distribution[key],
        count: summary.mood_distribution[`${key}_count`],
      }))
    : [];
  const dominantMood = moodData.length > 0 ? moodData.reduce((best, d) => (d.percent > best.percent ? d : best), moodData[0]) : null;
  const chartMoodData = moodData.filter((d) => d.percent > 0);
  const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
  const nextLabel = summary?.next_session
    ? new Date(summary.next_session.schedule).toLocaleString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : null;

  return (
    <PsychologistLayout>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold">Welcome, {user.name} 🌿</h1>
          <p className="text-brand-ink/60 text-sm">Here's what's happening with your practice today.</p>
        </div>
        <PsychologistTopBar showClock />
      </div>

      {error && <p className="text-sm text-red-600 mb-4 mt-4">{error}</p>}
      {!summary && !error && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-6" aria-busy="true">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-32 rounded-2xl bg-brand-surface shadow-sm animate-pulse" />)}
        </div>
      )}

      {summary && (
        <>
          <p className="text-xs font-semibold uppercase tracking-wider text-brand-ink/40 mt-6 mb-2">Your practice</p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
            <StatCard
              icon={<IconCalendarEvent size={18} />} iconBg="bg-sky-100 text-sky-700"
              value={summary.today_sessions} label="Today's sessions"
              caption={summary.today_sessions ? `${summary.upcoming_7d} more in the next 7 days` : nextLabel ? `Next: ${nextLabel}` : 'No upcoming sessions'}
              to="/psychologist/schedule"
            />
            <StatCard
              icon={<IconFileText size={18} />} iconBg="bg-violet-100 text-violet-700"
              value={summary.pending_requests} label="Pending requests"
              caption={summary.pending_requests > 0 ? 'Needs your response' : 'All caught up'}
              to="/psychologist/requests" alert={summary.pending_requests > 0}
            />
            <StatCard
              icon={<IconCircleCheck size={18} />} iconBg="bg-green-100 text-green-700"
              value={summary.completed_sessions} label="Completed sessions"
              caption={summary.awaiting_completion > 0 ? `${summary.awaiting_completion} ended, not yet marked complete` : 'All-time, marked completed'}
              to="/psychologist/schedule" alert={summary.awaiting_completion > 0}
            />
            <StatCard
              icon={<IconWallet size={18} />} iconBg="bg-amber-100 text-amber-700"
              value={`₱${summary.monthly_earnings_paid.toLocaleString()}`} label="Paid this month"
              caption={summary.monthly_earnings_pending > 0 ? `+₱${summary.monthly_earnings_pending.toLocaleString()} pending` : 'No pending payments'}
              to="/psychologist/reports"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
            <div className="lg:col-span-2 min-w-0">
              <EngagementChart config={SESSION_CHART} />
            </div>

            <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
              <h2 className="font-display text-base font-semibold mb-3">Quick actions</h2>
              <div className="space-y-2">
                <QuickAction to="/psychologist/requests" icon={<IconChecklist size={17} />} tint="bg-violet-100 text-violet-700" title="Review requests" hint="Appointment requests and barangay referrals" badge={summary.pending_requests} />
                <QuickAction to="/psychologist/inquiries" icon={<IconMessages size={17} />} tint="bg-sky-100 text-sky-700" title="Resident inquiries" hint="Reply to residents' questions" />
                <QuickAction to="/psychologist/schedule" icon={<IconClockHour4 size={17} />} tint="bg-emerald-100 text-emerald-700" title="Schedule & availability" hint={summary.awaiting_completion ? `${summary.awaiting_completion} session${summary.awaiting_completion === 1 ? '' : 's'} to mark complete` : 'Set your open hours'} badge={summary.awaiting_completion} />
                <QuickAction
                  to="/psychologist/clients?filter=follow_up" icon={<IconFlag size={17} />} tint="bg-orange-100 text-orange-700" title="Client follow-ups"
                  hint={(() => {
                    const due = followUps.filter((f) => f.when !== 'upcoming').length;
                    const overdue = followUps.filter((f) => f.when === 'overdue').length;
                    if (due) return `${due} due${overdue ? ` (${overdue} overdue)` : ''}`;
                    return followUps.length ? `${followUps.length} upcoming` : 'No follow-ups due';
                  })()}
                  badge={followUps.filter((f) => f.when !== 'upcoming').length}
                />
                <QuickAction to="/psychologist/clients" icon={<IconNotes size={17} />} tint="bg-amber-100 text-amber-700" title="Progress notes" hint="Private notes in each client's profile" />
                <QuickAction to="/psychologist/resources" icon={<IconWriting size={17} />} tint="bg-rose-100 text-rose-700" title="Write a wellness article" hint="Shared with residents after review" />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-6">
            <div id="todays-sessions" className="lg:col-span-2 bg-brand-surface rounded-2xl shadow-sm p-6 min-w-0">
              <div className="flex items-center justify-between mb-4 gap-3 flex-wrap">
                <h2 className="font-display text-base font-semibold flex items-center gap-2">
                  <IconLeaf size={16} className="text-brand-primary" /> Today's sessions
                </h2>
                <Link
                  to="/psychologist/schedule" onMouseEnter={playHover} onClick={playClick}
                  className="interactive flex items-center gap-1 text-xs font-medium px-3.5 py-2 rounded-full text-white hover:opacity-90"
                  style={{ backgroundColor: '#2b4d3f' }}
                >
                  <IconCalendarEvent size={14} /> View calendar <IconChevronRight size={13} />
                </Link>
              </div>
              {summary.todays_sessions_detail.length === 0 ? (
                <p className="text-sm text-brand-ink/50">No sessions scheduled for today.{nextLabel ? ` Your next session is ${nextLabel}.` : ''}</p>
              ) : (
                <ul className="divide-y divide-brand-ink/[0.07]">
                  {summary.todays_sessions_detail.map((s) => {
                    const [label, cls] = STATE[s.state] || STATE.upcoming;
                    const canJoin = (s.state === 'upcoming' || s.state === 'in_progress') && s.consultation_mode !== 'face_to_face';
                    return (
                      <li key={s.booking_id} className="py-3 flex items-center gap-3 flex-wrap">
                        <span className="w-16 text-sm font-semibold tabular-nums">{fmtTime(s.schedule)}</span>
                        <Link to={`/psychologist/clients/${s.resident_id}`} className="flex items-center gap-2 min-w-0 flex-1 group">
                          <span className="w-8 h-8 rounded-full bg-brand-primary/10 text-brand-primary flex items-center justify-center shrink-0"><IconUser size={15} /></span>
                          <span className="min-w-0">
                            <span className="block text-sm font-medium group-hover:text-brand-primary truncate">{anonymizeResidentId(s.resident_id)}</span>
                            <span className="block text-[11px] text-brand-ink/50">{s.consultation_mode === 'face_to_face' ? 'Face-to-face' : 'Online'}</span>
                          </span>
                        </Link>
                        <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${cls}`}>{label}</span>
                        {canJoin && (
                          <Link to={`/session/${s.booking_id}`} className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark transition-colors">
                            <IconVideo size={14} /> Join
                          </Link>
                        )}
                        {s.state === 'needs_completion' && (
                          <Link to="/psychologist/schedule" className="text-xs font-medium px-3 py-1.5 rounded-full border border-amber-300 text-amber-800 hover:bg-amber-50 transition-colors">Mark complete</Link>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
              <h2 className="font-display text-base font-semibold">Client mood trends</h2>
              <p className="text-xs text-brand-ink/50 mt-0.5 mb-4">Latest vs previous check-in, for clients who share their wellness data.</p>
              {chartMoodData.length === 0 ? (
                <p className="text-sm text-brand-ink/50">Not enough mood check-ins from your clients yet (each needs at least two).</p>
              ) : (
                <div className="flex items-center gap-5">
                  <div className="relative shrink-0">
                    <ResponsiveContainer width={124} height={124}>
                      <PieChart>
                        <Pie data={chartMoodData} dataKey="percent" innerRadius={38} outerRadius={58} paddingAngle={2} stroke="#fff" strokeWidth={2}>
                          {chartMoodData.map((d) => <Cell key={d.key} fill={MOOD_COLORS[d.key]} />)}
                        </Pie>
                      </PieChart>
                    </ResponsiveContainer>
                    {dominantMood && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                        <p className="text-base font-semibold leading-none">{dominantMood.percent}%</p>
                        <p className="text-[10px] text-brand-ink/50 mt-0.5">{dominantMood.label}</p>
                      </div>
                    )}
                  </div>
                  <div className="space-y-2">
                    {moodData.map((d) => (
                      <div key={d.key} className="flex items-center gap-2 text-sm">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: MOOD_COLORS[d.key] }} />
                        <span className="text-brand-ink/70">{d.label}</span>
                        <span className="text-brand-ink/40 text-xs">{d.count} · {d.percent}%</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <p className="text-[11px] text-brand-ink/45 mt-4">
                {summary.mood_sharing_clients} of {summary.active_clients} client{summary.active_clients === 1 ? '' : 's'} share wellness data. <Link to="/psychologist/clients" className="text-brand-primary hover:underline">My clients</Link>
              </p>
            </div>
          </div>
        </>
      )}
    </PsychologistLayout>
  );
}

function QuickAction({ to, icon, tint, title, hint, badge }) {
  return (
    <Link to={to} onMouseEnter={playHover} onClick={playClick} className="interactive-card flex items-center gap-3 p-3 rounded-xl border border-brand-ink/10 hover:border-brand-primary/30 hover:bg-brand-primary/[0.03] transition-colors">
      <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${tint}`}>{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-[11px] text-brand-ink/50 truncate">{hint}</p>
      </div>
      {badge > 0 && <span className="text-[11px] font-semibold min-w-5 h-5 px-1.5 rounded-full bg-amber-100 text-amber-800 flex items-center justify-center">{badge}</span>}
    </Link>
  );
}

function StatCard({ icon, iconBg, value, label, caption, to, alert }) {
  return (
    <Link to={to} onMouseEnter={playHover} onClick={playClick} className="interactive-card bg-brand-surface rounded-2xl shadow-sm p-5 block">
      <div className="flex items-start justify-between">
        <span className={`w-9 h-9 rounded-full flex items-center justify-center ${iconBg}`}>{icon}</span>
        <IconChevronRight size={15} className="text-brand-ink/30 mt-1" />
      </div>
      <p className="text-xs text-brand-ink/50 mt-3">{label}</p>
      <p className="text-2xl font-semibold mt-0.5">{value}</p>
      {caption && <p className={`text-[11px] mt-0.5 ${alert ? 'text-amber-700 font-medium' : 'text-brand-ink/40'}`}>{caption}</p>}
    </Link>
  );
}

export default PsychologistDashboard;
