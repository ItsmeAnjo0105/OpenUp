import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  IconArrowLeft, IconCalendarEvent, IconClock, IconUsers, IconUserCheck, IconMapPin, IconHeadphones,
  IconPlayerPlay, IconPhoneCall, IconPhoneOff, IconLoader2, IconCircleCheck, IconRefresh,
} from '@tabler/icons-react';
import Layout from '../components/Layout';
import PsychologistLayout from '../components/PsychologistLayout';
import { API_URL, authHeader, getStoredUser } from '../config';
import { useCall, useCallEvents } from '../calls/callContext';

// Group session details for the host (psychologist) and registered residents.
// The host sees the participant list with live statuses and starts / ends the
// group audio call; residents see the session and their own status, and can
// join or decline. The call itself runs in the app-wide call panel, so it keeps
// going on other pages.
const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
const dur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.max(0, Math.round(s / 60))} min`);

const STATUS = {
  invited: ['Invited', 'bg-sky-50 text-sky-800 ring-sky-200'],
  accepted: ['Accepted', 'bg-emerald-50 text-emerald-800 ring-emerald-200'],
  declined: ['Declined', 'bg-red-50 text-red-700 ring-red-200'],
  joined: ['Joined', 'bg-emerald-600 text-white ring-emerald-600'],
  missed: ['Missed', 'bg-amber-50 text-amber-800 ring-amber-200'],
};
function StatusPill({ status }) {
  const [label, cls] = STATUS[status] || STATUS.invited;
  return <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ring-1 ${cls}`}>{label}</span>;
}

