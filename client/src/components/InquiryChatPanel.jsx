import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { IconSend2, IconChecks, IconCheck, IconClock, IconAlertCircle, IconRefresh, IconX } from '@tabler/icons-react';
import { API_URL, authHeader } from '../config';

function dayLabel(iso) {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

// One Resident Inquiries thread (a resident <-> psychologist pair). Used by the
// psychologist's Resident Inquiries page and the resident's Messages page.
// Real-time via the 'inquiry-<residentId>-<psychologistId>' socket room; the
// server re-verifies membership from the JWT before letting the socket join.
//
// Props:
//   myRole          'psychologist' | 'resident'
//   residentId      always required (socket room key)
//   psychologistId  required for residents; a psychologist's own id is
//                   resolved server-side and never trusted from the client
//   otherName       shown above the other side's messages
//   onActivity      called after a send / incoming message (to refresh lists)
function InquiryChatPanel({ myRole, residentId, psychologistId, otherName, onActivity, className = '' }) {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [otherTyping, setOtherTyping] = useState(false);
  const socketRef = useRef(null);
  const typingState = useRef({ on: false, stopTimer: null, lastSent: 0 });
  const otherTypingTimer = useRef(null);
  const bottomRef = useRef(null);
  const onActivityRef = useRef(onActivity);
  useEffect(() => { onActivityRef.current = onActivity; }, [onActivity]);

  const messagesUrl = myRole === 'psychologist'
    ? `${API_URL}/psychologists/me/inquiries/${residentId}/messages`
    : `${API_URL}/inquiries/${psychologistId}/messages`;

  // Merge a fresh server copy with what's on screen: a reload that started
  // before a send (or a live message) finished must not wipe that message, so
  // saved messages are combined by id and kept in time order; messages still
  // sending (or failed) stay at the end.
  const keepLocal = (server, prev) => {
    const byId = new Map();
    for (const m of prev) if (!m.client_status) byId.set(m.message_id, m);
    for (const m of server) byId.set(m.message_id, m); // server copy wins (read receipts)
    const saved = [...byId.values()].sort((a, b) => new Date(a.created_at) - new Date(b.created_at) || (a.message_id > b.message_id ? 1 : -1));
    return [...saved, ...prev.filter((m) => m.client_status)];
  };

  useEffect(() => {
    // Callers remount this per thread (key=...), so state starts fresh.
    let cancelled = false;

    // GET also marks the other side's messages as read server-side.
    const load = () => fetch(messagesUrl, { headers: authHeader() })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (cancelled) return;
        if (ok && Array.isArray(data)) { setMessages((prev) => keepLocal(data, prev)); setError(''); }
        else setError(data?.error || 'Could not load messages.');
      })
      .catch(() => !cancelled && setError('Could not load messages.'))
      .finally(() => !cancelled && setLoading(false));

    load();

    const socket = io(API_URL);
    socketRef.current = socket;
    // The other person typing (live). Hidden after a few seconds without news,
    // in case their "stopped" signal never arrives.
    socket.on('inquiry-typing', ({ role, typing }) => {
      if (role === myRole) return;
      clearTimeout(otherTypingTimer.current);
      setOtherTyping(Boolean(typing));
      if (typing) otherTypingTimer.current = setTimeout(() => setOtherTyping(false), 6000);
    });
    let connectedBefore = false;
    // Join on EVERY connect: after a dropped connection the server has forgotten
    // this socket's room, so without re-joining no new messages would arrive.
    socket.on('connect', () => {
      socket.emit('join-inquiry-chat', {
        residentId,
        psychologistId: myRole === 'resident' ? psychologistId : undefined,
        token: localStorage.getItem('openup_token'),
      });
      if (connectedBefore) load(); // catch up on anything sent while offline
      connectedBefore = true;
    });
    socket.on('chat-error', ({ error: err }) => setError(err));
    socket.on('new-inquiry-message', (message) => {
      if (Number(message.resident_id) !== Number(residentId)) return;
      if (myRole === 'resident' && Number(message.psychologist_id) !== Number(psychologistId)) return;
      setMessages((prev) => (prev.some((m) => m.message_id === message.message_id) ? prev : [...prev.filter((m) => !m.client_status), message, ...prev.filter((m) => m.client_status)]));
      // Seeing it live while the thread is open counts as reading it.
      if (message.sender_role !== myRole) {
        clearTimeout(otherTypingTimer.current);
        setOtherTyping(false);
        load();
        onActivityRef.current?.();
      }
    });
    socket.on('inquiry-read', ({ reader_role: readerRole, read_at: readAt }) => {
      if (readerRole === myRole) return;
      setMessages((prev) => prev.map((m) => (m.sender_role === myRole && !m.read_at && !m.client_status ? { ...m, read_at: readAt } : m)));
    });

    return () => {
      cancelled = true;
      try { socket.emit('inquiry-typing', { typing: false }); } catch { /* */ }
      clearTimeout(otherTypingTimer.current);
      socketRef.current = null;
      socket.disconnect();
    };
  }, [messagesUrl, residentId, psychologistId, myRole]);

  // Follow new messages only while the reader is at (or near) the bottom, or
  // just sent one; otherwise show a "new messages" pill instead of jumping.
  const scrollBoxRef = useRef(null);
  const nearBottom = useRef(true);
  const [newBelow, setNewBelow] = useState(false);
  const onScroll = () => {
    const el = scrollBoxRef.current;
    if (!el) return;
    nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (nearBottom.current) setNewBelow(false);
  };
  const toLatest = () => { bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); nearBottom.current = true; setNewBelow(false); };
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (nearBottom.current || last?.sender_role === myRole) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      return undefined;
    }
    const id = setTimeout(() => setNewBelow(true), 0);
    return () => clearTimeout(id);
  }, [messages, myRole]);
  useEffect(() => {
    if (otherTyping && nearBottom.current) bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [otherTyping]);

  // Shown at once as "Sending…", replaced by the saved message (or marked
  // "Failed" with Retry). The server's copy may arrive over the socket first;
  // either way it's added only once (matched by message_id).
  const tempSeq = useRef(0);
  const deliver = async (tempId, body) => {
    setMessages((prev) => prev.map((m) => (m.message_id === tempId ? { ...m, client_status: 'sending' } : m)));
    try {
      const res = await fetch(messagesUrl, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ body }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not send that.');
      setMessages((prev) => {
        const rest = prev.filter((m) => m.message_id !== tempId);
        return rest.some((m) => m.message_id === data.message_id) ? rest : [...rest.filter((m) => !m.client_status), data, ...rest.filter((m) => m.client_status)];
      });
      onActivityRef.current?.();
    } catch (err) {
      setMessages((prev) => prev.map((m) => (m.message_id === tempId ? { ...m, client_status: 'failed', fail_reason: err.message === 'Failed to fetch' ? 'No connection' : err.message } : m)));
    }
  };

  // My typing status: "typing" at most every 2 s while keys are pressed,
  // "stopped" after 3 s of no typing, on send, or when leaving.
  const sendTyping = (on) => {
    const st = typingState.current;
    const s0 = socketRef.current;
    if (!s0) return;
    if (on) {
      if (!st.on || Date.now() - st.lastSent > 2000) { s0.emit('inquiry-typing', { typing: true }); st.lastSent = Date.now(); }
      st.on = true;
      clearTimeout(st.stopTimer);
      st.stopTimer = setTimeout(() => sendTyping(false), 3000);
    } else if (st.on) {
      st.on = false;
      clearTimeout(st.stopTimer);
      s0.emit('inquiry-typing', { typing: false });
    }
  };

  const send = (e) => {
    e.preventDefault();
    const body = draft.trim();
    if (!body) return;
    tempSeq.current += 1;
    const tempId = `tmp-${Date.now()}-${tempSeq.current}`;
    setDraft('');
    sendTyping(false);
    setError('');
    setMessages((prev) => [...prev, { message_id: tempId, sender_role: myRole, body, created_at: new Date().toISOString(), read_at: null, client_status: 'sending' }]);
    deliver(tempId, body);
  };
  const retry = (m) => deliver(m.message_id, m.body);
  const discard = (m) => setMessages((prev) => prev.filter((x) => x.message_id !== m.message_id));

  const lastMineId = [...messages].reverse().find((m) => m.sender_role === myRole && !m.client_status)?.message_id;

  return (
    <div className={`bg-brand-surface flex flex-col min-h-0 ${className}`}>
      <div className="relative flex-1 min-h-0 flex flex-col">
      <div ref={scrollBoxRef} onScroll={onScroll} className="flex-1 overflow-y-auto px-4 py-4 space-y-1.5 min-h-0" style={{ backgroundColor: 'rgba(241,244,240,0.55)' }}>
        {error && <p className="text-xs text-red-600 text-center">{error}</p>}
        {loading && messages.length === 0 && (
          <p className="text-sm text-brand-ink/40 text-center py-10">Loading conversation...</p>
        )}
        {!loading && messages.length === 0 && !error && (
          <p className="text-sm text-brand-ink/40 text-center py-10">No messages yet.</p>
        )}
        {messages.map((m, i) => {
          const mine = m.sender_role === myRole;
          const prev = messages[i - 1];
          const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
          const showName = !mine && (newDay || prev?.sender_role !== m.sender_role);
          return (
            <div key={m.message_id}>
              {newDay && (
                <div className="flex justify-center my-3">
                  <span className="text-[10px] font-medium uppercase tracking-wide text-brand-ink/40 bg-brand-surface px-3 py-1 rounded-full shadow-sm">
                    {dayLabel(m.created_at)}
                  </span>
                </div>
              )}
              {showName && otherName && (
                <p className="text-[11px] font-medium text-brand-ink/50 ml-1 mt-2 mb-0.5">{otherName}</p>
              )}
              <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[78%] text-sm px-3.5 py-2 rounded-2xl whitespace-pre-wrap break-words ${
                    mine ? 'text-white rounded-br-md' : 'bg-brand-surface text-brand-ink rounded-bl-md shadow-sm'
                  }`}
                  style={mine ? { backgroundColor: m.client_status === 'failed' ? '#7f2d2d' : '#2b4d3f', opacity: m.client_status === 'sending' ? 0.75 : 1 } : { border: '1px solid rgba(28,36,32,0.06)' }}
                >
                  {m.body}
                  <span className={`flex items-center justify-end gap-1 text-[10px] mt-1 ${mine ? 'text-white/60' : 'text-brand-ink/40'}`}>
                    {new Date(m.created_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}
                    {mine && (m.client_status === 'sending'
                      ? <IconClock size={12} aria-label="Sending" />
                      : m.client_status === 'failed'
                        ? <IconAlertCircle size={12} className="text-red-200" aria-label="Failed" />
                        : m.read_at
                          ? <IconChecks size={12} className="text-emerald-300" aria-label="Seen" />
                          : <IconCheck size={12} aria-label="Sent" />)}
                  </span>
                </div>
              </div>
              {m.client_status === 'sending' && <p className="text-[10px] text-brand-ink/40 text-right mr-1 mt-0.5">Sending…</p>}
              {m.client_status === 'failed' && (
                <p className="flex items-center justify-end gap-2 text-[10px] text-red-600 mr-1 mt-0.5">
                  Failed to send{m.fail_reason ? ` (${m.fail_reason})` : ''}.
                  <button type="button" onClick={() => retry(m)} className="inline-flex items-center gap-0.5 font-semibold underline"><IconRefresh size={11} /> Retry</button>
                  <button type="button" onClick={() => discard(m)} className="inline-flex items-center gap-0.5 text-brand-ink/50"><IconX size={11} /> Remove</button>
                </p>
              )}
              {mine && m.message_id === lastMineId && (
                <p className="text-[10px] text-brand-ink/40 text-right mr-1 mt-0.5">
                  {m.read_at ? `Seen ${new Date(m.read_at).toLocaleString('en-PH', { dateStyle: 'short', timeStyle: 'short' })}` : 'Sent'}
                </p>
              )}
            </div>
          );
        })}
        {otherTyping && (
          <div className="flex justify-start" role="status" aria-live="polite">
            <span className="inline-flex items-center gap-2 text-xs text-brand-ink/55 bg-brand-surface rounded-2xl rounded-bl-md px-3 py-2 shadow-sm" style={{ border: '1px solid rgba(28,36,32,0.06)' }}>
              <span className="flex gap-0.5" aria-hidden="true">
                <span className="w-1.5 h-1.5 rounded-full bg-brand-ink/40 animate-bounce [animation-delay:-0.3s]" />
                <span className="w-1.5 h-1.5 rounded-full bg-brand-ink/40 animate-bounce [animation-delay:-0.15s]" />
                <span className="w-1.5 h-1.5 rounded-full bg-brand-ink/40 animate-bounce" />
              </span>
              {otherName ? `${otherName} is typing…` : 'Typing…'}
            </span>
          </div>
        )}
        <div ref={bottomRef} />
      </div>
      {newBelow && (
        <button type="button" onClick={toLatest} className="absolute bottom-2 left-1/2 -translate-x-1/2 text-xs font-semibold px-3 py-1.5 rounded-full text-white shadow-lg" style={{ backgroundColor: '#2b4d3f' }}>
          New messages ↓
        </button>
      )}
      </div>

      <form onSubmit={send} className="flex items-end gap-2 p-3 border-t border-brand-ink/10 shrink-0">
        <textarea
          value={draft}
          onChange={(e) => { setDraft(e.target.value); sendTyping(e.target.value.trim().length > 0); }}
          onBlur={() => sendTyping(false)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) send(e);
          }}
          rows={1}
          placeholder={myRole === 'psychologist' ? 'Write a reply... (Shift+Enter for a new line)' : 'Write a message...'}
          className="flex-1 resize-none max-h-32 text-sm border border-brand-ink/15 rounded-2xl px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-brand-primary bg-brand-surface"
          aria-label="Message"
        />
        <button
          type="submit"
          disabled={!draft.trim()}
          className="interactive flex items-center gap-1.5 h-10 px-4 rounded-full text-white text-sm font-medium shrink-0 disabled:opacity-40"
          style={{ backgroundColor: '#2b4d3f' }}
        >
          <IconSend2 size={15} /> <span className="hidden sm:inline">Send</span>
        </button>
      </form>
    </div>
  );
}

export default InquiryChatPanel;
