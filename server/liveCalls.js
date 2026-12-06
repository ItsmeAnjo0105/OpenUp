// Live calls: incoming-call ringing (1:1 sessions and group sessions), the
// in-call room (who is here, mute state, in-call chat) and group session audio
// calls (start, Join/Decline, attendance, end).
//
// Rings and in-call chat live in memory only:
//  - a ring lasts RING_MS; unanswered it becomes "missed" (a notification is saved);
//  - in-call chat is NOT the conversation history: it is only shown to people in
//    the call, and is dropped a few minutes after the call room empties.
// What happened is still recorded in the database: Call_Log (each ring and its
// outcome) and, for group sessions, each participant's status and join/leave times.

const RING_MS = 45 * 1000;            // 1:1 ring timeout
const GROUP_RING_MS = 60 * 1000;      // group invitation pop-up timeout
const ROOM_GRACE_MS = 3 * 60 * 1000;  // keep in-call chat this long after everyone left (reconnects)
const MAX_CHAT = 300;
const isMissingSchema = (e) => /does not exist|schema cache|Could not find|column/i.test(e?.message || '');

function createLiveCalls({
  supabase, app, io, jwt, requireAuth, requireRole, loadCallContext, getOwnPsychologistId, sendNotifications, photoUrl,
}) {
  // ---------------------------------------------------------------------------
  // In-call rooms
  // ---------------------------------------------------------------------------
  const rooms = new Map(); // key -> { members: Map(userId -> member), chat: [], emptyTimer }
  const keyOf = (kind, refId) => `${kind}:${Number(refId)}`;
  const roomName = (key) => `call:${key}`;
  const memberList = (room) => [...room.members.values()].map(({ sockets, ...m }) => m);
  const inRoom = (kind, refId, userId) => Boolean(rooms.get(keyOf(kind, refId))?.members.has(Number(userId)));
  const broadcastMembers = (key) => {
    const room = rooms.get(key);
    if (room) io.to(roomName(key)).emit('call-room-members', { key, members: memberList(room) });
  };

  async function loadGroup(refId) {
    const { data } = await supabase.from('Group_Session')
      .select('*, Psychologist(user_id, profile_photo_url, User(name)), Group_Session_Participant(*)')
      .eq('group_session_id', Number(refId)).maybeSingle();
    return data;
  }

  // Who may be in this call, and as what.
  async function authorize(kind, refId, user) {
    if (kind === 'booking') {
      const ctx = await loadCallContext(refId, user);
      if (ctx.error) return { error: ctx.error };
      if (ctx.state !== 'open') return { error: 'This call is not open right now.' };
      return { role: ctx.isPsychologist ? 'psychologist' : 'resident', ctx };
    }
    if (kind === 'group') {
      const gs = await loadGroup(refId);
      if (!gs) return { error: 'Group session not found' };
      const isHost = gs.Psychologist?.user_id === user.user_id;
      const part = (gs.Group_Session_Participant || []).find((p) => p.resident_id === user.user_id);
      if (!isHost && !part) return { error: 'Only the host and registered residents can join this session.' };
      if (gs.status !== 'scheduled' || gs.ended_at) return { error: 'This group session has ended.' };
      return { role: isHost ? 'host' : 'participant', gs, part };
    }
    return { error: 'Unknown call' };
  }

  const verify = (token) => { try { return jwt.verify(token, process.env.JWT_SECRET); } catch { return null; } };

  // ---------------------------------------------------------------------------
  // Group waiting room: a resident asks to join, the host admits or declines.
  // The host can also mute or remove a participant; a removed resident can't
  // rejoin this session (no new call token, no call room).
  // ---------------------------------------------------------------------------
  const lobbies = new Map(); // groupId -> { waiting: Map(uid -> { user_id, name, at }), admitted: Set, removed: Set }
  const lobbyOf = (gid) => {
    const k = Number(gid);
    if (!lobbies.has(k)) lobbies.set(k, { waiting: new Map(), admitted: new Set(), removed: new Set() });
    return lobbies.get(k);
  };
  const waitingList = (gid) => [...lobbyOf(gid).waiting.values()];
  const tellHost = async (gid, gs) => {
    const g = gs || await loadGroup(gid);
    const hostId = g?.Psychologist?.user_id;
    if (hostId) io.to(`user-${hostId}`).emit('call-lobby', { ref_id: Number(gid), waiting: waitingList(gid) });
  };
  // 'admitted' | 'waiting' | 'removed' | 'none' (used by the group call token too)
  function groupGate(gid, uid) {
    const l = lobbies.get(Number(gid));
    if (!l) return 'none';
    if (l.removed.has(Number(uid))) return 'removed';
    if (l.admitted.has(Number(uid))) return 'admitted';
    return l.waiting.has(Number(uid)) ? 'waiting' : 'none';
  }
  // Is this socket's user the host of the group session?
  async function asHost(socket, refId) {
    const u = socket.data.lobbyUser || socket.data.callUser;
    if (!u) return null;
    const auth = await authorize('group', refId, u).catch(() => ({ error: true }));
    return auth.role === 'host' ? auth : null;
  }

  io.on('connection', (socket) => {
    socket.data.callRooms = new Set();

    socket.on('call-room-join', async ({ kind, ref_id: refId, token } = {}, ack = () => {}) => {
      const user = verify(token);
      if (!user) return ack({ error: 'Invalid session' });
      const auth = await authorize(kind, refId, user).catch((e) => ({ error: e.message }));
      if (auth.error) return ack({ error: auth.error });
      if (kind === 'group' && auth.role === 'participant') {
        const gate = groupGate(refId, user.user_id);
        if (gate === 'removed') return ack({ error: 'The host removed you from this session.' });
        if (gate !== 'admitted') return ack({ error: 'Waiting for the host to let you in.' });
      }
      const key = keyOf(kind, refId);
      let room = rooms.get(key);
      if (!room) { room = { members: new Map(), chat: [], emptyTimer: null }; rooms.set(key, room); }
      clearTimeout(room.emptyTimer); room.emptyTimer = null;
      const uid = Number(user.user_id);
      const m = room.members.get(uid) || { user_id: uid, name: user.name || 'Participant', role: auth.role, muted: false, joined_at: new Date().toISOString(), sockets: new Set() };
      m.sockets.add(socket.id);
      room.members.set(uid, m);
      socket.join(roomName(key));
      socket.data.callRooms.add(key);
      socket.data.callUser = { user_id: uid, name: user.name, role: user.role };
      ack({ ok: true, key, role: auth.role, members: memberList(room), chat: room.chat, ...(kind === 'group' && auth.role === 'host' ? { lobby: waitingList(refId) } : {}) });
      broadcastMembers(key);
      // Someone the callee was being rung for has now joined: that ring is answered.
      for (const r of rings.values()) {
        if (r.status === 'ringing' && r.calleeId === uid && keyOf(r.kind, r.refId) === key) settleRing(r, 'accepted');
      }
      return undefined;
    });

    const leaveRoom = (key) => {
      const room = rooms.get(key);
      socket.leave(roomName(key));
      socket.data.callRooms.delete(key);
      if (!room) return;
      for (const [uid, m] of room.members) {
        m.sockets.delete(socket.id);
        if (m.sockets.size === 0) {
          room.members.delete(uid);
          // The caller hung up while still ringing the other person: stop the ring.
          for (const r of rings.values()) {
            if (r.status === 'ringing' && r.callerId === uid && keyOf(r.kind, r.refId) === key && r.kind === 'booking') settleRing(r, 'ended');
          }
        }
      }
      if (room.members.size === 0) {
        room.emptyTimer = setTimeout(() => { if (rooms.get(key)?.members.size === 0) rooms.delete(key); }, ROOM_GRACE_MS);
      }
      broadcastMembers(key);
    };

    socket.on('call-room-leave', ({ kind, ref_id: refId } = {}) => leaveRoom(keyOf(kind, refId)));

    socket.on('call-room-state', ({ kind, ref_id: refId, muted } = {}) => {
      const key = keyOf(kind, refId);
      const room = rooms.get(key);
      const uid = socket.data.callUser?.user_id;
      const m = room?.members.get(uid);
      if (!m || !m.sockets.has(socket.id)) return;
      m.muted = Boolean(muted);
      broadcastMembers(key);
    });

    socket.on('call-chat', ({ kind, ref_id: refId, body, client_id: clientId } = {}, ack = () => {}) => {
      const key = keyOf(kind, refId);
      const room = rooms.get(key);
      const uid = socket.data.callUser?.user_id;
      const m = room?.members.get(uid);
      if (!m || !m.sockets.has(socket.id)) return ack({ error: 'Join the call to send messages.' });
      const text = String(body || '').trim().slice(0, 1000);
      if (!text) return ack({ error: 'Empty message' });
      const msg = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, client_id: clientId || null, user_id: uid, name: m.name, role: m.role, body: text, at: new Date().toISOString() };
      room.chat.push(msg);
      if (room.chat.length > MAX_CHAT) room.chat.splice(0, room.chat.length - MAX_CHAT);
      io.to(roomName(key)).emit('call-chat-message', { key, message: msg });
      return ack({ ok: true, message: msg });
    });

    // Resident: "let me in". Already admitted -> straight in.
    socket.on('call-lobby-request', async ({ ref_id: refId, token } = {}, ack = () => {}) => {
      const user = verify(token);
      if (!user) return ack({ error: 'Invalid session' });
      const auth = await authorize('group', refId, user).catch((e) => ({ error: e.message }));
      if (auth.error) return ack({ error: auth.error });
      if (auth.role === 'host') return ack({ admitted: true });
      if (!auth.gs.started_at) return ack({ error: "The host hasn't started this session yet. You'll get a call pop-up when they do." });
      const l = lobbyOf(refId); const uid = Number(user.user_id);
      if (l.removed.has(uid)) return ack({ error: 'The host removed you from this session.' });
      if (l.admitted.has(uid)) return ack({ admitted: true });
      socket.data.lobbyUser = { user_id: uid, name: user.name, role: user.role };
      if (!l.waiting.has(uid)) l.waiting.set(uid, { user_id: uid, name: user.name || 'Participant', at: new Date().toISOString() });
      ack({ waiting: true });
      await tellHost(refId, auth.gs);
      return undefined;
    });
    socket.on('call-lobby-cancel', async ({ ref_id: refId } = {}) => {
      const uid = Number(socket.data.lobbyUser?.user_id);
      if (!uid || !lobbyOf(refId).waiting.delete(uid)) return;
      await tellHost(refId);
    });
    // Host: admit / decline someone waiting.
    socket.on('call-lobby-decide', async ({ ref_id: refId, user_id: target, admit } = {}, ack = () => {}) => {
      const host = await asHost(socket, refId);
      if (!host) return ack({ error: 'Only the host can do that.' });
      const l = lobbyOf(refId); const uid = Number(target);
      if (!l.waiting.has(uid)) return ack({ error: 'They are no longer waiting.' });
      l.waiting.delete(uid);
      if (admit) { l.admitted.add(uid); l.removed.delete(uid); io.to(`user-${uid}`).emit('call-lobby-admitted', { ref_id: Number(refId) }); }
      else io.to(`user-${uid}`).emit('call-lobby-declined', { ref_id: Number(refId) });
      ack({ ok: true });
      await tellHost(refId, host.gs);
      return undefined;
    });
    // Host: mute one participant (they can unmute themselves later).
    socket.on('call-host-mute', async ({ ref_id: refId, user_id: target } = {}, ack = () => {}) => {
      const host = await asHost(socket, refId);
      if (!host) return ack({ error: 'Only the host can do that.' });
      io.to(`user-${Number(target)}`).emit('call-force-mute', { kind: 'group', ref_id: Number(refId) });
      return ack({ ok: true });
    });
    // Host: remove a participant from this session (they can't rejoin it).
    socket.on('call-host-remove', async ({ ref_id: refId, user_id: target } = {}, ack = () => {}) => {
      const host = await asHost(socket, refId);
      if (!host) return ack({ error: 'Only the host can do that.' });
      const uid = Number(target);
      if (uid === Number(host.gs.Psychologist?.user_id)) return ack({ error: 'You cannot remove yourself.' });
      const l = lobbyOf(refId);
      l.admitted.delete(uid); l.waiting.delete(uid); l.removed.add(uid);
      io.to(`user-${uid}`).emit('call-removed', { kind: 'group', ref_id: Number(refId) });
      const key = keyOf('group', refId); const room = rooms.get(key);
      if (room?.members.delete(uid)) broadcastMembers(key);
      ack({ ok: true });
      await tellHost(refId, host.gs);
      return undefined;
    });

    socket.on('disconnect', () => {
      for (const key of [...socket.data.callRooms]) leaveRoom(key);
      // Left while still waiting to be let in.
      const uid = Number(socket.data.lobbyUser?.user_id);
      if (uid) for (const [gid, l] of lobbies) if (l.waiting.delete(uid)) tellHost(gid).catch(() => {});
    });
  });

  // ---------------------------------------------------------------------------
  // Ringing
  // ---------------------------------------------------------------------------
  const rings = new Map(); // ringId -> ring
  let ringSeq = 0;
  const publicRing = (r) => ({
    ring_id: r.ringId, kind: r.kind, ref_id: r.refId, status: r.status, title: r.title, schedule: r.schedule,
    caller_name: r.callerName, caller_role: r.callerRole, caller_photo: r.callerPhoto, expires_at: new Date(r.expiresAt).toISOString(),
  });

  async function logInsert(row) {
    const { data, error } = await supabase.from('Call_Log').insert([row]).select('call_id').maybeSingle();
    if (error && !isMissingSchema(error)) console.warn('[calls] log failed:', error.message);
    return data?.call_id || null;
  }
  async function logUpdate(id, patch) {
    if (!id) return;
    const { error } = await supabase.from('Call_Log').update(patch).eq('call_id', id);
    if (error && !isMissingSchema(error)) console.warn('[calls] log update failed:', error.message);
  }

  function settleRing(r, status) {
    if (r.status !== 'ringing') return;
    r.status = status;
    clearTimeout(r.timer);
    const now = new Date().toISOString();
    const payload = publicRing(r);
    // The callee's pop-up closes on every device; the caller sees the outcome.
    io.to(`user-${r.calleeId}`).emit('call-ring-ended', payload);
    io.to(`user-${r.callerId}`).emit('call-ring-update', { ...payload, callee_id: r.calleeId, callee_name: r.calleeName });
    logUpdate(r.logId, { status, ...(status === 'accepted' ? { answered_at: now } : { ended_at: now }) });
    if (status === 'missed') {
      sendNotifications([{
        user_id: r.calleeId, type: 'system', read: false, topic: 'appointments', category: 'action_required', priority: 'high',
        title: r.kind === 'group' ? 'Missed group session call' : 'Missed call',
        body: r.kind === 'group'
          ? `${r.callerName} started “${r.title}”. You can still join while the session is active.`
          : `${r.callerName} called you for your counseling session. You can still join from the session page while the call is open.`,
        link: r.kind === 'group' ? `/group-session/${r.refId}` : `/session/${r.refId}`,
      }]).catch(() => {});
      if (r.kind === 'group') markParticipant(r.refId, r.calleeId, { invite_status: 'missed' }, ['invited', 'accepted']).catch(() => {});
    }
    // Forget settled rings after a while.
    setTimeout(() => rings.delete(r.ringId), 10 * 60 * 1000).unref?.();
  }

  async function ring({ kind, refId, caller, calleeId, calleeName, title, schedule, callerPhoto, ttl }) {
    // One live ring per person per call (no duplicate pop-ups).
    for (const r of rings.values()) {
      if (r.status === 'ringing' && r.kind === kind && r.refId === Number(refId) && r.calleeId === Number(calleeId)) return r;
    }
    ringSeq += 1;
    const r = {
      ringId: `${Date.now().toString(36)}${ringSeq}`, kind, refId: Number(refId), status: 'ringing', title, schedule,
      callerId: Number(caller.user_id), callerName: caller.name || 'OpenUp', callerRole: caller.role, callerPhoto: callerPhoto || null,
      calleeId: Number(calleeId), calleeName: calleeName || null, expiresAt: Date.now() + ttl, logId: null,
    };
    rings.set(r.ringId, r);
    r.timer = setTimeout(() => settleRing(r, 'missed'), ttl);
    r.logId = await logInsert({ kind, ref_id: r.refId, caller_id: r.callerId, callee_id: r.calleeId, status: 'ringing' });
    io.to(`user-${r.calleeId}`).emit('call-ringing', publicRing(r));
    return r;
  }

  async function psychPhotoForUser(userId) {
    const { data } = await supabase.from('Psychologist').select('profile_photo_url').eq('user_id', userId).maybeSingle();
    return data?.profile_photo_url ? photoUrl(data.profile_photo_url) : null;
  }

  // Ring the other person in a 1:1 session (called by whoever joins first).
  async function ringBooking(bookingId, user) {
    const ctx = await loadCallContext(bookingId, user);
    if (ctx.error) return { status: ctx.status, body: { error: ctx.error } };
    if (ctx.state !== 'open') return { status: 409, body: { error: 'The call is not open right now.', ...ctx.info } };
    const calleeId = ctx.isPsychologist ? ctx.booking.resident_id : ctx.booking.Psychologist?.user_id;
    if (!calleeId) return { status: 404, body: { error: 'No one to call' } };
    if (inRoom('booking', bookingId, calleeId)) return { status: 200, body: { status: 'in_call' } };
    const r = await ring({
      kind: 'booking', refId: bookingId, caller: user, calleeId, calleeName: ctx.info.counterpart_name,
      title: 'Counseling session', schedule: ctx.booking.schedule, ttl: RING_MS,
      callerPhoto: ctx.isPsychologist ? await psychPhotoForUser(user.user_id) : null,
    });
    return { status: 200, body: { status: r.status, ring: publicRing(r) } };
  }

  // Older clients call this; it now rings with Join/Decline.
  app.post('/bookings/:id/start-call', requireAuth, async (req, res) => {
    const out = await ringBooking(Number(req.params.id), req.user);
    res.status(out.status).json({ started: out.status === 200, ...out.body });
  });
  app.post('/calls/ring', requireAuth, async (req, res) => {
    if (req.body?.kind !== 'booking') return res.status(400).json({ error: 'Use “Start group session” for group calls.' });
    const out = await ringBooking(Number(req.body.ref_id), req.user);
    return res.status(out.status).json(out.body);
  });

  // The callee answers from the pop-up.
  app.post('/calls/rings/:ringId/respond', requireAuth, async (req, res) => {
    const r = rings.get(req.params.ringId);
    if (!r || r.calleeId !== req.user.user_id) return res.status(404).json({ error: 'This call is no longer ringing.' });
    if (r.status !== 'ringing') return res.json({ status: r.status });
    const accept = req.body?.accept === true;
    settleRing(r, accept ? 'accepted' : 'declined');
    if (r.kind === 'group') {
      await markParticipant(r.refId, r.calleeId, { invite_status: accept ? 'accepted' : 'declined', responded_at: new Date().toISOString() }, ['invited', 'missed', 'accepted', 'declined']).catch(() => {});
      emitGroupUpdate(r.refId);
    }
    return res.json({ status: r.status, ring: publicRing(r) });
  });

  // Rings still waiting for me (to show the pop-up again after a page reload).
  app.get('/calls/rings/mine', requireAuth, (req, res) => {
    res.json([...rings.values()].filter((r) => r.status === 'ringing' && r.calleeId === req.user.user_id).map(publicRing));
  });

  // Who is in a call room right now (for the session / group pages).
  app.get('/calls/room/:kind/:refId', requireAuth, async (req, res) => {
    const auth = await authorize(req.params.kind, req.params.refId, req.user).catch((e) => ({ error: e.message }));
    if (auth.error) return res.status(403).json({ error: auth.error });
    const room = rooms.get(keyOf(req.params.kind, req.params.refId));
    return res.json({ members: room ? memberList(room) : [] });
  });

  // ---------------------------------------------------------------------------
  // Group session calls
  // ---------------------------------------------------------------------------
  async function markParticipant(groupId, residentId, patch, onlyFrom) {
    let q = supabase.from('Group_Session_Participant').update(patch).eq('group_session_id', Number(groupId)).eq('resident_id', Number(residentId));
    if (onlyFrom) q = q.in('invite_status', onlyFrom);
    const { error } = await q;
    if (error && !isMissingSchema(error)) throw error;
    return !error;
  }
  async function emitGroupUpdate(groupId) {
    const { data } = await supabase.from('Group_Session').select('group_session_id, Psychologist(user_id), Group_Session_Participant(resident_id)').eq('group_session_id', Number(groupId)).maybeSingle();
    if (!data) return;
    const ids = [data.Psychologist?.user_id, ...(data.Group_Session_Participant || []).map((p) => p.resident_id)].filter(Boolean);
    for (const id of ids) io.to(`user-${id}`).emit('group-session-updated', { group_session_id: Number(groupId) });
  }
  const endOf = (gs) => new Date(new Date(gs.schedule).getTime() + (gs.duration_minutes || 90) * 60000).toISOString();
  const roomOpen = (gs, now = Date.now()) => {
    const t = new Date(gs.schedule).getTime();
    return now >= t - 15 * 60000 && now <= t + 3 * 3600000;
  };

  async function ownedGroup(req, res) {
    const gs = await loadGroup(req.params.id);
    if (!gs) { res.status(404).json({ error: 'Group session not found' }); return null; }
    if (gs.Psychologist?.user_id !== req.user.user_id) { res.status(403).json({ error: 'Only the host can do this.' }); return null; }
    return gs;
  }

  // Host starts the group audio call: every registered resident is rung.
  app.post('/group-sessions/:id/start', requireAuth, requireRole('psychologist'), async (req, res) => {
    const gs = await ownedGroup(req, res); if (!gs) return undefined;
    if (gs.status !== 'scheduled') return res.status(409).json({ error: 'This session is no longer scheduled.' });
    if (gs.session_type === 'face_to_face') return res.status(409).json({ error: 'This is a face-to-face session.' });
    if (!roomOpen(gs)) return res.status(409).json({ error: 'You can start the session from 15 minutes before its scheduled time.' });
    const now = new Date().toISOString();
    const { error } = await supabase.from('Group_Session').update({ started_at: gs.started_at || now, ended_at: null }).eq('group_session_id', gs.group_session_id);
    if (error && isMissingSchema(error)) return res.status(503).json({ error: 'Group calls need the db/live_calls.sql migration. Please run it in Supabase.' });
    if (error) return res.status(500).json({ error: error.message });
    const parts = gs.Group_Session_Participant || [];
    const host = { user_id: req.user.user_id, name: gs.Psychologist?.User?.name || req.user.name, role: 'psychologist' };
    const photo = gs.Psychologist?.profile_photo_url ? photoUrl(gs.Psychologist.profile_photo_url) : null;
    let rung = 0;
    for (const p of parts) {
      if (p.invite_status === 'joined' || inRoom('group', gs.group_session_id, p.resident_id)) continue;
      if (p.invite_status !== 'declined') await markParticipant(gs.group_session_id, p.resident_id, { invite_status: 'invited' }, null).catch(() => {});
      await ring({ kind: 'group', refId: gs.group_session_id, caller: host, calleeId: p.resident_id, title: gs.topic, schedule: gs.schedule, ttl: GROUP_RING_MS, callerPhoto: photo });
      rung += 1;
    }
    if (parts.length) {
      await sendNotifications(parts.map((p) => ({
        user_id: p.resident_id, type: 'system', read: false, topic: 'appointments', category: 'action_required', priority: 'high',
        title: 'Group session started', body: `${host.name} started “${gs.topic}”. Join now from Group Sessions.`, link: `/group-session/${gs.group_session_id}`,
        dedupe_key: `group-start:${gs.group_session_id}:${(gs.started_at || now).slice(0, 16)}`,
      }))).catch(() => {});
    }
    emitGroupUpdate(gs.group_session_id);
    return res.json({ started: true, rung, started_at: gs.started_at || now });
  });

  // Resident's answer to the invitation (also used without a live pop-up).
  app.post('/group-sessions/:id/respond', requireAuth, requireRole('resident'), async (req, res) => {
    const gs = await loadGroup(req.params.id);
    const part = gs && (gs.Group_Session_Participant || []).find((p) => p.resident_id === req.user.user_id);
    if (!part) return res.status(404).json({ error: 'You are not registered for this session.' });
    const accept = req.body?.accept === true;
    if (part.invite_status !== 'joined') {
      const ok = await markParticipant(gs.group_session_id, req.user.user_id, { invite_status: accept ? 'accepted' : 'declined', responded_at: new Date().toISOString() }, null).catch(() => false);
      if (!ok) return res.status(503).json({ error: 'Group calls need the db/live_calls.sql migration.' });
    }
    for (const r of rings.values()) if (r.status === 'ringing' && r.kind === 'group' && r.refId === gs.group_session_id && r.calleeId === req.user.user_id) settleRing(r, accept ? 'accepted' : 'declined');
    if (!accept && gs.Psychologist?.user_id) {
      io.to(`user-${gs.Psychologist.user_id}`).emit('group-participant-update', { group_session_id: gs.group_session_id, name: req.user.name, status: 'declined' });
    }
    emitGroupUpdate(gs.group_session_id);
    return res.json({ status: accept ? 'accepted' : 'declined' });
  });

  // The resident's browser reports entering / leaving the group call (attendance).
  const lastJoin = new Map(); // `${groupId}:${userId}` -> ms
  app.post('/group-sessions/:id/call-presence', requireAuth, requireRole('resident'), async (req, res) => {
    const gs = await loadGroup(req.params.id);
    const part = gs && (gs.Group_Session_Participant || []).find((p) => p.resident_id === req.user.user_id);
    if (!part) return res.status(404).json({ error: 'You are not registered for this session.' });
    const now = new Date();
    const k = `${gs.group_session_id}:${req.user.user_id}`;
    if (req.body?.event === 'joined') {
      lastJoin.set(k, now.getTime());
      await markParticipant(gs.group_session_id, req.user.user_id, {
        invite_status: 'joined', call_joined_at: part.call_joined_at || now.toISOString(), attended: true, attendance_marked_at: now.toISOString(),
      }, null).catch(() => {});
      if (gs.Psychologist?.user_id) io.to(`user-${gs.Psychologist.user_id}`).emit('group-participant-update', { group_session_id: gs.group_session_id, name: req.user.name, status: 'joined' });
    } else if (req.body?.event === 'left') {
      const since = lastJoin.get(k); lastJoin.delete(k);
      const add = since ? Math.round((now.getTime() - since) / 1000) : 0;
      await markParticipant(gs.group_session_id, req.user.user_id, { call_left_at: now.toISOString(), call_seconds: (part.call_seconds || 0) + add }, null).catch(() => {});
      if (gs.Psychologist?.user_id) io.to(`user-${gs.Psychologist.user_id}`).emit('group-participant-update', { group_session_id: gs.group_session_id, name: req.user.name, status: 'left' });
    } else return res.status(400).json({ error: 'event must be joined or left' });
    emitGroupUpdate(gs.group_session_id);
    return res.json({ ok: true });
  });

  // Host ends the session for everyone.
  app.post('/group-sessions/:id/end', requireAuth, requireRole('psychologist'), async (req, res) => {
    const gs = await ownedGroup(req, res); if (!gs) return undefined;
    const now = new Date().toISOString();
    const { error } = await supabase.from('Group_Session').update({ ended_at: now, status: 'completed', completed_at: now }).eq('group_session_id', gs.group_session_id);
    if (error && !isMissingSchema(error)) return res.status(500).json({ error: error.message });
    if (error) await supabase.from('Group_Session').update({ status: 'completed', completed_at: now }).eq('group_session_id', gs.group_session_id);
    for (const p of gs.Group_Session_Participant || []) {
      if (['invited', 'accepted'].includes(p.invite_status)) await markParticipant(gs.group_session_id, p.resident_id, { invite_status: 'missed', attended: p.attended ?? false }, null).catch(() => {});
      else if (p.attended == null) await supabase.from('Group_Session_Participant').update({ attended: p.invite_status === 'joined', attendance_marked_at: now }).eq('participant_id', p.participant_id);
      const k = `${gs.group_session_id}:${p.resident_id}`;
      if (lastJoin.has(k)) {
        const add = Math.round((Date.now() - lastJoin.get(k)) / 1000); lastJoin.delete(k);
        await markParticipant(gs.group_session_id, p.resident_id, { call_left_at: now, call_seconds: (p.call_seconds || 0) + add }, null).catch(() => {});
      }
    }
    for (const r of rings.values()) if (r.status === 'ringing' && r.kind === 'group' && r.refId === gs.group_session_id) settleRing(r, 'ended');
    const key = keyOf('group', gs.group_session_id);
    io.to(roomName(key)).emit('call-ended', { kind: 'group', ref_id: gs.group_session_id, by: 'host' });
    for (const p of gs.Group_Session_Participant || []) io.to(`user-${p.resident_id}`).emit('call-ended', { kind: 'group', ref_id: gs.group_session_id, by: 'host' });
    emitGroupUpdate(gs.group_session_id);
    return res.json({ ended: true });
  });

  // Session details for a registered resident or the host. Only the host sees
  // who the other participants are; residents see counts.
  app.get('/group-sessions/:id', requireAuth, async (req, res) => {
    const gs = await loadGroup(req.params.id);
    if (!gs) return res.status(404).json({ error: 'Group session not found' });
    const isHost = gs.Psychologist?.user_id === req.user.user_id;
    const parts = gs.Group_Session_Participant || [];
    const mine = parts.find((p) => p.resident_id === req.user.user_id);
    if (!isHost && !mine && req.user.role !== 'admin') return res.status(403).json({ error: 'Register for this session to see its details.' });
    const room = rooms.get(keyOf('group', gs.group_session_id));
    const inCall = new Set(room ? [...room.members.keys()] : []);
    const out = {
      group_session_id: gs.group_session_id, topic: gs.topic, description: gs.description || null,
      schedule: gs.schedule, ends_at: endOf(gs), duration_minutes: gs.duration_minutes || 90,
      session_type: gs.session_type || 'online', location: gs.location || null, status: gs.status,
      started_at: gs.started_at || null, ended_at: gs.ended_at || null, live: Boolean(gs.started_at && !gs.ended_at && gs.status === 'scheduled'),
      room_open: roomOpen(gs) && gs.status === 'scheduled' && !gs.ended_at,
      host: { name: gs.Psychologist?.User?.name || 'Psychologist', photo: gs.Psychologist?.profile_photo_url ? photoUrl(gs.Psychologist.profile_photo_url) : null },
      max_participants: gs.max_participants, participant_count: parts.length,
      joined_count: parts.filter((p) => inCall.has(p.resident_id)).length,
      is_host: isHost,
      my_status: mine ? (inCall.has(req.user.user_id) ? 'joined' : (mine.invite_status || 'invited')) : null,
    };
    if (isHost || req.user.role === 'admin') {
      const ids = parts.map((p) => p.resident_id);
      const { data: users } = ids.length ? await supabase.from('User').select('user_id, name').in('user_id', ids) : { data: [] };
      const nm = new Map((users || []).map((u) => [u.user_id, u.name]));
      out.participants = parts.map((p) => ({
        resident_id: p.resident_id, name: nm.get(p.resident_id) || 'Resident',
        status: inCall.has(p.resident_id) ? 'joined' : (p.invite_status || 'invited'),
        in_call_now: inCall.has(p.resident_id),
        joined_at: p.call_joined_at || null, left_at: p.call_left_at || null, call_seconds: p.call_seconds || 0,
        attended: p.attended ?? null, registered_at: p.joined_at || null,
      })).sort((a, b) => a.name.localeCompare(b.name));
    }
    return res.json(out);
  });

  // Reminder an hour before each group session (once per session).
  async function remindGroups() {
    try {
      const now = Date.now();
      const { data } = await supabase.from('Group_Session').select('group_session_id, topic, schedule, Group_Session_Participant(resident_id)')
        .eq('status', 'scheduled').gt('schedule', new Date(now).toISOString()).lte('schedule', new Date(now + 60 * 60000).toISOString());
      const rows = [];
      for (const s of data || []) {
        for (const p of s.Group_Session_Participant || []) {
          rows.push({
            user_id: p.resident_id, type: 'system', read: false, topic: 'reminders', category: 'reminder',
            title: 'Group session soon', body: `“${s.topic}” starts at ${new Date(s.schedule).toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' })}. You'll get a call pop-up when the host starts it.`,
            link: `/group-session/${s.group_session_id}`, dedupe_key: `group-reminder:${s.group_session_id}`,
          });
        }
      }
      if (rows.length) await sendNotifications(rows);
    } catch (err) { console.warn('[calls] group reminders failed:', err.message); }
  }
  setInterval(remindGroups, 60 * 1000).unref?.();
  setTimeout(remindGroups, 30 * 1000).unref?.();

  return { inRoom, ringBooking, groupGate };
}

module.exports = { createLiveCalls };