function GroupSession() {
  const { groupSessionId } = useParams();
  const user = getStoredUser();
  const { call, joinGroupCall, setExpanded } = useCall();
  const [g, setG] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [actionError, setActionError] = useState('');

  const load = useCallback(() => {
    fetch(`${API_URL}/group-sessions/${groupSessionId}`, { headers: authHeader() })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => { if (ok) { setG(d); setError(''); } else setError(d.error || 'Could not load this session.'); })
      .catch(() => setError('Could not reach the server.'));
  }, [groupSessionId]);
  useEffect(() => { load(); const id = setInterval(load, 30000); return () => clearInterval(id); }, [load]);
  useCallEvents((e) => {
    if (['group-updated', 'group-participant', 'call-ended', 'call-finished'].includes(e.type)) load();
  });

  if (!user) return null;
  const isHost = user.role === 'psychologist';
  const LayoutForRole = isHost ? PsychologistLayout : Layout;
  const inThisCall = call && call.kind === 'group' && Number(call.refId) === Number(groupSessionId) && call.phase !== 'ended';

  const act = async (kind) => {
    setBusy(kind); setActionError('');
    try {
      if (kind === 'join' || kind === 'start') await joinGroupCall(groupSessionId);
      if (kind === 'decline') {
        const r = await fetch(`${API_URL}/group-sessions/${groupSessionId}/respond`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ accept: false }) });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Could not decline.');
      }
      load();
    } catch (e) { setActionError(e.message || 'Something went wrong.'); } finally { setBusy(''); }
  };

  const back = isHost ? '/psychologist/group-sessions' : '/group-counseling';
  const card = 'bg-brand-surface rounded-2xl shadow-sm p-5';

  return (
    <LayoutForRole>
      <div className="max-w-5xl mx-auto">
        <Link to={back} className="inline-flex items-center gap-1.5 text-sm text-brand-ink/60 mb-3"><IconArrowLeft size={15} /> Back to Group Sessions</Link>
        {error && <p className="text-sm text-red-600 bg-red-50 rounded-xl px-4 py-3">{error}</p>}
        {!g && !error && <p className="text-sm text-brand-ink/50 flex items-center gap-2"><IconLoader2 size={16} className="animate-spin" /> Loading session…</p>}
        {g && (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-brand-primary">Group Session</p>
                <h1 className="font-display text-2xl sm:text-3xl font-semibold">{g.topic}</h1>
                <p className="text-sm text-brand-ink/60 mt-1">Hosted by {g.host?.name}</p>
              </div>
              <span className={`text-xs font-semibold px-3 py-1 rounded-full ${g.live ? 'bg-emerald-100 text-emerald-800' : g.status === 'completed' || g.ended_at ? 'bg-brand-ink/10 text-brand-ink/60' : g.status === 'cancelled' ? 'bg-red-50 text-red-700' : 'bg-sky-50 text-sky-800'}`}>
                {g.live ? '● Live now' : g.status === 'cancelled' ? 'Cancelled' : g.status === 'completed' || g.ended_at ? 'Ended' : 'Scheduled'}
              </span>
            </div>

            <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px] items-start">
              <div className="space-y-5">
                <section className={card}>
                  <h2 className="font-semibold mb-3">About this session</h2>
                  {g.description ? <p className="text-sm text-brand-ink/75 whitespace-pre-wrap">{g.description}</p> : <p className="text-sm text-brand-ink/45">No description added.</p>}
                  <dl className="grid sm:grid-cols-2 gap-3 mt-4 text-sm">
                    <div className="flex items-start gap-2"><IconCalendarEvent size={17} className="text-brand-primary mt-0.5" /><div><dt className="text-brand-ink/50 text-xs">Date</dt><dd>{fmtDate(g.schedule)}</dd></div></div>
                    <div className="flex items-start gap-2"><IconClock size={17} className="text-brand-primary mt-0.5" /><div><dt className="text-brand-ink/50 text-xs">Time</dt><dd>{fmtTime(g.schedule)} – {fmtTime(g.ends_at)}</dd></div></div>
                    <div className="flex items-start gap-2">{g.session_type === 'face_to_face' ? <IconMapPin size={17} className="text-brand-primary mt-0.5" /> : <IconHeadphones size={17} className="text-brand-primary mt-0.5" />}<div><dt className="text-brand-ink/50 text-xs">Format</dt><dd>{g.session_type === 'face_to_face' ? `Face-to-face · ${g.location || ''}` : 'Online group audio call'}</dd></div></div>
                    <div className="flex items-start gap-2"><IconUsers size={17} className="text-brand-primary mt-0.5" /><div><dt className="text-brand-ink/50 text-xs">Participants</dt><dd>{g.participant_count} registered of {g.max_participants} max{g.live ? ` · ${g.joined_count} in the call now` : ''}</dd></div></div>
                  </dl>
                </section>

                {g.is_host && (
                  <section className={card}>
                    <div className="flex items-center justify-between mb-3">
                      <h2 className="font-semibold flex items-center gap-2"><IconUserCheck size={18} className="text-brand-primary" /> Participants</h2>
                      <button type="button" onClick={load} className="text-xs text-brand-ink/50 hover:text-brand-ink inline-flex items-center gap-1"><IconRefresh size={13} /> Refresh</button>
                    </div>
                    {(g.participants || []).length === 0 ? <p className="text-sm text-brand-ink/50">No one has registered yet.</p> : (
                      <ul className="divide-y divide-brand-ink/5">
                        {g.participants.map((p) => (
                          <li key={p.resident_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
                            <span className="font-medium text-sm flex-1 min-w-[10rem]">{p.name}{p.in_call_now && <span className="ml-2 text-[11px] text-emerald-700">● in call</span>}</span>
                            <span className="text-xs text-brand-ink/50">
                              {p.joined_at ? `Joined ${fmtTime(p.joined_at)}` : ''}{p.left_at ? ` · left ${fmtTime(p.left_at)}` : ''}{p.call_seconds ? ` · ${dur(p.call_seconds)}` : ''}
                            </span>
                            <StatusPill status={p.status} />
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="text-[11px] text-brand-ink/45 mt-3">Only you can see who registered. Attendance (joined / missed, join and leave times) is saved automatically.</p>
                  </section>
                )}
              </div>

              <aside className={`${card} lg:sticky lg:top-4`}>
                <h2 className="font-semibold mb-2">{g.is_host ? 'Group audio call' : 'Your participation'}</h2>
                {!g.is_host && g.my_status && <p className="text-sm mb-3 flex items-center gap-2">Status: <StatusPill status={g.my_status} /></p>}
                {actionError && <p role="alert" className="text-sm text-red-600 bg-red-50 rounded-xl px-3 py-2 mb-3">{actionError}</p>}

                {g.session_type === 'face_to_face' ? (
                  <p className="text-sm text-brand-ink/60">This session is held in person{g.location ? ` at ${g.location}` : ''}.</p>
                ) : inThisCall ? (
                  <>
                    <p className="text-sm text-emerald-700 flex items-center gap-1.5"><IconCircleCheck size={16} /> You are in this call.</p>
                    <button type="button" onClick={() => setExpanded(true)} className="mt-3 w-full inline-flex items-center justify-center gap-2 rounded-full bg-brand-primary px-5 py-2.5 text-sm font-semibold text-white">Open call panel</button>
                  </>
                ) : g.status !== 'scheduled' || g.ended_at ? (
                  <p className="text-sm text-brand-ink/60">This session has {g.status === 'cancelled' ? 'been cancelled' : 'ended'}.</p>
                ) : g.is_host ? (
                  g.room_open ? (
                    <>
                      <p className="text-sm text-brand-ink/65">{g.live ? 'The session is live. Rejoin to continue hosting.' : 'Starting rings every registered resident with a Join / Decline pop-up.'}</p>
                      <button type="button" onClick={() => act('start')} disabled={busy === 'start'} className="mt-3 w-full inline-flex items-center justify-center gap-2 rounded-full bg-brand-primary px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60">
                        {busy === 'start' ? <IconLoader2 size={16} className="animate-spin" /> : <IconPlayerPlay size={16} />} {g.live ? 'Rejoin session' : 'Start Group Session'}
                      </button>
                    </>
                  ) : <p className="text-sm text-brand-ink/60">You can start the session from 15 minutes before {fmtTime(g.schedule)}.</p>
                ) : g.live ? (
                  <>
                    <p className="text-sm text-brand-ink/65">{g.host?.name} has started the session. You can join any time while it is live.</p>
                    <div className="grid grid-cols-2 gap-2 mt-3">
                      <button type="button" onClick={() => act('decline')} disabled={Boolean(busy) || g.my_status === 'declined'} className="inline-flex items-center justify-center gap-1.5 rounded-full border border-red-200 text-red-600 px-3 py-2.5 text-sm font-medium disabled:opacity-50"><IconPhoneOff size={15} /> Decline</button>
                      <button type="button" onClick={() => act('join')} disabled={Boolean(busy)} className="inline-flex items-center justify-center gap-1.5 rounded-full bg-brand-primary text-white px-3 py-2.5 text-sm font-semibold disabled:opacity-60">
                        {busy === 'join' ? <IconLoader2 size={15} className="animate-spin" /> : <IconPhoneCall size={15} />} Join Session
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-brand-ink/60">When {g.host?.name} starts the session you will get a call pop-up to join. You'll also get a reminder an hour before.</p>
                )}
              </aside>
            </div>
          </>
        )}
      </div>
    </LayoutForRole>
  );
}

export default GroupSession;
