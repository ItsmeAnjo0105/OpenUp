import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  IconPhone, IconPhoneOff, IconMicrophone, IconMicrophoneOff, IconLoader2, IconClock,
  IconCircleCheck, IconAlertTriangle, IconRefresh, IconExternalLink, IconNotes, IconCalendarEvent,
  IconUrgent, IconHeadphones,
} from '@tabler/icons-react';
import { API_URL, authHeader } from './config';
import { loadJitsi, preconnectJitsi, callConfig, JITSI_DOMAIN } from './utils/jitsi';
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
function CallCard({ bookingId, autoJoin, onLeave, embedded }) {
  const containerRef = useRef(null);
  const apiRef = useRef(null);
  const [info, setInfo] = useState(null); // GET /bookings/:id/call
  const [loadError, setLoadError] = useState('');
  const [phase, setPhase] = useState('idle'); // idle | connecting | joined | left
  const [callError, setCallError] = useState('');
  const [others, setOthers] = useState(0);
  const [muted, setMuted] = useState(false);
  const [joinedAt, setJoinedAt] = useState(0);
  const [now, setNow] = useState(0);
  const autoJoined = useRef(false);
  const [step, setStep] = useState('loading'); // loading | connecting | almost (while joining)
  const [connectStart, setConnectStart] = useState(0);

  const loadInfo = useCallback(() => {
    fetch(`${API_URL}/bookings/${bookingId}/call`, { headers: authHeader() })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => { if (ok) { setInfo(d); setLoadError(''); } else setLoadError(d.error || 'Could not load this session.'); })
      .catch(() => setLoadError('Could not reach the server.'));
  }, [bookingId]);

  useEffect(() => { loadInfo(); }, [loadInfo]);

  // A clock for the countdown and the call timer.
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1000);
    return () => { clearTimeout(first); clearInterval(id); };
  }, []);

  const dispose = () => { try { apiRef.current?.dispose(); } catch { /* already gone */ } apiRef.current = null; };
  useEffect(() => dispose, []);

  const opensAt = info ? new Date(info.opens_at).getTime() : 0;
  const closesAt = info ? new Date(info.closes_at).getTime() : 0;
  let state = info?.state;
  if (state === 'upcoming' && now && now >= opensAt) state = 'open';
  if (state === 'open' && now && now > closesAt && phase !== 'joined') state = 'ended';

  // Warm up while the user reads the card: open the 8x8 connection, load the
  // call script, and (when the room is open) fetch the room pass in advance,
  // so pressing Join only has to start the call itself.
  const tokenRef = useRef(null); // { data, at }
  useEffect(() => {
    if (state !== 'open' && state !== 'upcoming') return;
    preconnectJitsi();
    loadJitsi().catch(() => { /* reported when joining */ });
  }, [state]);
  useEffect(() => {
    if (state !== 'open' || phase !== 'idle' || tokenRef.current) return;
    fetch(`${API_URL}/jitsi-token/${bookingId}`, { headers: authHeader() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.token) tokenRef.current = { data: d, at: Date.now() }; })
      .catch(() => {});
  }, [state, phase, bookingId]);

  const join = useCallback(async () => {
    setCallError('');
    setPhase('connecting');
    setStep('loading');
    setConnectStart(Date.now());
    try {
      // Script and room pass in parallel (both are usually ready already).
      const cached = tokenRef.current && Date.now() - tokenRef.current.at < 45 * 60000 ? tokenRef.current.data : null;
      tokenRef.current = null; // a pass is used once
      const [JitsiAPI, data] = await Promise.all([
        loadJitsi(),
        cached || fetch(`${API_URL}/jitsi-token/${bookingId}`, { headers: authHeader() }).then(async (res) => {
          const d = await res.json();
          if (!res.ok) { const e = new Error(d.error || 'Could not open the call.'); e.info = d; throw e; }
          return d;
        }),
      ]);
      dispose();
      setStep('connecting');
      const api = new JitsiAPI(JITSI_DOMAIN, {
        roomName: data.room,
        jwt: data.token,
        parentNode: containerRef.current,
        width: '100%',
        height: '100%',
        ...callConfig(),
      });
      apiRef.current = api;
      api.addListener('browserSupport', () => setStep('almost'));
      const count = () => { try { setOthers(Math.max(0, api.getNumberOfParticipants() - 1)); } catch { /* not ready */ } };
      api.addListener('videoConferenceJoined', () => {
        setPhase('joined');
        setJoinedAt(Date.now());
        count();
        // First one in rings the other person.
        if (api.getNumberOfParticipants() <= 1) fetch(`${API_URL}/bookings/${bookingId}/start-call`, { method: 'POST', headers: authHeader() }).catch(() => {});
      });
      api.addListener('participantJoined', count);
      api.addListener('participantLeft', count);
      api.addListener('audioMuteStatusChanged', ({ muted: m }) => setMuted(m));
      const left = () => { dispose(); setPhase('left'); setOthers(0); onLeave?.(); };
      api.addListener('videoConferenceLeft', left);
      api.addListener('readyToClose', left);
    } catch (e) {
      setCallError(e?.message || 'Could not open the call. Please try again.');
      if (e?.info?.state) setInfo((i) => ({ ...i, ...e.info }));
      setPhase('idle');
    }
  }, [bookingId, onLeave]);

  // Slow join: offer a clean retry instead of an endless spinner.
  const retry = () => { dispose(); setPhase('idle'); setTimeout(join, 0); };

  // "Audio call" was already pressed elsewhere: join once the room is open.
  useEffect(() => {
    if (!autoJoin || autoJoined.current || state !== 'open' || phase !== 'idle') return;
    autoJoined.current = true;
    const id = setTimeout(join, 0);
    return () => clearTimeout(id);
  }, [autoJoin, state, phase, join]);

  const leave = () => { try { apiRef.current?.executeCommand('hangup'); } catch { /* */ } setTimeout(() => { if (apiRef.current) { dispose(); setPhase('left'); onLeave?.(); } }, 1500); };
  const toggleMute = () => { try { apiRef.current?.executeCommand('toggleAudio'); } catch { /* */ } };

  const name = info?.counterpart_name || (info?.my_role === 'psychologist' ? 'your client' : 'your psychologist');
  const inCall = phase === 'connecting' || phase === 'joined';
  const elapsed = joinedAt && now ? Math.max(0, Math.floor((now - joinedAt) / 1000)) : 0;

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
        {phase === 'joined' && (
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${others > 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
            <span className={`h-2 w-2 rounded-full ${others > 0 ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
            {others > 0 ? `Connected · ${mmss(elapsed)}` : 'Waiting…'}
          </span>
        )}
      </div>

      {/* Jitsi lives here; kept mounted while connecting/joined. */}
      <div className={inCall ? 'relative' : 'hidden'}>
        <div ref={containerRef} className="h-[340px] sm:h-[400px] bg-[#1c2420]" />
        {phase === 'connecting' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#1c2420] px-6 text-center text-white/85">
            <IconLoader2 size={26} className="animate-spin" />
            <ol className="mt-4 space-y-1.5 text-sm text-left">
              {[['loading', 'Loading secure call'], ['connecting', 'Connecting to the call'], ['almost', 'Almost there — allow your microphone if asked']].map(([k, label], i) => {
                const order = ['loading', 'connecting', 'almost'];
                const done = order.indexOf(step) > i;
                const current = step === k;
                return (
                  <li key={k} className={`flex items-center gap-2 ${current ? 'text-white' : done ? 'text-emerald-300' : 'text-white/40'}`}>
                    {done ? <IconCircleCheck size={16} /> : current ? <IconLoader2 size={16} className="animate-spin" /> : <span className="inline-block h-4 w-4 rounded-full border border-white/30" />}
                    {label}
                  </li>
                );
              })}
            </ol>
            {connectStart > 0 && now > 0 && <p className="mt-3 text-xs text-white/45">{Math.max(0, Math.floor((now - connectStart) / 1000))} s</p>}
            {connectStart > 0 && now - connectStart > 25000 && (
              <div className="mt-4">
                <p className="text-xs text-white/70">Taking longer than usual. Check your internet connection.</p>
                <button type="button" onClick={retry} className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-4 py-1.5 text-xs font-medium hover:bg-white/25"><IconRefresh size={14} /> Try again</button>
              </div>
            )}
          </div>
        )}
      </div>

      {inCall ? (
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-t border-brand-ink/10">
          <p className="text-sm text-brand-ink/65">
            {phase === 'connecting' ? 'Joining the call…' : others > 0 ? `You’re talking with ${name}.` : `Waiting for ${name} to join. They’ve been notified.`}
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={toggleMute} disabled={phase !== 'joined'} aria-pressed={muted}
              className={`interactive inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium disabled:opacity-40 ${muted ? 'bg-amber-100 text-amber-800' : 'bg-brand-bg text-brand-ink/75 hover:bg-brand-ink/10'}`}>
              {muted ? <IconMicrophoneOff size={16} /> : <IconMicrophone size={16} />} {muted ? 'Unmute' : 'Mute'}
            </button>
            <button type="button" onClick={leave} className="interactive inline-flex items-center gap-1.5 rounded-full bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700">
              <IconPhoneOff size={16} /> Leave
            </button>
          </div>
        </div>
      ) : loadError ? (
        <StatePanel icon={IconAlertTriangle} tone="bad" title="Call unavailable">{loadError}</StatePanel>
      ) : !info ? (
        <StatePanel icon={IconLoader2} title="Checking your session…" />
      ) : state === 'open' ? (
        <StatePanel icon={phase === 'left' ? IconCircleCheck : IconPhone} tone="good" title={phase === 'left' ? 'You left the call' : 'The call room is open'}>
          <p>{phase === 'left' ? 'You can rejoin while the session window is open.' : `Join when you’re ready. ${name} will be notified.`}</p>
          <p className="mt-1 text-xs text-brand-ink/45">Audio only · open until {fmtTime(info.closes_at)} · calls are never recorded</p>
          {callError && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{callError}</p>}
          <button type="button" onClick={join} className="interactive mt-4 inline-flex items-center gap-2 rounded-full bg-brand-primary px-6 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary-dark">
            {phase === 'left' ? <IconRefresh size={16} /> : <IconPhone size={16} />} {phase === 'left' ? 'Rejoin call' : 'Join audio call'}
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

      {embedded && !inCall && (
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
  const [escalateNote, setEscalateNote] = useState('');
  const [escalating, setEscalating] = useState(false);
  const [escalated, setEscalated] = useState(false);

  // Notes are visible to both participants (GET /bookings/:id/notes); the
  // resident reads them, the psychologist edits them.
  useEffect(() => {
    if (!full) return;
    if (isPsychologist) {
      fetch(`${API_URL}/bookings/${bookingId}`, { headers: authHeader() })
        .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
        .then(({ ok, data }) => { if (ok) setBooking(data); })
        .catch(() => {});
    }
    fetch(`${API_URL}/bookings/${bookingId}/notes`, { headers: authHeader() })
      .then((res) => res.json())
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

  const handleEscalate = async () => {
    setEscalating(true);
    setActionError('');
    try {
      const res = await fetch(`${API_URL}/bookings/${bookingId}/escalate`, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: escalateNote }),
      });
      if (!res.ok) { const data = await res.json(); setActionError(data.error || 'Could not raise this escalation.'); return; }
      setEscalated(true);
    } catch {
      setActionError('Could not reach the server.');
    } finally {
      setEscalating(false);
    }
  };

  const card = 'bg-brand-surface rounded-2xl shadow-sm p-5';
  const pill = 'interactive text-xs font-medium px-3 py-1.5 rounded-full';

  return (
    <div className="space-y-5">
      {call}

      {!isPsychologist && notes && (
        <div className={card}>
          <p className="font-medium flex items-center gap-2"><IconNotes size={17} className="text-brand-primary" /> Session notes from your psychologist</p>
          <p className="text-sm text-brand-ink/80 whitespace-pre-wrap mt-3">{notes}</p>
        </div>
      )}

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
            <p className="font-medium flex items-center gap-2"><IconNotes size={17} className="text-brand-primary" /> Session notes</p>
            <p className="text-xs text-brand-ink/50 mt-1 mb-3">Visible to your client once saved. Use Private progress notes in My Clients for notes only you see.</p>
            <textarea
              value={notes} onChange={(e) => setNotes(e.target.value)} rows={5}
              placeholder="A short summary your client can read…"
              className="w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm resize-none"
            />
            <div className="flex items-center gap-3 mt-2">
              <button
                onClick={() => confirmAction({
                  title: 'Save Session Notes',
                  message: 'Your client will be able to read this summary. For notes only you can see, use Private progress notes in the client\'s profile.',
                  question: 'Are you sure you want to save these session notes?',
                  cancelLabel: 'Continue Editing', confirmLabel: 'Yes, Save Notes', tone: 'neutral',
                  onConfirm: saveNotes,
                })}
                disabled={notesSaving}
                className={`${pill} bg-brand-primary text-white disabled:opacity-60`}
              >
                {notesSaving ? 'Saving…' : 'Save notes'}
              </button>
              {notesStatus && <span className="text-xs text-brand-ink/50">{notesStatus}</span>}
            </div>
          </div>

          <div className="bg-purple-50 border border-purple-200 rounded-2xl p-5">
            <p className="font-medium text-purple-900 flex items-center gap-2"><IconUrgent size={17} /> Escalate to emergency review</p>
            <p className="text-xs text-purple-900/70 mt-1 mb-3">
              Use this if your client is in immediate danger. It flags this session for every admin to review right away. It does not itself contact police, EMS or a crisis hotline.
            </p>
            {escalated ? (
              <p className="text-sm text-purple-900 font-medium">Escalation raised. Admins have been notified.</p>
            ) : (
              <>
                <textarea
                  value={escalateNote} onChange={(e) => setEscalateNote(e.target.value)} rows={2}
                  placeholder="Optional note for the admin reviewing this…"
                  className="w-full border border-purple-200 rounded-lg px-3 py-2 text-sm resize-none mb-2 bg-white"
                />
                <button
                  onClick={() => setConfirmDialog({
                    title: 'Escalate to Emergency Review',
                    question: 'Are you sure you want to escalate this session for urgent review?',
                    cancelLabel: 'Go Back', tone: 'warning',
                    message: "This raises the session urgently for every admin to review right away. It does not itself contact police, EMS, or a crisis hotline -- if there's immediate danger, please also contact local emergency services directly.",
                    confirmLabel: 'Escalate now',
                    onConfirm: handleEscalate,
                  })}
                  disabled={escalating}
                  className={`${pill} bg-purple-700 text-white disabled:opacity-60`}
                >
                  {escalating ? 'Escalating…' : 'Escalate to emergency review'}
                </button>
              </>
            )}
          </div>
        </>
      )}

      <ConfirmDialog dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />
    </div>
  );
}

export default CounselingSession;
