import { useEffect, useRef, useState } from 'react';
import {
  IconPhone, IconPhoneOff, IconMicrophone, IconMicrophoneOff, IconLoader2, IconCircleCheck, IconChevronDown,
  IconMaximize, IconMessageCircle2, IconNotes, IconUrgent, IconUsers, IconSend2, IconVolume, IconUserMinus,
  IconPhoneCall, IconPhoneX, IconAlertTriangle, IconX, IconUserPlus, IconHourglass,
} from '@tabler/icons-react';
import { API_URL, authHeader, getStoredUser } from '../config';
import { useCall } from './callContext';
import { confirmAction } from '../utils/confirm';
import EscalationModal from './EscalationModal';

const mmss = (s) => { const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const x = s % 60; return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(x).padStart(2, '0')}`; };
const ROLE_LABEL = { psychologist: 'Psychologist', resident: 'Resident', host: 'Host', participant: 'Participant' };

function useNow(active) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

// What the call is doing right now, in words.
function statusOf(c, { call, jitsiCount, ringStatus, members }, now) {
  if (call.phase === 'ended') return { tone: 'ended', text: call.endedReason || 'Call ended' };
  if (call.phase === 'connecting') return { tone: 'busy', text: 'Connecting…' };
  if (call.phase === 'waiting') return { tone: 'wait', text: 'Waiting for the host to let you in…' };
  // Whichever says fewer: the audio connection or the call room (updates at once when someone leaves).
  const others = Math.max(0, Math.min(jitsiCount - 1, members.length ? members.length - 1 : jitsiCount - 1));
  const t = call.joinedAt ? mmss(Math.max(0, Math.floor((now - call.joinedAt) / 1000))) : '';
  if (call.kind === 'group') return { tone: others ? 'live' : 'wait', text: others ? `Live · ${t}` : `Waiting for participants · ${t}` };
  if (others) return { tone: 'live', text: `Connected · ${t}` };
  if (ringStatus === 'ringing') return { tone: 'wait', text: `Ringing ${call.counterpart || ''}…` };
  if (ringStatus === 'declined') return { tone: 'warn', text: `${call.counterpart || 'They'} declined` };
  if (ringStatus === 'missed') return { tone: 'warn', text: 'No answer' };
  if (ringStatus === 'accepted') return { tone: 'wait', text: `${call.counterpart || 'They'} accepted · joining…` };
  return { tone: 'wait', text: `Waiting for ${call.counterpart || 'the other person'}` };
}
const DOT = { live: 'bg-emerald-400 animate-pulse', wait: 'bg-amber-400', warn: 'bg-red-400', busy: 'bg-sky-300 animate-pulse', ended: 'bg-white/40' };

function ChatTab() {
  const { chat, sendChat, call } = useCall();
  const me = getStoredUser();
  const [draft, setDraft] = useState('');
  const endRef = useRef(null);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'end' }); }, [chat]);
  const send = (e) => { e.preventDefault(); if (!draft.trim()) return; sendChat(draft); setDraft(''); };
  const live = call.phase === 'joined';
  return (
    <div className="flex flex-col min-h-0 flex-1">
      <p className="text-[11px] text-brand-ink/50 px-4 pt-3">Messages in this call only. They aren't added to your regular conversation and disappear after the call.</p>
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2 min-h-0">
        {chat.length === 0 && <p className="text-sm text-brand-ink/40 text-center py-8">No messages yet.</p>}
        {chat.map((m) => {
          const mine = m.user_id === me?.user_id;
          return (
            <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
              {!mine && <span className="text-[11px] text-brand-ink/50 ml-1">{m.name}</span>}
              <span className={`max-w-[85%] text-sm px-3 py-1.5 rounded-2xl whitespace-pre-wrap break-words ${mine ? 'bg-brand-primary text-white rounded-br-md' : 'bg-brand-bg text-brand-ink rounded-bl-md'} ${m.pending ? 'opacity-70' : ''} ${m.failed ? 'bg-red-700' : ''}`}>{m.body}</span>
              <span className="text-[10px] text-brand-ink/40 mx-1">{m.failed ? 'Not sent' : m.pending ? 'Sending…' : new Date(m.at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}</span>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
      <form onSubmit={send} className="flex gap-2 p-3 border-t border-brand-ink/10">
        <input value={draft} onChange={(e) => setDraft(e.target.value)} disabled={!live} maxLength={1000}
          placeholder={live ? 'Message everyone in the call…' : 'Available once you are in the call'} aria-label="In-call message"
          className="flex-1 min-w-0 text-sm border border-brand-ink/15 rounded-full px-4 py-2 bg-brand-surface focus:outline-none focus:ring-2 focus:ring-brand-primary" />
        <button type="submit" disabled={!live || !draft.trim()} className="shrink-0 w-10 h-10 rounded-full bg-brand-primary text-white flex items-center justify-center disabled:opacity-40" aria-label="Send"><IconSend2 size={16} /></button>
      </form>
    </div>
  );
}

// Private counseling notes for this session (psychologist only).
function NotesTab({ bookingId }) {
  const [body, setBody] = useState('');
  const [saved, setSaved] = useState('');
  const [state, setState] = useState('loading'); // loading | idle | saving | error
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(`${API_URL}/bookings/${bookingId}/notes`, { headers: authHeader() })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => { if (!alive) return; if (ok) { setBody(d.body || ''); setSaved(d.updated_at || d.created_at || ''); setState('idle'); } else setState('error'); })
      .catch(() => alive && setState('error'));
    return () => { alive = false; };
  }, [bookingId]);
  const save = async () => {
    setState('saving');
    try {
      const r = await fetch(`${API_URL}/bookings/${bookingId}/notes`, { method: 'PUT', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ body }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error);
      setSaved(d.updated_at || new Date().toISOString()); setDirty(false); setState('idle');
    } catch { setState('error'); }
  };
  return (
    <div className="flex flex-col min-h-0 flex-1 p-4 gap-2">
      <p className="text-[11px] text-brand-ink/55">Private — only you can read these notes. Your client can't see them, and in-call messages are not added here.</p>
      <textarea value={body} onChange={(e) => { setBody(e.target.value); setDirty(true); }} disabled={state === 'loading'}
        placeholder={state === 'loading' ? 'Loading…' : 'Observations, key points, follow-ups…'} aria-label="Private session notes"
        className="flex-1 min-h-40 w-full text-sm border border-brand-ink/15 rounded-xl px-3 py-2 resize-none bg-brand-surface focus:outline-none focus:ring-2 focus:ring-brand-primary" />
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-brand-ink/50" role="status">
          {state === 'saving' ? 'Saving…' : state === 'error' ? <span className="text-red-600">Could not save. Try again.</span> : dirty ? 'Unsaved changes' : saved ? `Saved ${new Date(saved).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}` : ''}
        </span>
        <button type="button" onClick={save} disabled={state === 'saving' || state === 'loading' || !dirty}
          className="inline-flex items-center gap-1.5 text-sm font-semibold px-4 py-2 rounded-full bg-brand-primary text-white disabled:opacity-50">
          {state === 'saving' && <IconLoader2 size={14} className="animate-spin" />} Save notes
        </button>
      </div>
    </div>
  );
}

// Group host: residents asking to join.
function Lobby() {
  const { lobby, admit } = useCall();
  const [busy, setBusy] = useState(null);
  if (!lobby.length) return null;
  const decide = async (w, yes) => {
    setBusy(w.user_id);
    const r = await admit(w.user_id, yes);
    setBusy(null);
    if (r?.error) confirmAction({ title: 'Could not update', message: r.error, confirmLabel: 'OK', tone: 'neutral', onConfirm: () => undefined });
  };
  return (
    <div className="px-4 py-3 border-b border-brand-ink/10 bg-amber-50/70">
      <p className="text-xs font-semibold uppercase tracking-wide text-amber-800 flex items-center gap-1.5"><IconUserPlus size={14} /> Waiting to join ({lobby.length})</p>
      <ul className="mt-2 space-y-1.5">
        {lobby.map((w) => (
          <li key={w.user_id} className="flex items-center gap-2 text-sm">
            <span className="truncate flex-1">{w.name}</span>
            <button type="button" disabled={busy === w.user_id} onClick={() => decide(w, false)} className="text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/15 text-brand-ink/70 hover:bg-white disabled:opacity-50">Decline</button>
            <button type="button" disabled={busy === w.user_id} onClick={() => decide(w, true)} className="text-xs font-semibold px-3 py-1.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark disabled:opacity-50">Admit</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function People() {
  const { call, members, speaking, muteEveryone, hostMute, hostRemove } = useCall();
  const me = getStoredUser();
  const host = call.kind === 'group' && call.myRole === 'host';
  const kick = (m) => confirmAction({
    title: 'Remove from session', message: `${m.name} will be disconnected and won't be able to rejoin this session.`,
    question: `Remove ${m.name} from the session?`, cancelLabel: 'Keep', confirmLabel: 'Yes, Remove', tone: 'warning',
    onConfirm: async () => { const r = await hostRemove(m.user_id, m.name); return r?.error ? { error: r.error } : undefined; },
  });
  return (
    <div className="px-4 py-3 border-b border-brand-ink/10">
      <div className="flex items-center justify-between mb-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-brand-ink/50 flex items-center gap-1.5"><IconUsers size={14} /> In this call ({members.length}{call.kind === 'group' && call.maxParticipants ? ` / ${call.maxParticipants + 1}` : ''})</p>
        {host && members.length > 1 && <button type="button" onClick={muteEveryone} className="text-[11px] font-medium text-brand-primary hover:underline">Mute everyone</button>}
      </div>
      <ul className="space-y-1.5 max-h-40 overflow-y-auto">
        {members.map((m) => {
          const isSpeaking = speaking && speaking === m.name && !m.muted;
          return (
            <li key={m.user_id} className="flex items-center gap-2 text-sm">
              <span className={`w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-semibold shrink-0 ${isSpeaking ? 'bg-emerald-500 text-white ring-2 ring-emerald-300' : 'bg-brand-primary/10 text-brand-primary'}`}>
                {(m.name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()}
              </span>
              <span className="truncate flex-1">{m.name}{m.user_id === me?.user_id ? ' (you)' : ''} <span className="text-[11px] text-brand-ink/45">{ROLE_LABEL[m.role] || ''}</span></span>
              {isSpeaking && <IconVolume size={15} className="text-emerald-600 shrink-0" aria-label="Speaking" />}
              {host && m.user_id !== me?.user_id && !m.muted ? (
                <button type="button" onClick={() => hostMute(m.user_id)} className="text-brand-ink/50 hover:text-amber-600 shrink-0" aria-label={`Mute ${m.name}`} title={`Mute ${m.name}`}><IconMicrophone size={15} /></button>
              ) : m.muted ? <IconMicrophoneOff size={15} className="text-brand-ink/40 shrink-0" aria-label="Muted" /> : <IconMicrophone size={15} className="text-brand-ink/40 shrink-0" aria-label="Microphone on" />}
              {host && m.user_id !== me?.user_id && <button type="button" onClick={() => kick(m)} className="text-brand-ink/40 hover:text-red-600 shrink-0" aria-label={`Remove ${m.name}`} title={`Remove ${m.name}`}><IconUserMinus size={15} /></button>}
            </li>
          );
        })}
        {members.length === 0 && <li className="text-xs text-brand-ink/45">Joining…</li>}
      </ul>
    </div>
  );
}

