import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  IconPhone, IconLoader2, IconClock,
  IconCircleCheck, IconAlertTriangle, IconExternalLink, IconNotes, IconCalendarEvent,
  IconUrgent, IconHeadphones,
} from '@tabler/icons-react';
import { API_URL, authHeader } from './config';
import { loadJitsi, preconnectJitsi } from './utils/jitsi';
import { useCall } from './calls/callContext';
import EscalationModal from './calls/EscalationModal';
import { confirmAction } from './utils/confirm';
import ConfirmDialog from './components/ConfirmDialog';

// A 1:1 counseling session: the audio call (8x8 JaaS) plus, for the
// psychologist, the session tools (notes, reschedule/cancel, escalation).
//
//   bookingId
//   role       'resident' | 'psychologist'
//   variant    'full' (Session page) | 'embedded' (call card only, inside Messages / Resident Inquiries)
//   autoJoin   join as soon as the room is open (used when the user already pressed "Audio call")
//   onLeave()  called after the user leaves the call
//
// The server decides who may join and when: only this booking's two people,
// only once confirmed and not completed, from 15 min before the start until
// 3 h after it.

const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
const fmtWhen = (iso) => new Date(iso).toLocaleString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
function untilText(ms) {
  if (ms <= 0) return 'now';
  const m = Math.ceil(ms / 60000);
  if (m < 60) return `in ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `in ${h} h ${m % 60} min`;
  return `in ${Math.round(h / 24)} days`;
}

function StatePanel({ icon: Icon, tone = 'neutral', title, children }) {
  const tones = {
    neutral: 'bg-brand-bg text-brand-ink/60',
    good: 'bg-emerald-50 text-emerald-700',
    warn: 'bg-amber-50 text-amber-700',
    bad: 'bg-red-50 text-red-600',
  };
  return (
    <div className="flex flex-col items-center text-center px-6 py-10">
      <span className={`flex h-12 w-12 items-center justify-center rounded-2xl ${tones[tone]}`}><Icon size={22} /></span>
      <p className="mt-3 font-medium">{title}</p>
      <div className="mt-1 text-sm text-brand-ink/60 max-w-sm">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The call card
// ---------------------------------------------------------------------------
// The call itself lives in the app-wide call controller (calls/CallProvider):
// this card shows whether the room is open and starts / reopens the call.
// Leaving this page does not end the call.
function CallCard({ bookingId, autoJoin, onLeave, embedded }) {
  const { call, startBookingCall, setExpanded, subscribe } = useCall();
  const [info, setInfo] = useState(null); // GET /bookings/:id/call
  const [loadError, setLoadError] = useState('');
  const [callError, setCallError] = useState('');
  const [starting, setStarting] = useState(false);
  const [now, setNow] = useState(0);
  const autoJoined = useRef(false);
  const onLeaveRef = useRef(onLeave);
  useEffect(() => { onLeaveRef.current = onLeave; }, [onLeave]);

  const loadInfo = useCallback(() => {
    fetch(`${API_URL}/bookings/${bookingId}/call`, { headers: authHeader() })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => { if (ok) { setInfo(d); setLoadError(''); } else setLoadError(d.error || 'Could not load this session.'); })
      .catch(() => setLoadError('Could not reach the server.'));
  }, [bookingId]);
  useEffect(() => { loadInfo(); }, [loadInfo]);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1000);
    return () => { clearTimeout(first); clearInterval(id); };
  }, []);

  // Tell the embedding page when this call finishes.
  useEffect(() => (subscribe ? subscribe((e) => {
    if (e.type === 'call-finished' && e.kind === 'booking' && Number(e.refId) === Number(bookingId)) onLeaveRef.current?.();
  }) : undefined), [subscribe, bookingId]);

  const opensAt = info ? new Date(info.opens_at).getTime() : 0;
  const closesAt = info ? new Date(info.closes_at).getTime() : 0;
  const mine = call && call.kind === 'booking' && Number(call.refId) === Number(bookingId) && call.phase !== 'ended' ? call : null;
  let state = info?.state;
  if (state === 'upcoming' && now && now >= opensAt) state = 'open';
  if (state === 'open' && now && now > closesAt && !mine) state = 'ended';

  // Warm up while the user reads the card, so Join starts faster.
  useEffect(() => {
    if (state !== 'open' && state !== 'upcoming') return;
    preconnectJitsi();
    loadJitsi().catch(() => { /* reported when joining */ });
  }, [state]);

  const join = useCallback(async () => {
    setCallError(''); setStarting(true);
    try { await startBookingCall(bookingId, info || undefined); } catch (e) {
      setCallError(e?.message || 'Could not open the call. Please try again.');
      if (e?.data?.state) setInfo((i) => ({ ...i, ...e.data }));
    } finally { setStarting(false); }
  }, [bookingId, info, startBookingCall]);

  useEffect(() => {
    if (!autoJoin || autoJoined.current || state !== 'open' || mine) return undefined;
    autoJoined.current = true;
    const id = setTimeout(join, 0);
    return () => clearTimeout(id);
  }, [autoJoin, state, mine, join]);

  const name = info?.counterpart_name || (info?.my_role === 'psychologist' ? 'your client' : 'your psychologist');
  const elapsed = mine?.joinedAt && now ? Math.max(0, Math.floor((now - mine.joinedAt) / 1000)) : 0;

  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-brand-ink/10">
        <div className="flex items-center gap-3 min-w-0">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-primary/10 text-brand-primary"><IconHeadphones size={20} /></span>
          <div className="min-w-0">
            <p className="font-medium truncate">Audio call{info ? ` with ${name}` : ''}</p>
            <p className="text-xs text-brand-ink/55 truncate">{info ? `Session · ${fmtWhen(info.schedule)}` : 'Loading…'}</p>
          </div>
        </div>
        {mine && (
          <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium bg-emerald-50 text-emerald-700">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            {mine.phase === 'joined' ? `In call · ${mmss(elapsed)}` : 'Connecting…'}
          </span>
        )}
      </div>

      {mine ? (
        <StatePanel icon={IconPhone} tone="good" title="Your call is in progress">
          <p>The call keeps going while you use other pages. Use the call bar at the bottom-right, or open the call panel here.</p>
          <button type="button" onClick={() => setExpanded(true)} className="interactive mt-4 inline-flex items-center gap-2 rounded-full bg-brand-primary px-6 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary-dark">
            <IconExternalLink size={16} /> Open call panel
          </button>
        </StatePanel>
      ) : loadError ? (
        <StatePanel icon={IconAlertTriangle} tone="bad" title="Call unavailable">{loadError}</StatePanel>
      ) : !info ? (
        <StatePanel icon={IconLoader2} title="Checking your session…" />
      ) : state === 'open' ? (
        <StatePanel icon={IconPhone} tone="good" title="The call room is open">
          <p>{`Join when you’re ready. ${name} will get a call pop-up to join or decline.`}</p>
          <p className="mt-1 text-xs text-brand-ink/45">Audio only · open until {fmtTime(info.closes_at)} · calls are never recorded</p>
          {callError && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{callError}</p>}
          <button type="button" onClick={join} disabled={starting} className="interactive mt-4 inline-flex items-center gap-2 rounded-full bg-brand-primary px-6 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary-dark disabled:opacity-60">
            {starting ? <IconLoader2 size={16} className="animate-spin" /> : <IconPhone size={16} />} Join audio call
          </button>
        </StatePanel>
      ) : state === 'upcoming' ? (
        <StatePanel icon={IconClock} tone="warn" title={now && new Date(info.opens_at).toDateString() === new Date(now).toDateString() ? `Opens at ${fmtTime(info.opens_at)}` : `Opens ${fmtWhen(info.opens_at)}`}>
          <p>The call room opens 15 minutes before your session ({now ? untilText(opensAt - now) : '…'}).</p>
          <p className="mt-1 text-xs text-brand-ink/45">{fmtWhen(info.schedule)}</p>
        </StatePanel>
      ) : state === 'completed' ? (
        <StatePanel icon={IconCircleCheck} tone="good" title="Session completed">This session has been marked completed, so the call is closed.</StatePanel>
      ) : state === 'ended' ? (
        <StatePanel icon={IconClock} title="Call window ended">The call for this session closed at {fmtTime(info.closes_at)}.</StatePanel>
      ) : (
        <StatePanel icon={IconAlertTriangle} tone="warn" title="Not confirmed yet">The call opens once this session is confirmed and paid.</StatePanel>
      )}

      {embedded && !mine && (
        <div className="px-5 pb-4 -mt-4 text-center">
          <Link to={`/session/${bookingId}`} className="inline-flex items-center gap-1 text-xs font-medium text-brand-primary hover:underline"><IconExternalLink size={13} /> Open session page</Link>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Session (call + notes + psychologist tools)
// ---------------------------------------------------------------------------
function CounselingSession({ bookingId, role, variant = 'full', autoJoin = false, onLeave }) {
  const navigate = useNavigate();
  const isPsychologist = role === 'psychologist';
  const full = variant === 'full';

  const [booking, setBooking] = useState(null);
  const [actionError, setActionError] = useState('');
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [rescheduling, setRescheduling] = useState(false);
  const [rescheduleValue, setRescheduleValue] = useState('');
  const [notes, setNotes] = useState('');
  const [notesSaving, setNotesSaving] = useState(false);
  const [notesStatus, setNotesStatus] = useState('');
  const [escalating, setEscalating] = useState(false);

  // Session notes are private to the psychologist (the server refuses anyone else).
  useEffect(() => {
    if (!full || !isPsychologist) return;
    fetch(`${API_URL}/bookings/${bookingId}`, { headers: authHeader() })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => { if (ok) setBooking(data); })
      .catch(() => {});
    fetch(`${API_URL}/bookings/${bookingId}/notes`, { headers: authHeader() })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setNotes(data?.body || ''))
      .catch(() => {});
  }, [bookingId, full, isPsychologist]);

  const call = <CallCard bookingId={bookingId} autoJoin={autoJoin} onLeave={onLeave} embedded={!full} />;
  if (!full) return call;

  const saveNotes = async () => {
    setNotesSaving(true);
    setNotesStatus('');
    try {
      const res = await fetch(`${API_URL}/bookings/${bookingId}/notes`, {
        method: 'PUT',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: notes }),
      });
      setNotesStatus(res.ok ? 'Saved.' : 'Could not save.');
    } catch {
      setNotesStatus('Could not reach the server.');
    } finally {
      setNotesSaving(false);
    }
  };

  const handleCancel = async () => {
    setActionError('');
    try {
      const res = await fetch(`${API_URL}/bookings/${bookingId}/psychologist-cancel`, { method: 'POST', headers: authHeader() });
      const data = await res.json();
      if (!res.ok) { setActionError(data.error || 'Could not cancel this session.'); return; }
      navigate('/psychologist/dashboard');
    } catch {
      setActionError('Could not reach the server.');
    }
  };

  const handleReschedule = async () => {
    if (!rescheduleValue) return;
    setActionError('');
    try {
      const res = await fetch(`${API_URL}/bookings/${bookingId}/propose-reschedule`, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ schedule: new Date(rescheduleValue).toISOString(), note: 'Your psychologist proposed a new time for this session.' }),
      });
      const data = await res.json();
      if (!res.ok) { setActionError(data.error || 'Could not propose a new time.'); return; }
      setBooking(data.booking);
      setRescheduling(false);
      setRescheduleValue('');
    } catch {
      setActionError('Could not reach the server.');
    }
  };

  const card = 'bg-brand-surface rounded-2xl shadow-sm p-5';
  const pill = 'interactive text-xs font-medium px-3 py-1.5 rounded-full';

  return (
    <div className="space-y-5">
      {call}

      {isPsychologist && (
        <>
          {actionError && <p role="alert" className="text-sm text-red-600 bg-red-50 rounded-xl px-4 py-2">{actionError}</p>}

          <div className={card}>
            <p className="font-medium flex items-center gap-2"><IconCalendarEvent size={17} className="text-brand-primary" /> Session details</p>
            {booking && (
              <p className="text-sm text-brand-ink/60 mt-2">
                With {booking.User?.name || 'your client'} · {fmtWhen(booking.schedule)} · <span className="capitalize">{booking.status}</span>
              </p>
            )}
            {rescheduling ? (
              <div className="flex flex-wrap items-center gap-2 mt-3">
                <input type="datetime-local" value={rescheduleValue} onChange={(e) => setRescheduleValue(e.target.value)} className="border border-brand-ink/15 rounded-lg px-3 py-1.5 text-sm" />
                <button
                  onClick={() => confirmAction({
                    title: 'Propose New Schedule',
                    message: 'The resident will be asked to accept the new time. Nothing changes until they accept.',
                    details: [{ label: 'Proposed time', value: rescheduleValue ? new Date(rescheduleValue).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : '' }],
                    question: 'Are you sure you want to propose this new appointment schedule to the resident?',
                    cancelLabel: 'Go Back', confirmLabel: 'Yes, Propose New Schedule', tone: 'neutral',
                    onConfirm: handleReschedule,
                  })}
                  disabled={!rescheduleValue}
                  className={`${pill} bg-brand-primary text-white disabled:opacity-60`}
                >
                  Confirm new time
                </button>
                <button onClick={() => { setRescheduling(false); setRescheduleValue(''); }} className={`${pill} border border-brand-ink/20`}>Never mind</button>
              </div>
            ) : (
              <div className="flex gap-2 mt-3">
                <button onClick={() => setRescheduling(true)} className={`${pill} border border-brand-ink/20`}>Reschedule</button>
                <button
                  onClick={() => setConfirmDialog({
                    title: 'Cancel Session',
                    message: 'Your client will be notified and any Care Credit or payment tied to it will be released.',
                    question: 'Are you sure you want to cancel this session?',
                    cancelLabel: 'Keep Session', confirmLabel: 'Yes, Cancel Session', tone: 'warning',
                    onConfirm: handleCancel,
                  })}
                  className={`${pill} border border-red-300 text-red-600`}
                >
                  Cancel session
                </button>
              </div>
            )}
          </div>

          <div className={card}>
            <p className="font-medium flex items-center gap-2"><IconNotes size={17} className="text-brand-primary" /> Private session notes</p>
            <p className="text-xs text-brand-ink/50 mt-1 mb-3">Only you can read these. Your client can&apos;t see them, and in-call messages are not added here. You can also write them from the call panel during the call.</p>
            <textarea
              value={notes} onChange={(e) => setNotes(e.target.value)} rows={5}
              placeholder="Observations, key points, follow-ups…"
              className="w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm resize-none"
            />
            <div className="flex items-center gap-3 mt-2">
              <button
                onClick={saveNotes}
                disabled={notesSaving}
                className={`${pill} bg-brand-primary text-white disabled:opacity-60`}
              >
                {notesSaving ? 'Saving…' : 'Save notes'}
              </button>
              {notesStatus && <span className="text-xs text-brand-ink/50">{notesStatus}</span>}
            </div>
          </div>

          <div className="bg-red-50 border border-red-200 rounded-2xl p-5">
            <p className="font-medium text-red-800 flex items-center gap-2"><IconUrgent size={17} /> Escalate to emergency services</p>
            <p className="text-xs text-red-900/70 mt-1 mb-3">
              Use this if your client is in immediate danger. You record the reason, the OpenUp admins and the client&apos;s barangay are alerted, and you are shown the emergency numbers to call. OpenUp never calls emergency services by itself.
            </p>
            <button onClick={() => setEscalating(true)} className={`${pill} bg-red-600 text-white`}>Escalate…</button>
          </div>
        </>
      )}
      {escalating && <EscalationModal bookingId={bookingId} clientName={booking?.User?.name} onClose={() => setEscalating(false)} />}

      <ConfirmDialog dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />
    </div>
  );
}

export default CounselingSession;
