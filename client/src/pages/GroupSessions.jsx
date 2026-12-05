import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IconCalendarEvent, IconVideo, IconMapPin, IconUsers, IconCircleCheck, IconUsersGroup } from '@tabler/icons-react';
import Layout from '../components/Layout';
import { getJson } from '../utils/resourceApi';
import { confirmAction } from '../utils/confirm';
import { showToast } from '../utils/toast';

// Residents register for a group session (within its participant limit), can
// leave before it starts, and enter the room once it opens (15 min before).
const send = (path, method) => getJson(path, { method });
const fmtWhen = (d) => new Date(d).toLocaleString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function GroupSessions() {
  const [sessions, setSessions] = useState(null);
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const load = useCallback(() => send('/group-sessions', 'GET').then((r) => (r.error ? setError(r.error) : (setError(''), setSessions(r.data)))), []);
  useEffect(() => { load(); }, [load]);

  const register = (s) => confirmAction({
    title: 'Register for Group Session',
    message: s.session_type === 'face_to_face' ? `This session is held in person at ${s.location}.` : 'You can enter the online room 15 minutes before it starts.',
    details: [{ label: 'Topic', value: s.topic }, { label: 'Psychologist', value: s.Psychologist?.User?.name || '—' }, { label: 'When', value: fmtWhen(s.schedule) }],
    question: 'Register for this group session?', cancelLabel: 'Go Back', confirmLabel: 'Yes, Register', tone: 'neutral',
    onConfirm: async () => { const r = await send(`/group-sessions/${s.group_session_id}/join`, 'POST'); if (r.error) return { error: r.error }; showToast("You're registered."); load(); return undefined; },
  });
  const leave = (s) => confirmAction({
    title: 'Leave Group Session', message: 'Your spot will be given back so someone else can join.', details: [{ label: 'Topic', value: s.topic }],
    question: 'Are you sure you want to leave this session?', cancelLabel: 'Stay Registered', confirmLabel: 'Yes, Leave', tone: 'warning',
    onConfirm: async () => { const r = await send(`/group-sessions/${s.group_session_id}/join`, 'DELETE'); if (r.error) return { error: r.error }; showToast('You left the session.'); load(); return undefined; },
  });

  return (
    <Layout>
      <div className="max-w-3xl mx-auto">
        <h1 className="font-display text-2xl font-semibold mb-1 flex items-center gap-2"><IconUsersGroup size={24} className="text-brand-primary" /> Group Sessions</h1>
        <p className="text-brand-ink/60 text-sm mb-6">Join a small group discussion guided by a licensed psychologist.</p>
        {error && <p className="text-sm text-red-600 mb-4">{error}</p>}
        {!sessions && !error && <p className="text-sm text-brand-ink/50">Loading…</p>}
        {sessions && sessions.length === 0 && (
          <div className="rounded-2xl border border-dashed border-brand-ink/15 px-6 py-10 text-center text-sm text-brand-ink/55">No group sessions are open right now. Check back soon.</div>
        )}
        <div className="space-y-3">
          {(sessions || []).map((s) => {
            const full = s.participant_count >= s.max_participants;
            const online = s.session_type !== 'face_to_face';
            return (
              <article key={s.group_session_id} className="bg-brand-surface rounded-2xl shadow-sm p-5">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-semibold">{s.topic}</p>
                      {s.phase === 'live' && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">Live now</span>}
                      {s.registered && <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-brand-primary/10 text-brand-primary"><IconCircleCheck size={12} /> Registered</span>}
                    </div>
                    <p className="text-sm text-brand-ink/55">with {s.Psychologist?.User?.name || 'a psychologist'}</p>
                  </div>
                  <div className="flex gap-2">
                    {s.registered && (
                      <button type="button" onClick={() => navigate(`/group-session/${s.group_session_id}`)} className="text-sm font-semibold px-5 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">{s.phase === 'live' && online ? 'Open session' : 'View details'}</button>
                    )}
                    {s.registered && s.room === 'not_yet' && (
                      <button type="button" onClick={() => leave(s)} className="text-sm font-medium px-4 py-2 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5">Leave</button>
                    )}
                    {!s.registered && (
                      <button type="button" onClick={() => register(s)} disabled={full} className="text-sm font-semibold px-5 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark disabled:opacity-50 disabled:hover:bg-brand-primary">{full ? 'Full' : 'Register'}</button>
                    )}
                  </div>
                </div>
                {s.description && <p className="text-sm text-brand-ink/70 mt-2">{s.description}</p>}
                <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3 text-xs text-brand-ink/60">
                  <span className="inline-flex items-center gap-1"><IconCalendarEvent size={14} /> {fmtWhen(s.schedule)}</span>
                  <span className="inline-flex items-center gap-1">{online ? <><IconVideo size={14} /> Online</> : <><IconMapPin size={14} /> {s.location || 'Face-to-face'}</>}</span>
                  <span className="inline-flex items-center gap-1"><IconUsers size={14} /> {s.participant_count}/{s.max_participants} registered</span>
                </div>
                {s.registered && online && s.room === 'not_yet' && <p className="text-[11px] text-brand-ink/45 mt-2">The room opens 15 minutes before the start.</p>}
              </article>
            );
          })}
        </div>
      </div>
    </Layout>
  );
}

export default GroupSessions;
