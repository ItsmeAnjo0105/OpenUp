// Group Sessions: psychologists schedule / edit / cancel / complete their own
// sessions and record attendance; residents browse, register (within the
// participant limit), leave, and join the room when it opens.
// Ownership is checked on every psychologist action; a resident only ever sees
// participant COUNTS, never who else registered.

const MIN = 60000;
const ROOM_OPENS_BEFORE = 15 * MIN; // the room opens 15 minutes before the start
const ROOM_OPEN_FOR = 3 * 60 * MIN; // and stays open for 3 hours after it
const MAX_CAP = 8;
const isMissingSchema = (e) => /does not exist|schema cache|Could not find/i.test(e?.message || '');
const clip = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);
const fmt = (iso) => new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function createGroupSessions({ supabase, app, requireAuth, requireRole, requireVerifiedPsychologist, getOwnPsychologistId, jwt, privateKey, sendNotifications, groupGate }) {
  const psych = [requireAuth, requireRole('psychologist')];

  const roomWindow = (s, now = Date.now()) => {
    const t = new Date(s.schedule).getTime();
    if (now < t - ROOM_OPENS_BEFORE) return 'not_yet';
    if (now > t + ROOM_OPEN_FOR) return 'closed';
    return 'open';
  };
  // Display state on top of the stored status.
  const phase = (s, now = Date.now()) => {
    if (s.status === 'cancelled') return 'cancelled';
    if (s.status === 'completed') return 'completed';
    const w = roomWindow(s, now);
    return w === 'open' ? 'live' : w === 'closed' ? 'ended' : 'upcoming';
  };
  const viewerId = (req) => {
    const h = req.headers.authorization || '';
    if (!h.startsWith('Bearer ')) return null;
    try { return jwt.verify(h.slice(7), process.env.JWT_SECRET); } catch { return null; }
  };

  function readFields(body, { partial }) {
    const out = {};
    if (body.topic !== undefined || !partial) { out.topic = clip(body.topic, 120); if (!out.topic) return { error: 'Add a session topic.' }; }
    if (body.schedule !== undefined || !partial) {
      const t = new Date(body.schedule);
      if (!body.schedule || Number.isNaN(t.getTime())) return { error: 'Choose a date and time.' };
      const lead = process.env.DEMO_SCHEDULING !== 'false' ? 5 : 30; // demo scheduling: 5 minutes
      if (t.getTime() < Date.now() + lead * MIN) return { error: `Schedule the session at least ${lead} minutes from now.` };
      if (t.getTime() > Date.now() + 180 * 24 * 60 * MIN) return { error: 'Schedule the session within the next 6 months.' };
      out.schedule = t.toISOString();
    }
    if (body.max_participants !== undefined || !partial) {
      const cap = body.max_participants === undefined ? MAX_CAP : Number(body.max_participants);
      if (!Number.isInteger(cap) || cap < 2 || cap > MAX_CAP) return { error: `Max participants must be between 2 and ${MAX_CAP}.` };
      out.max_participants = cap;
    }
    if (body.session_type !== undefined) {
      if (!['online', 'face_to_face'].includes(body.session_type)) return { error: 'Choose online or face-to-face.' };
      out.session_type = body.session_type;
    }
    if (body.description !== undefined) out.description = clip(body.description, 600);
    if (body.location !== undefined) out.location = clip(body.location, 200);
    if (out.session_type === 'face_to_face' && !out.location && !partial) return { error: 'Add where the face-to-face session will be held.' };
    return { fields: out };
  }

  // No overlapping group sessions (within 90 min) or individual sessions (within 60 min).
  async function conflict(psychologistId, schedule, excludeId) {
    const t = new Date(schedule).getTime();
    const from = new Date(t - 3 * 60 * MIN).toISOString();
    const to = new Date(t + 3 * 60 * MIN).toISOString();
    const [{ data: groups }, { data: bookings }] = await Promise.all([
      supabase.from('Group_Session').select('group_session_id, topic, schedule').eq('psychologist_id', psychologistId).eq('status', 'scheduled').gte('schedule', from).lte('schedule', to),
      supabase.from('Booking').select('booking_id, schedule, status').eq('psychologist_id', psychologistId).not('status', 'in', '(cancelled,declined,reschedule_rejected)').gte('schedule', from).lte('schedule', to),
    ]);
    const g = (groups || []).find((x) => x.group_session_id !== Number(excludeId) && Math.abs(new Date(x.schedule).getTime() - t) < 90 * MIN);
    if (g) return `This overlaps your group session “${g.topic}” on ${fmt(g.schedule)}.`;
    const b = (bookings || []).find((x) => Math.abs(new Date(x.schedule).getTime() - t) < 60 * MIN);
    if (b) return `This overlaps an individual session you have on ${fmt(b.schedule)}.`;
    return null;
  }

  async function owned(req, res) {
    const psychologistId = await getOwnPsychologistId(req.user.user_id);
    if (!psychologistId) { res.status(404).json({ error: 'No psychologist profile found for this account' }); return null; }
    const { data: s } = await supabase.from('Group_Session').select('*, Group_Session_Participant(*)').eq('group_session_id', req.params.id).maybeSingle();
    if (!s) { res.status(404).json({ error: 'Group session not found' }); return null; }
    if (s.psychologist_id !== psychologistId) { res.status(403).json({ error: 'This is not your session' }); return null; }
    return { s, psychologistId };
  }
  const notifyParticipants = async (s, title, body) => {
    const ids = (s.Group_Session_Participant || []).map((p) => p.resident_id);
    if (ids.length) await sendNotifications(ids.map((id) => ({ user_id: id, type: 'system', read: false, topic: 'appointments', category: 'update', title, body, link: '/group-counseling' })));
  };
  const present = (s, now) => {
    const parts = s.Group_Session_Participant || [];
    return {
      ...s,
      session_type: s.session_type || 'online',
      participant_count: parts.length,
      attended_count: parts.filter((p) => p.attended === true).length,
      attendance_recorded: parts.length > 0 && parts.every((p) => p.attended != null),
      phase: phase(s, now),
      room: roomWindow(s, now),
      Group_Session_Participant: undefined,
    };
  };

  // ---------------- Residents ----------------
  // Open sessions (scheduled, not yet over). Counts only; plus whether the
  // signed-in resident is registered.
  app.get('/group-sessions', async (req, res) => {
    const me = viewerId(req);
    const since = new Date(Date.now() - ROOM_OPEN_FOR).toISOString();
    const { data, error } = await supabase.from('Group_Session')
      .select('*, Psychologist(psychologist_id, User(name)), Group_Session_Participant(resident_id)')
      .eq('status', 'scheduled').gte('schedule', since).order('schedule', { ascending: true });
    if (error) return res.status(500).json({ error: error.message });
    const now = Date.now();
    res.json(data.map((s) => ({
      ...present(s, now),
      registered: !!me && (s.Group_Session_Participant || []).some((p) => p.resident_id === me.user_id),
    })));
  });

  app.post('/group-sessions/:id/join', requireAuth, requireRole('resident'), async (req, res) => {
    const { data: s, error: e } = await supabase.from('Group_Session').select('*, Psychologist(user_id), Group_Session_Participant(resident_id)').eq('group_session_id', req.params.id).maybeSingle();
    if (e || !s) return res.status(404).json({ error: 'Group session not found' });
    if (s.status !== 'scheduled' || roomWindow(s) === 'closed') return res.status(409).json({ error: 'This session is no longer available.' });
    const already = (s.Group_Session_Participant || []).some((p) => p.resident_id === req.user.user_id);
    if (!already && (s.Group_Session_Participant || []).length >= s.max_participants) return res.status(409).json({ error: 'This session is full.' });
    if (!already) {
      const { error } = await supabase.from('Group_Session_Participant').insert([{ group_session_id: s.group_session_id, resident_id: req.user.user_id }]);
      if (error && error.code !== '23505') return res.status(500).json({ error: error.message });
      // Re-check the cap after inserting, so two simultaneous registrations can't overfill it.
      const { count } = await supabase.from('Group_Session_Participant').select('participant_id', { count: 'exact', head: true }).eq('group_session_id', s.group_session_id);
      if (count > s.max_participants) {
        await supabase.from('Group_Session_Participant').delete().eq('group_session_id', s.group_session_id).eq('resident_id', req.user.user_id);
        return res.status(409).json({ error: 'This session just filled up.' });
      }
    }
    res.json({ joined: true, registered: true, room: roomWindow(s) });
  });

  app.delete('/group-sessions/:id/join', requireAuth, requireRole('resident'), async (req, res) => {
    const { data: s } = await supabase.from('Group_Session').select('group_session_id, status, schedule').eq('group_session_id', req.params.id).maybeSingle();
    if (!s) return res.status(404).json({ error: 'Group session not found' });
    if (s.status !== 'scheduled' || roomWindow(s) !== 'not_yet') return res.status(409).json({ error: 'You can only leave before the session starts.' });
    const { error } = await supabase.from('Group_Session_Participant').delete().eq('group_session_id', s.group_session_id).eq('resident_id', req.user.user_id);
    if (error) return res.status(500).json({ error: error.message });
    res.json({ registered: false });
  });

  // ---------------- Psychologists ----------------
  app.get('/psychologists/me/group-sessions', ...psych, async (req, res) => {
    const psychologistId = await getOwnPsychologistId(req.user.user_id);
    if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });
    const { data, error } = await supabase.from('Group_Session').select('*, Group_Session_Participant(*)').eq('psychologist_id', psychologistId).order('schedule', { ascending: true });
    if (error) return res.status(500).json({ error: error.message });
    const now = Date.now();
    res.json(data.map((s) => present(s, now)));
  });

  // Details with the participant list (the host may see who registered, for attendance).
  app.get('/psychologists/me/group-sessions/:id', ...psych, async (req, res) => {
    const o = await owned(req, res); if (!o) return undefined;
    const parts = o.s.Group_Session_Participant || [];
    const { data: users } = parts.length ? await supabase.from('User').select('user_id, name').in('user_id', parts.map((p) => p.resident_id)) : { data: [] };
    const name = new Map((users || []).map((u) => [u.user_id, u.name]));
    res.json({
      ...present(o.s),
      participants: parts.map((p) => ({ resident_id: p.resident_id, name: name.get(p.resident_id) || 'Resident', joined_at: p.joined_at, attended: p.attended ?? null })).sort((a, b) => a.name.localeCompare(b.name)),
    });
    return undefined;
  });

  app.post('/group-sessions', ...psych, requireVerifiedPsychologist, async (req, res) => {
    const { fields, error: e } = readFields(req.body || {}, { partial: false });
    if (e) return res.status(400).json({ error: e });
    const psychologistId = await getOwnPsychologistId(req.user.user_id);
    if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });
    const clash = await conflict(psychologistId, fields.schedule);
    if (clash) return res.status(409).json({ error: clash });
    let { data, error } = await supabase.from('Group_Session').insert([{ session_type: 'online', ...fields, psychologist_id: psychologistId, status: 'scheduled' }]).select('*').single();
    if (error && isMissingSchema(error)) {
      ({ data, error } = await supabase.from('Group_Session').insert([{ topic: fields.topic, schedule: fields.schedule, max_participants: fields.max_participants, psychologist_id: psychologistId }]).select('*').single());
    }
    if (error) return res.status(500).json({ error: error.message });
    res.status(201).json(present({ ...data, Group_Session_Participant: [] }));
    return undefined;
  });

  async function edit(req, res) {
    const o = await owned(req, res); if (!o) return undefined;
    if (o.s.status !== 'scheduled') return res.status(409).json({ error: 'Only scheduled sessions can be edited.' });
    if (roomWindow(o.s) !== 'not_yet') return res.status(409).json({ error: 'This session has already started.' });
    const { fields, error: e } = readFields(req.body || {}, { partial: true });
    if (e) return res.status(400).json({ error: e });
    if (!Object.keys(fields).length) return res.status(400).json({ error: 'Nothing to update' });
    const count = (o.s.Group_Session_Participant || []).length;
    if (fields.max_participants !== undefined && fields.max_participants < count) return res.status(400).json({ error: `${count} residents are already registered; the limit can't go below that.` });
    if ((fields.session_type || o.s.session_type) === 'face_to_face' && !(fields.location ?? o.s.location)) return res.status(400).json({ error: 'Add where the face-to-face session will be held.' });
    if (fields.schedule) { const clash = await conflict(o.psychologistId, fields.schedule, o.s.group_session_id); if (clash) return res.status(409).json({ error: clash }); }
    let { data, error } = await supabase.from('Group_Session').update({ ...fields, updated_at: new Date().toISOString() }).eq('group_session_id', o.s.group_session_id).select('*').single();
    if (error && isMissingSchema(error)) ({ data, error } = await supabase.from('Group_Session').update({ ...(fields.topic ? { topic: fields.topic } : {}), ...(fields.schedule ? { schedule: fields.schedule } : {}), ...(fields.max_participants ? { max_participants: fields.max_participants } : {}) }).eq('group_session_id', o.s.group_session_id).select('*').single());
    if (error) return res.status(500).json({ error: error.message });
    const changed = [];
    if (fields.schedule && fields.schedule !== new Date(o.s.schedule).toISOString()) changed.push(`now ${fmt(fields.schedule)}`);
    if (fields.session_type && fields.session_type !== (o.s.session_type || 'online')) changed.push(fields.session_type === 'online' ? 'now online' : 'now face-to-face');
    if (fields.location && fields.location !== o.s.location) changed.push(`at ${fields.location}`);
    if (changed.length) await notifyParticipants(o.s, 'Group session updated', `“${data.topic}” is ${changed.join(', ')}.`);
    res.json(present({ ...data, Group_Session_Participant: o.s.Group_Session_Participant }));
    return undefined;
  }
  app.patch('/group-sessions/:id', ...psych, edit);
  app.patch('/group-sessions/:id/reschedule', ...psych, edit); // older route, same behavior

  app.post('/group-sessions/:id/cancel', ...psych, async (req, res) => {
    const o = await owned(req, res); if (!o) return undefined;
    if (o.s.status !== 'scheduled') return res.status(409).json({ error: 'This session is already closed.' });
    const reason = clip(req.body?.reason, 300);
    let { data, error } = await supabase.from('Group_Session').update({ status: 'cancelled', cancelled_at: new Date().toISOString(), cancel_reason: reason }).eq('group_session_id', o.s.group_session_id).select('*').single();
    if (error && isMissingSchema(error)) ({ data, error } = await supabase.from('Group_Session').update({ status: 'cancelled' }).eq('group_session_id', o.s.group_session_id).select('*').single());
    if (error) return res.status(500).json({ error: error.message });
    await notifyParticipants(o.s, 'Group session cancelled', `“${o.s.topic}” on ${fmt(o.s.schedule)} was cancelled${reason ? `: ${reason}` : '.'}`);
    res.json(present({ ...data, Group_Session_Participant: o.s.Group_Session_Participant }));
    return undefined;
  });

  app.post('/group-sessions/:id/complete', ...psych, async (req, res) => {
    const o = await owned(req, res); if (!o) return undefined;
    if (o.s.status !== 'scheduled') return res.status(409).json({ error: 'This session is already closed.' });
    if (Date.now() < new Date(o.s.schedule).getTime()) return res.status(409).json({ error: "A session can't be completed before it starts." });
    let { data, error } = await supabase.from('Group_Session').update({ status: 'completed', completed_at: new Date().toISOString() }).eq('group_session_id', o.s.group_session_id).select('*').single();
    if (error && isMissingSchema(error)) ({ data, error } = await supabase.from('Group_Session').update({ status: 'completed' }).eq('group_session_id', o.s.group_session_id).select('*').single());
    if (error) return res.status(500).json({ error: error.message });
    res.json(present({ ...data, Group_Session_Participant: o.s.Group_Session_Participant }));
    return undefined;
  });

  // Attendance: { attended: [resident_id, ...] } -- everyone else registered is marked absent.
  app.post('/group-sessions/:id/attendance', ...psych, async (req, res) => {
    const o = await owned(req, res); if (!o) return undefined;
    if (o.s.status === 'cancelled') return res.status(409).json({ error: 'This session was cancelled.' });
    if (Date.now() < new Date(o.s.schedule).getTime()) return res.status(409).json({ error: 'Attendance can be recorded once the session has started.' });
    const present_ = new Set((Array.isArray(req.body?.attended) ? req.body.attended : []).map(Number));
    const parts = o.s.Group_Session_Participant || [];
    const unknown = [...present_].filter((id) => !parts.some((p) => p.resident_id === id));
    if (unknown.length) return res.status(400).json({ error: 'Only registered residents can be marked present.' });
    const at = new Date().toISOString();
    for (const p of parts) {
      const { error } = await supabase.from('Group_Session_Participant').update({ attended: present_.has(p.resident_id), attendance_marked_at: at }).eq('participant_id', p.participant_id);
      if (error) return res.status(isMissingSchema(error) ? 503 : 500).json({ error: isMissingSchema(error) ? 'Attendance needs the db/group_session_enhancements.sql migration.' : error.message });
    }
    res.json({ recorded: parts.length, attended: present_.size });
    return undefined;
  });

  // Room token: host or registered residents, only while the room is open.
  app.get('/group-session-token/:groupSessionId', requireAuth, async (req, res) => {
    const { data: gs } = await supabase.from('Group_Session').select('*, Psychologist(user_id)').eq('group_session_id', req.params.groupSessionId).maybeSingle();
    if (!gs) return res.status(404).json({ error: 'Group session not found' });
    const isHost = gs.Psychologist?.user_id === req.user.user_id;
    if (!isHost) {
      const { data: part } = await supabase.from('Group_Session_Participant').select('participant_id').eq('group_session_id', gs.group_session_id).eq('resident_id', req.user.user_id).maybeSingle();
      if (!part) return res.status(403).json({ error: 'Register for this group session first' });
    }
    if (gs.status !== 'scheduled') return res.status(409).json({ error: 'This group session is no longer open' });
    if (gs.session_type === 'face_to_face') return res.status(409).json({ error: 'This is a face-to-face session.' });
    const w = roomWindow(gs);
    if (w === 'not_yet') return res.status(409).json({ error: `The room opens 15 minutes before the start (${fmt(gs.schedule)}).` });
    if (w === 'closed' || gs.ended_at) return res.status(409).json({ error: 'This session has ended.' });
    // Residents join once the host has started the call (late joining is fine).
    if (!isHost && 'started_at' in gs && !gs.started_at) return res.status(409).json({ error: "The host hasn't started this session yet. You'll get a call pop-up when they do." });
    // Waiting room: residents need the host to let them in (and stay out once removed).
    if (!isHost && groupGate) {
      const gate = groupGate(gs.group_session_id, req.user.user_id);
      if (gate === 'removed') return res.status(403).json({ error: 'The host removed you from this session.' });
      if (gate !== 'admitted') return res.status(409).json({ error: 'Waiting for the host to let you in.', code: 'WAITING_ROOM' });
    }
    const roomName = `openup-group-${gs.group_session_id}`;
    const token = jwt.sign({
      aud: 'jitsi', iss: 'chat', sub: process.env.JAAS_APP_ID, room: roomName, exp: Math.floor(Date.now() / 1000) + 60 * 60,
      context: { user: { name: req.user.name || 'Guest', moderator: isHost }, features: { livestreaming: false, recording: false, transcription: false } },
    }, privateKey, { algorithm: 'RS256', header: { kid: process.env.JAAS_KEY_ID } });
    res.json({ token, room: `${process.env.JAAS_APP_ID}/${roomName}` });
    return undefined;
  });
}

module.exports = { createGroupSessions };
