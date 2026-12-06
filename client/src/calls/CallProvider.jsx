import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { API_URL, authHeader, getStoredUser } from '../config';
import { loadJitsi, preconnectJitsi, callConfig, JITSI_DOMAIN } from '../utils/jitsi';
import { CallContext } from './callContext';
import CallDock from './CallDock';
import IncomingCallPopup from './IncomingCallPopup';
import { showToast } from '../utils/toast';

// One call at a time, owned here (above the routes):
//  - the 8x8 (Jitsi) audio connection sits in a hidden, fixed element that is
//    never moved or unmounted while the call is on, so navigating between
//    pages does not cut the microphone or the audio;
//  - a socket joins the in-call room (who is here, mute state, in-call chat)
//    and the user's own channel (incoming-call pop-ups, ring results);
//  - the call ends only when the user presses End (confirmed), the host ends a
//    group session, or the connection really drops.
//
// call = {
//   kind: 'booking' | 'group', refId, title, subtitle, myRole ('psychologist'|'resident'|'host'|'participant'),
//   counterpart, phase: 'connecting' | 'joined' | 'ended', step, startedAt, joinedAt, endedReason, error
// }

const getJson = async (path, opts = {}) => {
  const res = await fetch(`${API_URL}${path}`, { ...opts, headers: { ...authHeader(), ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Something went wrong.'); e.status = res.status; e.data = data; throw e; }
  return data;
};

function CallProvider({ children }) {
  const [call, setCall] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [muted, setMuted] = useState(false);
  const [members, setMembers] = useState([]);       // from the in-call room
  const [jitsiCount, setJitsiCount] = useState(0);  // people actually connected to the audio
  const [speaking, setSpeaking] = useState(null);   // display name of the current speaker
  const [chat, setChat] = useState([]);
  const [unreadChat, setUnreadChat] = useState(0);
  const [ringStatus, setRingStatus] = useState(null); // caller side: ringing | accepted | declined | missed | in_call
  const [token, setToken] = useState(() => localStorage.getItem('openup_token'));
  const [lobby, setLobby] = useState([]); // group host: residents waiting to be let in
  const waiterRef = useRef(null); // resident waiting in the lobby: { refId, resolve, reject }
  const mutedRef = useRef(false);
  useEffect(() => { mutedRef.current = muted; }, [muted]);

  const apiRef = useRef(null);
  const holderRef = useRef(null);
  const socketRef = useRef(null);
  const callRef = useRef(null);
  const listeners = useRef(new Set());
  const ending = useRef(false);
  const expandedRef = useRef(false);
  useEffect(() => { callRef.current = call; }, [call]);
  useEffect(() => { expandedRef.current = expanded; if (expanded) setUnreadChat(0); }, [expanded]);

  // Once the other person is actually in the call, the ring outcome no longer matters.
  useEffect(() => { if (members.length > 1) setRingStatus(null); }, [members.length]);

  const emit = useCallback((event) => { for (const fn of listeners.current) fn(event); }, []);
  const subscribe = useCallback((fn) => { listeners.current.add(fn); return () => listeners.current.delete(fn); }, []);

  // Follow sign-in / sign-out in this tab and others.
  useEffect(() => {
    const sync = () => setToken(localStorage.getItem('openup_token'));
    const id = setInterval(sync, 2000);
    window.addEventListener('storage', sync);
    window.addEventListener('openup-signout', sync);
    return () => { clearInterval(id); window.removeEventListener('storage', sync); window.removeEventListener('openup-signout', sync); };
  }, []);

  // ---------------------------------------------------------------- socket
  const joinRoom = useCallback((c) => new Promise((resolve) => {
    const s = socketRef.current;
    if (!s || !c) return resolve(null);
    s.emit('call-room-join', { kind: c.kind, ref_id: c.refId, token: localStorage.getItem('openup_token') }, (res) => {
      if (res?.ok) { setMembers(res.members || []); setChat(res.chat || []); if (res.lobby) setLobby(res.lobby); }
      resolve(res);
    });
  }), []);

  useEffect(() => {
    if (!token) return undefined;
    const s = io(API_URL);
    socketRef.current = s;
    s.on('connect', () => {
      s.emit('join-user-channel', { token });
      const c = callRef.current;
      if (c && c.phase === 'joined') joinRoom(c); // back after a network blip
      if (c && c.phase === 'waiting') s.emit('call-lobby-request', { ref_id: c.refId, token: localStorage.getItem('openup_token') }, () => {});
    });
    // Group waiting room and host controls.
    s.on('call-lobby', ({ ref_id: refId, waiting }) => {
      const c = callRef.current;
      if (!c || c.kind !== 'group' || Number(c.refId) !== Number(refId) || c.myRole !== 'host') return;
      setLobby((prev) => {
        const fresh = (waiting || []).filter((w) => !prev.some((p) => p.user_id === w.user_id));
        if (fresh.length) showToast(`${fresh.map((w) => w.name).join(', ')} ${fresh.length > 1 ? 'are' : 'is'} waiting to join`);
        return waiting || [];
      });
    });
    s.on('call-lobby-admitted', ({ ref_id: refId }) => {
      const w = waiterRef.current;
      if (w && Number(w.refId) === Number(refId)) { waiterRef.current = null; w.resolve(); }
    });
    s.on('call-lobby-declined', ({ ref_id: refId }) => {
      const w = waiterRef.current;
      if (w && Number(w.refId) === Number(refId)) { waiterRef.current = null; w.reject(new Error("The host didn't let you in this time.")); }
    });
    s.on('call-force-mute', ({ ref_id: refId }) => {
      const c = callRef.current;
      if (!c || Number(c.refId) !== Number(refId) || c.kind !== 'group') return;
      if (!mutedRef.current) { try { apiRef.current?.executeCommand('toggleAudio'); } catch { /* */ } }
      showToast('The host muted your microphone. You can unmute when you want to speak.');
    });
    s.on('call-removed', ({ ref_id: refId }) => {
      const c = callRef.current;
      if (!c || Number(c.refId) !== Number(refId) || c.kind !== 'group') return;
      const w = waiterRef.current;
      if (w) { waiterRef.current = null; w.reject(new Error('The host removed you from this session.')); return; }
      ending.current = true;
      try { apiRef.current?.executeCommand('hangup'); } catch { /* */ }
      finish('The host removed you from this session.');
    });
    s.on('call-room-members', ({ key, members: m }) => {
      const c = callRef.current;
      if (c && key === `${c.kind}:${c.refId}`) setMembers(m);
    });
    s.on('call-chat-message', ({ key, message }) => {
      const c = callRef.current;
      if (!c || key !== `${c.kind}:${c.refId}`) return;
      setChat((prev) => {
        if (prev.some((x) => x.id === message.id)) return prev;
        const i = message.client_id ? prev.findIndex((x) => x.client_id === message.client_id && x.pending) : -1;
        if (i >= 0) { const next = [...prev]; next[i] = message; return next; }
        return [...prev, message];
      });
      const me = getStoredUser();
      if (message.user_id !== me?.user_id && !expandedRef.current) setUnreadChat((n) => n + 1);
    });
    s.on('call-ringing', (r) => emit({ type: 'ringing', ring: r }));
    s.on('call-ring-ended', (r) => emit({ type: 'ring-ended', ring: r }));
    s.on('call-ring-update', (r) => {
      const c = callRef.current;
      if (c && r.kind === c.kind && Number(r.ref_id) === Number(c.refId) && c.kind === 'booking') setRingStatus(r.status);
      emit({ type: 'ring-update', ring: r });
    });
    s.on('group-session-updated', (p) => emit({ type: 'group-updated', ...p }));
    s.on('group-participant-update', (p) => emit({ type: 'group-participant', ...p }));
    s.on('call-ended', (p) => {
      const c = callRef.current;
      if (c && c.kind === p.kind && Number(c.refId) === Number(p.ref_id)) finish('The host ended the session.');
      emit({ type: 'call-ended', ...p });
    });
    return () => { s.disconnect(); socketRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // ---------------------------------------------------------------- jitsi
  const disposeJitsi = () => { try { apiRef.current?.dispose(); } catch { /* gone */ } apiRef.current = null; };

  // Tidy up after the call (keeps a short "Call ended" note in the dock).
  const finish = useCallback((reason) => {
    const c = callRef.current;
    if (!c) return;
    const s = socketRef.current;
    s?.emit('call-room-leave', { kind: c.kind, ref_id: c.refId });
    if (c.kind === 'group' && c.myRole === 'participant' && c.phase === 'joined') {
      getJson(`/group-sessions/${c.refId}/call-presence`, { method: 'POST', body: JSON.stringify({ event: 'left' }) }).catch(() => {});
    }
    disposeJitsi();
    setMembers([]); setJitsiCount(0); setSpeaking(null); setRingStatus(null); setMuted(false); setLobby([]);
    setCall((prev) => (prev ? { ...prev, phase: 'ended', endedReason: reason || 'Call ended', endedAt: Date.now() } : prev));
    emit({ type: 'call-finished', kind: c.kind, refId: c.refId });
    setTimeout(() => {
      setCall((prev) => (prev && prev.phase === 'ended' ? null : prev));
      setChat([]); setUnreadChat(0); setExpanded(false);
    }, 6000);
  }, [emit]);

  const connect = useCallback(async (meta, getToken, afterJoin) => {
    if (callRef.current && callRef.current.phase !== 'ended') {
      const c = callRef.current;
      const same = c.kind === meta.kind && Number(c.refId) === Number(meta.refId);
      if (same && c.phase !== 'waiting') { setExpanded(true); return; }
      if (!same) throw new Error('You are already in another call. End it first.');
    }
    ending.current = false;
    setChat([]); setUnreadChat(0); setMembers([]); setRingStatus(null); setMuted(false); setSpeaking(null); setJitsiCount(0);
    setCall({ ...meta, phase: 'connecting', step: 'loading', startedAt: Date.now(), joinedAt: 0, error: '' });
    setExpanded(true);
    try {
      const [JitsiAPI, pass] = await Promise.all([loadJitsi(), getToken()]);
      setCall((c) => (c ? { ...c, step: 'connecting' } : c));
      disposeJitsi();
      const api = new JitsiAPI(JITSI_DOMAIN, {
        roomName: pass.room, jwt: pass.token, parentNode: holderRef.current, width: '100%', height: '100%',
        ...callConfig({ chat: false }),
      });
      apiRef.current = api;
      api.addListener('browserSupport', () => setCall((c) => (c ? { ...c, step: 'almost' } : c)));
      const count = () => { try { setJitsiCount(api.getNumberOfParticipants()); } catch { /* not ready */ } };
      api.addListener('videoConferenceJoined', async () => {
        setCall((c) => (c ? { ...c, phase: 'joined', joinedAt: Date.now() } : c));
        count();
        const c = callRef.current;
        await joinRoom(c);
        afterJoin?.(api);
      });
      api.addListener('participantJoined', count);
      api.addListener('participantLeft', count);
      api.addListener('audioMuteStatusChanged', ({ muted: m }) => {
        setMuted(m);
        const c = callRef.current;
        if (c) socketRef.current?.emit('call-room-state', { kind: c.kind, ref_id: c.refId, muted: m });
      });
      api.addListener('dominantSpeakerChanged', ({ id }) => {
        try {
          const p = (api.getParticipantsInfo() || []).find((x) => x.participantId === id);
          setSpeaking(p?.displayName || p?.formattedDisplayName || null);
        } catch { /* */ }
      });
      const dropped = () => { if (!ending.current) finish('The call connection ended.'); };
      api.addListener('videoConferenceLeft', dropped);
      api.addListener('readyToClose', dropped);
    } catch (e) {
      disposeJitsi();
      setCall((c) => (c ? { ...c, phase: 'ended', endedReason: e.message || 'Could not open the call.', error: e.message } : c));
      setTimeout(() => setCall((c) => (c && c.phase === 'ended' ? null : c)), 8000);
      throw e;
    }
  }, [finish, joinRoom]);

  // ---------------------------------------------------------------- actions
  const startBookingCall = useCallback(async (bookingId, info) => {
    preconnectJitsi();
    const details = info || await getJson(`/bookings/${bookingId}/call`);
    const me = getStoredUser();
    await connect(
      {
        kind: 'booking', refId: Number(bookingId),
        title: `Session with ${details.counterpart_name || (me?.role === 'psychologist' ? 'your client' : 'your psychologist')}`,
        subtitle: 'Private 1:1 counseling · audio only',
        counterpart: details.counterpart_name, myRole: details.my_role || me?.role,
      },
      () => getJson(`/jitsi-token/${bookingId}`),
      (api) => {
        // First one in rings the other person (Join / Decline pop-up).
        if (api.getNumberOfParticipants() <= 1) {
          setRingStatus('ringing');
          getJson('/calls/ring', { method: 'POST', body: JSON.stringify({ kind: 'booking', ref_id: Number(bookingId) }) })
            .then((r) => setRingStatus(r.status === 'in_call' ? 'in_call' : (r.ring?.status || 'ringing')))
            .catch(() => setRingStatus(null));
        }
      },
    );
  }, [connect]);

  const joinGroupCall = useCallback(async (groupId) => {
    preconnectJitsi();
    const g = await getJson(`/group-sessions/${groupId}`);
    if (g.is_host && !g.live) await getJson(`/group-sessions/${groupId}/start`, { method: 'POST' });
    // Residents wait in the lobby until the host lets them in.
    if (!g.is_host) {
      const cur = callRef.current;
      if (cur && cur.phase !== 'ended' && !(cur.kind === 'group' && Number(cur.refId) === Number(groupId))) throw new Error('You are already in another call. End it first.');
      if (cur && cur.phase !== 'ended') { setExpanded(true); return; }
      setChat([]); setMembers([]); setLobby([]);
      setCall({ kind: 'group', refId: Number(groupId), title: g.topic, subtitle: `Group session · hosted by ${g.host?.name || 'your psychologist'}`, myRole: 'participant', counterpart: g.host?.name, maxParticipants: g.max_participants, phase: 'waiting', startedAt: Date.now(), joinedAt: 0, error: '' });
      setExpanded(true);
      const leave = (reason) => {
        setCall((c) => (c ? { ...c, phase: 'ended', endedReason: reason, endedAt: Date.now() } : c));
        setTimeout(() => setCall((c) => (c && c.phase === 'ended' ? null : c)), 6000);
      };
      try {
        const res = await new Promise((resolve) => socketRef.current?.emit('call-lobby-request', { ref_id: Number(groupId), token: localStorage.getItem('openup_token') }, resolve) ?? resolve({ error: 'Not connected. Try again.' }));
        if (res?.error) throw new Error(res.error);
        if (!res?.admitted) await new Promise((resolve, reject) => { waiterRef.current = { refId: Number(groupId), resolve, reject }; });
      } catch (e) {
        waiterRef.current = null;
        if (e.message !== 'cancelled') leave(e.message || 'Could not join.');
        return;
      }
    }
    await connect(
      {
        kind: 'group', refId: Number(groupId), title: g.topic, subtitle: `Group session · hosted by ${g.host?.name || 'your psychologist'}`,
        myRole: g.is_host ? 'host' : 'participant', counterpart: g.host?.name, maxParticipants: g.max_participants,
      },
      () => getJson(`/group-session-token/${groupId}`),
      () => {
        if (!g.is_host) getJson(`/group-sessions/${groupId}/call-presence`, { method: 'POST', body: JSON.stringify({ event: 'joined' }) }).catch(() => {});
      },
    );
  }, [connect]);

  // End: leave the call (and, for a group host who chooses it, end it for everyone).
  const endCall = useCallback(async ({ forEveryone = false } = {}) => {
    const c = callRef.current;
    if (!c) return;
    if (c.phase === 'waiting') { // cancel the request to join
      socketRef.current?.emit('call-lobby-cancel', { ref_id: c.refId });
      const w = waiterRef.current; waiterRef.current = null; w?.reject(new Error('cancelled'));
      setCall(null); setExpanded(false);
      return;
    }
    ending.current = true;
    if (c.kind === 'group' && c.myRole === 'host' && forEveryone) {
      await getJson(`/group-sessions/${c.refId}/end`, { method: 'POST' }).catch(() => {});
    }
    try { apiRef.current?.executeCommand('hangup'); } catch { /* */ }
    finish(forEveryone ? 'You ended the session for everyone.' : 'You left the call.');
  }, [finish]);

  const toggleMute = useCallback(() => { try { apiRef.current?.executeCommand('toggleAudio'); } catch { /* */ } }, []);
  const muteEveryone = useCallback(() => { try { apiRef.current?.executeCommand('muteEveryone', 'audio'); } catch { /* */ } }, []);
  const removeParticipant = useCallback((name) => {
    const api = apiRef.current;
    if (!api) return false;
    try {
      const p = (api.getParticipantsInfo() || []).find((x) => (x.displayName || x.formattedDisplayName) === name);
      if (!p) return false;
      api.executeCommand('kickParticipant', p.participantId);
      return true;
    } catch { return false; }
  }, []);
  // Group host: admit/decline someone waiting, mute or remove a participant.
  const hostEmit = (event, payload) => new Promise((resolve) => {
    const c = callRef.current;
    if (!c || c.kind !== 'group' || !socketRef.current) return resolve({ error: 'Not in a group call.' });
    socketRef.current.emit(event, { ref_id: c.refId, ...payload }, (r) => resolve(r || {}));
  });
  const admit = useCallback((userId, yes = true) => hostEmit('call-lobby-decide', { user_id: userId, admit: yes }), []);
  const hostMute = useCallback((userId) => hostEmit('call-host-mute', { user_id: userId }), []);
  const hostRemove = useCallback(async (userId, name) => {
    const r = await hostEmit('call-host-remove', { user_id: userId });
    if (!r.error && name) removeParticipant(name); // also drop them from the audio right away
    return r;
  }, [removeParticipant]);
  const ringAgain = useCallback(() => {
    const c = callRef.current;
    if (!c || c.kind !== 'booking') return;
    setRingStatus('ringing');
    getJson('/calls/ring', { method: 'POST', body: JSON.stringify({ kind: 'booking', ref_id: c.refId }) })
      .then((r) => setRingStatus(r.status === 'in_call' ? 'in_call' : (r.ring?.status || 'ringing')))
      .catch(() => setRingStatus(null));
  }, []);

  const sendChat = useCallback((body) => new Promise((resolve) => {
    const c = callRef.current;
    const s = socketRef.current;
    const text = String(body || '').trim();
    if (!c || !s || !text) return resolve({ error: 'Not in a call' });
    const me = getStoredUser();
    const clientId = `c${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
    setChat((prev) => [...prev, { id: clientId, client_id: clientId, pending: true, user_id: me?.user_id, name: me?.name, role: c.myRole, body: text, at: new Date().toISOString() }]);
    s.emit('call-chat', { kind: c.kind, ref_id: c.refId, body: text, client_id: clientId }, (res) => {
      if (res?.error) setChat((prev) => prev.map((m) => (m.client_id === clientId ? { ...m, pending: false, failed: true } : m)));
      resolve(res);
    });
  }), []);

  // Leaving the site mid-call: ask first. Signing out: end the call.
  useEffect(() => {
    const active = call && call.phase !== 'ended';
    if (!active) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [call]);
  useEffect(() => {
    if (!token && callRef.current && callRef.current.phase !== 'ended') { ending.current = true; try { apiRef.current?.executeCommand('hangup'); } catch { /* */ } finish('Signed out.'); }
  }, [token, finish]);

  const value = useMemo(() => ({
    available: Boolean(token), call, expanded, setExpanded, muted, members, jitsiCount, speaking, chat, unreadChat, ringStatus, lobby,
    startBookingCall, joinGroupCall, endCall, toggleMute, muteEveryone, removeParticipant, admit, hostMute, hostRemove, ringAgain, sendChat, subscribe,
  }), [token, call, expanded, muted, members, jitsiCount, speaking, chat, unreadChat, ringStatus, lobby,
    startBookingCall, joinGroupCall, endCall, toggleMute, muteEveryone, removeParticipant, admit, hostMute, hostRemove, ringAgain, sendChat, subscribe]);

  return (
    <CallContext.Provider value={value}>
      {children}
      {/* The audio connection. Never moved while the call is on. */}
      <div aria-hidden="true" className="fixed bottom-0 left-0 w-px h-px overflow-hidden opacity-0 pointer-events-none" style={{ zIndex: -1 }}>
        <div ref={holderRef} style={{ width: 320, height: 240 }} />
      </div>
      {token && <IncomingCallPopup />}
      {call && <CallDock />}
    </CallContext.Provider>
  );
}

export default CallProvider;