function CallDock() {
  const ctx = useCall();
  const { call, expanded, setExpanded, muted, toggleMute, endCall, unreadChat, ringStatus, ringAgain, lobby } = ctx;
  const waiting = call.phase === 'waiting';
  const live = call.phase !== 'ended';
  const now = useNow(live);
  const [tab, setTab] = useState('chat');
  const [escalating, setEscalating] = useState(false);
  const st = statusOf(call, ctx, now);
  const psychBooking = call.kind === 'booking' && call.myRole === 'psychologist';

  const isHost = call.kind === 'group' && call.myRole === 'host';
  const askEnd = () => {
    if (waiting) { endCall(); return; }
    if (isHost) {
      confirmAction({
        title: 'End group session',
        message: 'This disconnects all participants and marks the session completed. Attendance is saved.',
        question: 'End this session for everyone?', cancelLabel: 'Keep Session Going', confirmLabel: 'Yes, End for Everyone', tone: 'warning',
        onConfirm: () => endCall({ forEveryone: true }),
      });
      return;
    }
    confirmAction({
      title: 'End call', message: call.kind === 'group' ? 'You will leave the group session. You can rejoin while it is still active.' : 'You will leave this audio call. You can rejoin while the session window is open.',
      question: 'Are you sure you want to end the call?', cancelLabel: 'Stay in call', confirmLabel: 'Yes, End Call', tone: 'warning',
      onConfirm: () => endCall(),
    });
  };

  const muteBtn = (small) => (
    <button type="button" onClick={toggleMute} disabled={call.phase !== 'joined'} aria-pressed={muted} aria-label={muted ? 'Unmute' : 'Mute'}
      className={`inline-flex items-center justify-center gap-1.5 rounded-full font-medium disabled:opacity-40 ${small ? 'w-9 h-9' : 'px-4 py-2.5 text-sm'} ${muted ? 'bg-amber-400 text-amber-950' : 'bg-white/15 text-white hover:bg-white/25'}`}>
      {muted ? <IconMicrophoneOff size={small ? 16 : 17} /> : <IconMicrophone size={small ? 16 : 17} />}{!small && (muted ? 'Unmute' : 'Mute')}
    </button>
  );
  const endBtn = (small) => (
    <button type="button" onClick={askEnd} aria-label="End call"
      className={`inline-flex items-center justify-center gap-1.5 rounded-full bg-red-600 text-white font-medium hover:bg-red-700 ${small ? 'w-9 h-9' : 'px-4 py-2.5 text-sm'}`}>
      <IconPhoneOff size={small ? 16 : 17} />{!small && (waiting ? 'Cancel request' : isHost ? 'End for everyone' : 'End call')}
    </button>
  );

  // ---------------- mini bar
  if (!expanded) {
    return (
      <div role="region" aria-label="Active call" className="fixed bottom-4 right-4 z-[70] max-w-[calc(100vw-2rem)] rounded-full bg-[#1c2420] text-white shadow-2xl pl-4 pr-1.5 py-1.5 flex items-center gap-3">
        <button type="button" onClick={() => setExpanded(true)} className="flex items-center gap-2.5 min-w-0 text-left" aria-label="Open the call">
          <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${DOT[st.tone]}`} />
          <span className="min-w-0">
            <span className="block text-sm font-medium truncate max-w-[11rem] sm:max-w-[16rem]">{call.title}</span>
            <span className="block text-[11px] text-white/65 truncate">{st.text}</span>
          </span>
          {unreadChat > 0 && <span className="text-[10px] font-bold min-w-4.5 h-4.5 px-1 rounded-full bg-red-500 flex items-center justify-center">{unreadChat}</span>}
          {isHost && lobby.length > 0 && <span className="text-[10px] font-bold px-2 h-4.5 rounded-full bg-amber-400 text-amber-950 flex items-center whitespace-nowrap">{lobby.length} waiting</span>}
        </button>
        {live ? (
          <div className="flex items-center gap-1.5">
            {muteBtn(true)}
            <button type="button" onClick={() => setExpanded(true)} aria-label="Open the call" className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center"><IconMaximize size={16} /></button>
            {endBtn(true)}
          </div>
        ) : <span className="w-9 h-9 flex items-center justify-center"><IconCircleCheck size={18} className="text-white/60" /></span>}
      </div>
    );
  }

  // ---------------- full panel (a side drawer: the rest of the app stays usable)
  return (
    <aside role="dialog" aria-label="Call" className="fixed z-[70] inset-x-0 bottom-0 top-14 sm:top-0 sm:inset-x-auto sm:right-0 sm:w-[420px] bg-brand-surface shadow-2xl flex flex-col sm:border-l border-brand-ink/10 rounded-t-3xl sm:rounded-none overflow-hidden">
      <div className="bg-[#1c2420] text-white px-4 pt-4 pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-semibold truncate">{call.title}</p>
            <p className="text-xs text-white/60 truncate">{call.subtitle}</p>
          </div>
          <button type="button" onClick={() => setExpanded(false)} className="shrink-0 inline-flex items-center gap-1 text-xs text-white/70 hover:text-white bg-white/10 rounded-full px-3 py-1.5" aria-label="Minimize the call">
            <IconChevronDown size={14} /> Minimize
          </button>
        </div>
        <p className="mt-3 flex items-center gap-2 text-sm" role="status">
          <span className={`w-2.5 h-2.5 rounded-full ${DOT[st.tone]}`} /> {st.text}
        </p>

        {call.phase === 'connecting' && (
          <ol className="mt-3 space-y-1 text-xs">
            {[['loading', 'Loading secure call'], ['connecting', 'Connecting to the call'], ['almost', 'Almost there — allow your microphone if asked']].map(([k, label], i) => {
              const order = ['loading', 'connecting', 'almost'];
              const done = order.indexOf(call.step) > i;
              return (
                <li key={k} className={`flex items-center gap-2 ${call.step === k ? 'text-white' : done ? 'text-emerald-300' : 'text-white/40'}`}>
                  {done ? <IconCircleCheck size={14} /> : call.step === k ? <IconLoader2 size={14} className="animate-spin" /> : <span className="inline-block h-3.5 w-3.5 rounded-full border border-white/30" />}
                  {label}
                </li>
              );
            })}
            {now - call.startedAt > 25000 && <li className="text-amber-200 pt-1">Taking longer than usual. Check your connection, or end and try again.</li>}
          </ol>
        )}

        {waiting && (
          <p className="mt-3 text-xs text-white/75 flex items-start gap-2"><IconHourglass size={15} className="shrink-0 mt-px" /> You asked to join. The host will let you in shortly — keep this open. You can leave anytime.</p>
        )}

        {call.kind === 'booking' && call.phase === 'joined' && ['declined', 'missed'].includes(ringStatus) && (
          <button type="button" onClick={ringAgain} className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium bg-white/15 hover:bg-white/25 rounded-full px-3 py-1.5"><IconPhoneCall size={14} /> Ring again</button>
        )}

        {live ? (
          <div className="flex flex-wrap items-center gap-2 mt-3">
            {muteBtn(false)}
            {isHost && (
              <button type="button" className="inline-flex items-center gap-1.5 rounded-full px-4 py-2.5 text-sm font-medium bg-white/15 text-white hover:bg-white/25"
                onClick={() => confirmAction({
                  title: 'Leave session', message: 'You will be disconnected, but the session stays open for participants. You can rejoin while it is active.',
                  question: 'Leave without ending the session?', cancelLabel: 'Stay', confirmLabel: 'Yes, Leave', tone: 'neutral',
                  onConfirm: () => endCall({ forEveryone: false }),
                })}>
                Leave
              </button>
            )}
            {endBtn(false)}
          </div>
        ) : (
          <div className="flex items-center gap-2 mt-3">
            <button type="button" onClick={() => setExpanded(false)} className="inline-flex items-center gap-1.5 text-sm bg-white/15 rounded-full px-4 py-2"><IconX size={15} /> Close</button>
          </div>
        )}
      </div>

      {live && isHost && <Lobby />}
      {live && !waiting && <People />}

      <div className="flex border-b border-brand-ink/10 px-2" role="tablist">
        {[['chat', 'Chat', IconMessageCircle2], ...(psychBooking ? [['notes', 'Session notes', IconNotes], ['emergency', 'Emergency', IconUrgent]] : [])].map(([k, label, Icon]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`inline-flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium border-b-2 -mb-px ${tab === k ? 'border-brand-primary text-brand-primary' : 'border-transparent text-brand-ink/55'} ${k === 'emergency' && tab !== k ? 'text-red-600/80' : ''}`}>
            <Icon size={15} /> {label}
          </button>
        ))}
      </div>

      {tab === 'chat' && <ChatTab />}
      {tab === 'notes' && psychBooking && <NotesTab bookingId={call.refId} />}
      {tab === 'emergency' && psychBooking && (
        <div className="p-4 space-y-3 overflow-y-auto">
          <div className="rounded-2xl border border-red-200 bg-red-50 p-4">
            <p className="font-semibold text-red-800 flex items-center gap-2"><IconAlertTriangle size={17} /> Escalate to emergency services</p>
            <p className="text-sm text-red-900/80 mt-1.5">Use this only if your client appears to be in immediate danger or needs urgent help. It records the escalation, alerts the OpenUp admins and the client's barangay, and shows you the emergency numbers to call.</p>
            <p className="text-xs text-red-900/70 mt-1.5">Nothing is sent until you confirm, and OpenUp does not call emergency services automatically.</p>
            <button type="button" onClick={() => setEscalating(true)} className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold px-4 py-2 rounded-full bg-red-600 text-white hover:bg-red-700"><IconUrgent size={16} /> Escalate…</button>
          </div>
          <p className="text-[11px] text-brand-ink/50">Escalations are kept separate from your session notes.</p>
        </div>
      )}
      {escalating && <EscalationModal bookingId={call.refId} clientName={call.counterpart} onClose={() => setEscalating(false)} />}
      {!live && (
        <p className="px-4 py-3 text-xs text-brand-ink/50 flex items-center gap-1.5 border-t border-brand-ink/10"><IconPhone size={13} /> {call.endedReason}</p>
      )}
      {call.error && <p className="px-4 pb-3 text-xs text-red-600 flex items-center gap-1.5"><IconPhoneX size={13} /> {call.error}</p>}
    </aside>
  );
}

export default CallDock;
