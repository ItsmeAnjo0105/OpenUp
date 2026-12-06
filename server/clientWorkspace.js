// Psychologist client workspace (My Clients): enriched client list, client
// profile with session history + activity timeline, PRIVATE progress notes and
// follow-up reminders.
//
// Access rule (unchanged from before): a resident is a client only if they have
// an accepted (confirmed) booking with this psychologist. Every route below
// re-checks that, per request, on the server. Progress notes and follow-ups are
// only ever returned to the psychologist who wrote them -- residents, LGU and
// admins have no route to them. Wellness data (moods, assessments) is shown only
// when the resident allows sharing it with their psychologists.

const DAY = 864e5;
const ENDED = ['cancelled', 'declined', 'reschedule_rejected'];
const MIGRATION_NOTE = 'This feature needs the db/client_management.sql migration.';
const isMissingSchema = (e) => /does not exist|schema cache|Could not find/i.test(e?.message || '');
const clip = (v, n) => (v == null ? null : String(v).trim().slice(0, n) || null);

function createClientWorkspace({ supabase, app, requireAuth, requireRole, getOwnPsychologistId, optionalConsentsOf, sendNotifications, phDate, isOnline = () => false }) {
  // Shared wellness check-ins: monthly DASS-21 rows carry their own severities;
  // older quick checks (0-15) are marked openup_v1. Works before and after
  // db/assessment_dass21.sql is run.
  async function loadAssessments(residentId) {
    const q = (cols) => supabase.from('Assessment_Result').select(cols).eq('user_id', residentId).order('created_at', { ascending: false }).limit(50);
    const r = await q('created_at, overall_band, mood_score, anxiety_score, stress_score, safety_flag, instrument, period_month, depression_severity, anxiety_severity, stress_severity');
    if (!r.error) return r;
    return q('created_at, overall_band, mood_score, anxiety_score, stress_score, safety_flag');
  }
  const psych = [requireAuth, requireRole('psychologist')];
  const fail = (res, e) => res.status(isMissingSchema(e) ? 503 : 500).json({ error: isMissingSchema(e) ? MIGRATION_NOTE : e.message });

  async function ctx(req, res) {
    const psychologistId = await getOwnPsychologistId(req.user.user_id);
    if (!psychologistId) { res.status(404).json({ error: 'No psychologist profile found for this account' }); return null; }
    return psychologistId;
  }
  async function clientIds(psychologistId) {
    const { data, error } = await supabase.from('Booking').select('resident_id').eq('psychologist_id', psychologistId).eq('status', 'confirmed');
    if (error) throw error;
    return [...new Set((data || []).map((b) => b.resident_id))];
  }
  async function assertClient(psychologistId, residentId, res) {
    const ids = await clientIds(psychologistId);
    if (!ids.includes(Number(residentId))) { res.status(403).json({ error: 'This resident is not one of your clients' }); return false; }
    return true;
  }
  async function sharingMap(ids) {
    if (!ids.length) return new Map();
    const { data } = await supabase.from('User_Consent').select('*').in('user_id', ids);
    const by = new Map((data || []).map((c) => [c.user_id, c]));
    return new Map(ids.map((id) => { const s = optionalConsentsOf(by.get(id)); return [id, s === null ? true : !!s.share_wellness]; }));
  }

  // One booking's status, in the words the page uses.
  function stateOf(b, now) {
    if (b.status === 'cancelled') return 'cancelled';
    if (b.status === 'declined') return 'declined';
    if (b.status === 'reschedule_rejected') return 'cancelled';
    if (b.completed_at) return 'completed';
    if (b.status === 'pending') return 'pending';
    if (['awaiting_payment', 'reschedule_proposed', 'reschedule_accepted'].includes(b.status)) return b.status === 'awaiting_payment' ? 'awaiting_payment' : 'rescheduled';
    const paid = (b.Payment || []).some((p) => p.status === 'paid');
    if (!paid) return 'awaiting_payment';
    return new Date(b.schedule).getTime() + 60 * 60000 < now ? 'needs_completion' : 'confirmed';
  }

  function summarize(bookings, followUps, now) {
    const live = bookings.filter((b) => !ENDED.includes(b.status));
    const future = live.filter((b) => new Date(b.schedule).getTime() > now).sort((a, b) => a.schedule.localeCompare(b.schedule));
    const past = live.filter((b) => new Date(b.schedule).getTime() <= now).sort((a, b) => b.schedule.localeCompare(a.schedule));
    const completed = bookings.filter((b) => b.completed_at).length;
    const awaitingCompletion = bookings.filter((b) => stateOf(b, now) === 'needs_completion').length;
    const today = phDate(new Date(now));
    const openFU = followUps.filter((f) => f.status === 'open');
    const dueFU = openFU.filter((f) => f.due_date <= today);
    const lastSession = past[0]?.schedule || null;
    // Active = an upcoming session, or a session in the last 60 days. A missing
    // mood check-in never makes someone inactive.
    const active = !!future[0] || (lastSession && now - new Date(lastSession).getTime() <= 60 * DAY);
    const reasons = [];
    if (dueFU.length) reasons.push(`${dueFU.length} follow-up${dueFU.length === 1 ? '' : 's'} due`);
    if (awaitingCompletion) reasons.push(`${awaitingCompletion} session${awaitingCompletion === 1 ? '' : 's'} to mark complete`);
    const firstSession = [...bookings].sort((a, b) => a.schedule.localeCompare(b.schedule))[0]?.schedule || null;
    return {
      status: active ? 'active' : 'inactive',
      needs_follow_up: reasons.length > 0,
      follow_up_reasons: reasons,
      completed_sessions: completed,
      total_sessions: bookings.length,
      awaiting_completion: awaitingCompletion,
      last_session: lastSession,
      next_session: future[0] ? { booking_id: future[0].booking_id, schedule: future[0].schedule, consultation_mode: future[0].consultation_mode } : null,
      first_session: firstSession,
      open_follow_ups: openFU.length,
      due_follow_ups: dueFU.length,
      last_activity: [lastSession, future[0]?.schedule].filter(Boolean).sort().pop() || firstSession,
    };
  }

  async function followUpsFor(psychologistId, residentIds) {
    if (!residentIds.length) return { rows: [], available: true };
    const { data, error } = await supabase.from('Client_Follow_Up').select('*').eq('psychologist_id', psychologistId).in('resident_id', residentIds);
    if (error) return { rows: [], available: !isMissingSchema(error) && false };
    return { rows: data, available: true };
  }

  // ---------------- Client list ----------------
  app.get('/psychologists/me/clients', ...psych, async (req, res) => {
    const psychologistId = await ctx(req, res); if (!psychologistId) return undefined;
    try {
      const ids = await clientIds(psychologistId);
      if (!ids.length) return res.json({ clients: [], summary: { total: 0, active: 0, inactive: 0, upcoming: 0, follow_up: 0 }, follow_ups_available: true });
      const [{ data: bookings, error: bErr }, { data: users, error: uErr }, fu, sharing, { data: moods }] = await Promise.all([
        supabase.from('Booking').select('booking_id, resident_id, schedule, status, completed_at, consultation_mode, Payment(status)').eq('psychologist_id', psychologistId).in('resident_id', ids),
        supabase.from('User').select('user_id, name, email').in('user_id', ids),
        followUpsFor(psychologistId, ids),
        sharingMap(ids),
        supabase.from('Mood_Entry').select('user_id, entry_date').in('user_id', ids).order('entry_date', { ascending: false }).limit(5000),
      ]);
      if (bErr) throw bErr; if (uErr) throw uErr;
      const now = Date.now();
      const lastCheckin = new Map();
      for (const m of moods || []) if (!lastCheckin.has(m.user_id)) lastCheckin.set(m.user_id, m.entry_date);
      const clients = users.map((u) => {
        const s = summarize(bookings.filter((b) => b.resident_id === u.user_id), fu.rows.filter((f) => f.resident_id === u.user_id), now);
        const shared = sharing.get(u.user_id) !== false;
        return { user_id: u.user_id, name: u.name, email: u.email, ...s, wellness_shared: shared, last_checkin: shared ? lastCheckin.get(u.user_id) || null : null, online: isOnline(u.user_id) };
      });
      clients.sort((a, b) => String(b.last_activity || '').localeCompare(String(a.last_activity || '')));
      res.json({
        clients,
        summary: {
          total: clients.length,
          active: clients.filter((c) => c.status === 'active').length,
          inactive: clients.filter((c) => c.status === 'inactive').length,
          upcoming: clients.filter((c) => c.next_session).length,
          follow_up: clients.filter((c) => c.needs_follow_up).length,
        },
        follow_ups_available: fu.available,
      });
    } catch (e) { fail(res, e); }
    return undefined;
  });

  // ---------------- Client profile ----------------
  app.get('/psychologists/me/clients/:residentId/profile', ...psych, async (req, res) => {
    const psychologistId = await ctx(req, res); if (!psychologistId) return undefined;
    const residentId = Number(req.params.residentId);
    try {
      if (!(await assertClient(psychologistId, residentId, res))) return undefined;
      const sharing = await sharingMap([residentId]);
      const shared = sharing.get(residentId) !== false;
      const [{ data: user }, { data: bookings, error: bErr }, fu, notes, moods, assessments] = await Promise.all([
        supabase.from('User').select('user_id, name, email, created_at, birthdate, Barangay(name)').eq('user_id', residentId).maybeSingle(),
        supabase.from('Booking').select('booking_id, schedule, status, session_type, consultation_mode, reason, created_at, accepted_at, confirmed_at, completed_at, rescheduled_at, status_changed_at, Payment(status, amount)').eq('psychologist_id', psychologistId).eq('resident_id', residentId).order('schedule', { ascending: false }),
        followUpsFor(psychologistId, [residentId]),
        supabase.from('Client_Progress_Note').select('note_id, title, session_date, created_at, updated_at').eq('psychologist_id', psychologistId).eq('resident_id', residentId),
        shared ? supabase.from('Mood_Entry').select('mood_level, mood_label, entry_date, tags').eq('user_id', residentId).order('entry_date', { ascending: true }).limit(1000) : { data: [] },
        shared ? loadAssessments(residentId) : { data: [] },
      ]);
      if (bErr) throw bErr;
      if (!user) return res.status(404).json({ error: 'Resident not found' });
      const now = Date.now();
      const s = summarize(bookings, fu.rows, now);
      const sessions = bookings.map((b) => ({
        booking_id: b.booking_id, schedule: b.schedule, state: stateOf(b, now), raw_status: b.status,
        session_type: b.session_type, consultation_mode: b.consultation_mode, reason: b.reason || null,
        completed_at: b.completed_at, rescheduled: !!b.rescheduled_at,
        payment: (b.Payment || [])[0]?.status || null,
      }));

      // Chronological timeline of professional activity (no clinical content).
      const tl = [];
      const when = (d) => new Date(d).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      for (const b of bookings) {
        if (b.created_at) tl.push({ at: b.created_at, type: 'booking', text: `Appointment requested for ${when(b.schedule)}` });
        if (b.accepted_at) tl.push({ at: b.accepted_at, type: 'booking', text: 'You accepted the request' });
        if (b.confirmed_at) tl.push({ at: b.confirmed_at, type: 'booking', text: `Appointment confirmed for ${when(b.schedule)}` });
        if (b.rescheduled_at) tl.push({ at: b.rescheduled_at, type: 'booking', text: `Appointment rescheduled to ${when(b.schedule)}` });
        if (b.completed_at) tl.push({ at: b.completed_at, type: 'session', text: 'Session completed' });
        if (ENDED.includes(b.status) && b.status_changed_at) tl.push({ at: b.status_changed_at, type: 'cancel', text: `Appointment ${b.status === 'declined' ? 'declined' : 'cancelled'}` });
      }
      for (const n of notes.data || []) tl.push({ at: n.created_at, type: 'note', text: `Progress note saved: “${n.title}”` });
      for (const f of fu.rows) {
        tl.push({ at: f.created_at, type: 'follow_up', text: `Follow-up set for ${new Date(`${f.due_date}T12:00:00+08:00`).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}` });
        if (f.completed_at) tl.push({ at: f.completed_at, type: 'follow_up', text: 'Follow-up marked done' });
      }
      tl.sort((a, b) => String(b.at).localeCompare(String(a.at)));
      const upcoming = sessions.filter((x) => new Date(x.schedule).getTime() > now && !['cancelled', 'declined', 'completed'].includes(x.state)).sort((a, b) => a.schedule.localeCompare(b.schedule));

      res.json({
        // Their own patient's age and age group (never the birthdate itself).
        client: { user_id: user.user_id, name: user.name, email: user.email, barangay: user.Barangay?.name || null, member_since: user.created_at, ...ageInfo(user.birthdate), ...s, wellness_shared: shared },
        sessions,
        upcoming,
        timeline: tl.slice(0, 80),
        wellness: { shared, mood_entries: moods.data || [], assessments: assessments.data || [] },
        notes_count: (notes.data || []).length,
        notes_available: !notes.error,
        follow_ups_available: fu.available,
      });
    } catch (e) { fail(res, e); }
    return undefined;
  });

  // ---------------- Private progress notes ----------------
  function readNote(body, { partial }) {
    const out = {};
    if (body.title !== undefined || !partial) { out.title = clip(body.title, 120); if (!out.title) return { error: 'Give the note a short title.' }; }
    if (body.observations !== undefined) out.observations = clip(body.observations, 8000);
    if (body.follow_up_plan !== undefined) out.follow_up_plan = clip(body.follow_up_plan, 4000);
    if (body.additional_notes !== undefined) out.additional_notes = clip(body.additional_notes, 4000);
    if (body.session_date !== undefined) {
      if (body.session_date && !/^\d{4}-\d{2}-\d{2}$/.test(body.session_date)) return { error: 'Choose a valid session date.' };
      out.session_date = body.session_date || null;
    }
    return { note: out };
  }
  async function noteBooking(psychologistId, residentId, bookingId) {
    if (!bookingId) return { ok: true, id: null };
    const { data } = await supabase.from('Booking').select('booking_id, schedule').eq('booking_id', bookingId).eq('psychologist_id', psychologistId).eq('resident_id', residentId).maybeSingle();
    return data ? { ok: true, id: data.booking_id, date: phDate(new Date(data.schedule)) } : { ok: false };
  }

  app.get('/psychologists/me/clients/:residentId/notes', ...psych, async (req, res) => {
    const psychologistId = await ctx(req, res); if (!psychologistId) return undefined;
    if (!(await assertClient(psychologistId, req.params.residentId, res))) return undefined;
    const { data, error } = await supabase.from('Client_Progress_Note').select('*').eq('psychologist_id', psychologistId).eq('resident_id', req.params.residentId)
      .order('session_date', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false });
    if (error) return fail(res, error);
    const q = String(req.query.search || '').toLowerCase().trim();
    res.json(q ? data.filter((n) => [n.title, n.observations, n.follow_up_plan, n.additional_notes].join(' ').toLowerCase().includes(q)) : data);
    return undefined;
  });

  app.post('/psychologists/me/clients/:residentId/notes', ...psych, async (req, res) => {
    const psychologistId = await ctx(req, res); if (!psychologistId) return undefined;
    const residentId = Number(req.params.residentId);
    if (!(await assertClient(psychologistId, residentId, res))) return undefined;
    const { note, error: e } = readNote(req.body || {}, { partial: false });
    if (e) return res.status(400).json({ error: e });
    const b = await noteBooking(psychologistId, residentId, req.body?.booking_id);
    if (!b.ok) return res.status(400).json({ error: 'That session is not one of yours with this client.' });
    const { data, error } = await supabase.from('Client_Progress_Note').insert([{ ...note, psychologist_id: psychologistId, resident_id: residentId, booking_id: b.id, session_date: note.session_date || b.date || phDate(new Date()) }]).select('*').single();
    if (error) return fail(res, error);
    res.status(201).json(data);
    return undefined;
  });

  async function ownNote(req, res, psychologistId) {
    const { data, error } = await supabase.from('Client_Progress_Note').select('*').eq('note_id', req.params.noteId).eq('psychologist_id', psychologistId).maybeSingle();
    if (error) { fail(res, error); return null; }
    if (!data) { res.status(404).json({ error: 'Note not found' }); return null; }
    if (!(await assertClient(psychologistId, data.resident_id, res))) return null;
    return data;
  }
  app.patch('/psychologists/me/progress-notes/:noteId', ...psych, async (req, res) => {
    const psychologistId = await ctx(req, res); if (!psychologistId) return undefined;
    const cur = await ownNote(req, res, psychologistId); if (!cur) return undefined;
    const { note, error: e } = readNote(req.body || {}, { partial: true });
    if (e) return res.status(400).json({ error: e });
    if (req.body?.booking_id !== undefined) {
      const b = await noteBooking(psychologistId, cur.resident_id, req.body.booking_id);
      if (!b.ok) return res.status(400).json({ error: 'That session is not one of yours with this client.' });
      note.booking_id = b.id; if (b.date && note.session_date === undefined) note.session_date = b.date;
    }
    const { data, error } = await supabase.from('Client_Progress_Note').update({ ...note, updated_at: new Date().toISOString() }).eq('note_id', cur.note_id).select('*').single();
    if (error) return fail(res, error);
    res.json(data);
    return undefined;
  });
  app.delete('/psychologists/me/progress-notes/:noteId', ...psych, async (req, res) => {
    const psychologistId = await ctx(req, res); if (!psychologistId) return undefined;
    const cur = await ownNote(req, res, psychologistId); if (!cur) return undefined;
    const { error } = await supabase.from('Client_Progress_Note').delete().eq('note_id', cur.note_id);
    if (error) return fail(res, error);
    res.json({ deleted: true });
    return undefined;
  });

  // ---------------- Follow-ups ----------------
  app.get('/psychologists/me/clients/:residentId/follow-ups', ...psych, async (req, res) => {
    const psychologistId = await ctx(req, res); if (!psychologistId) return undefined;
    if (!(await assertClient(psychologistId, req.params.residentId, res))) return undefined;
    const { data, error } = await supabase.from('Client_Follow_Up').select('*').eq('psychologist_id', psychologistId).eq('resident_id', req.params.residentId).order('due_date', { ascending: true });
    if (error) return fail(res, error);
    res.json(data);
    return undefined;
  });
  app.post('/psychologists/me/clients/:residentId/follow-ups', ...psych, async (req, res) => {
    const psychologistId = await ctx(req, res); if (!psychologistId) return undefined;
    if (!(await assertClient(psychologistId, req.params.residentId, res))) return undefined;
    const due = String(req.body?.due_date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) return res.status(400).json({ error: 'Choose a follow-up date.' });
    const { data, error } = await supabase.from('Client_Follow_Up').insert([{ psychologist_id: psychologistId, resident_id: Number(req.params.residentId), due_date: due, note: clip(req.body?.note, 500) }]).select('*').single();
    if (error) return fail(res, error);
    res.status(201).json(data);
    return undefined;
  });
  async function ownFollowUp(req, res, psychologistId) {
    const { data, error } = await supabase.from('Client_Follow_Up').select('*').eq('follow_up_id', req.params.id).eq('psychologist_id', psychologistId).maybeSingle();
    if (error) { fail(res, error); return null; }
    if (!data) { res.status(404).json({ error: 'Follow-up not found' }); return null; }
    return data;
  }
  app.patch('/psychologists/me/follow-ups/:id', ...psych, async (req, res) => {
    const psychologistId = await ctx(req, res); if (!psychologistId) return undefined;
    const cur = await ownFollowUp(req, res, psychologistId); if (!cur) return undefined;
    const u = {};
    if (req.body?.status !== undefined) {
      if (!['open', 'done'].includes(req.body.status)) return res.status(400).json({ error: 'Unknown status.' });
      u.status = req.body.status; u.completed_at = req.body.status === 'done' ? new Date().toISOString() : null;
    }
    if (req.body?.due_date !== undefined) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(req.body.due_date))) return res.status(400).json({ error: 'Choose a follow-up date.' });
      u.due_date = req.body.due_date; u.reminded_at = null;
    }
    if (req.body?.note !== undefined) u.note = clip(req.body.note, 500);
    if (!Object.keys(u).length) return res.status(400).json({ error: 'Nothing to update' });
    const { data, error } = await supabase.from('Client_Follow_Up').update(u).eq('follow_up_id', cur.follow_up_id).select('*').single();
    if (error) return fail(res, error);
    res.json(data);
    return undefined;
  });
  app.delete('/psychologists/me/follow-ups/:id', ...psych, async (req, res) => {
    const psychologistId = await ctx(req, res); if (!psychologistId) return undefined;
    const cur = await ownFollowUp(req, res, psychologistId); if (!cur) return undefined;
    const { error } = await supabase.from('Client_Follow_Up').delete().eq('follow_up_id', cur.follow_up_id);
    if (error) return fail(res, error);
    res.json({ deleted: true });
    return undefined;
  });

  // All of this psychologist's open follow-ups (dashboard): overdue / today / upcoming.
  app.get('/psychologists/me/follow-ups', ...psych, async (req, res) => {
    const psychologistId = await ctx(req, res); if (!psychologistId) return undefined;
    const { data, error } = await supabase.from('Client_Follow_Up').select('follow_up_id, resident_id, due_date, note, status').eq('psychologist_id', psychologistId).eq('status', 'open').order('due_date', { ascending: true });
    if (error) return fail(res, error);
    const ids = await clientIds(psychologistId);
    const rows = data.filter((f) => ids.includes(f.resident_id));
    const { data: users } = rows.length ? await supabase.from('User').select('user_id, name').in('user_id', [...new Set(rows.map((r) => r.resident_id))]) : { data: [] };
    const name = new Map((users || []).map((u) => [u.user_id, u.name]));
    const today = phDate(new Date());
    res.json(rows.map((f) => ({ ...f, client_name: name.get(f.resident_id) || null, when: f.due_date < today ? 'overdue' : f.due_date === today ? 'today' : 'upcoming' })));
    return undefined;
  });

  // Reminder notifications for follow-ups that come due (checked every 30 min).
  async function remindDueFollowUps() {
    try {
      const today = phDate(new Date());
      const { data, error } = await supabase.from('Client_Follow_Up').select('follow_up_id, psychologist_id, resident_id, due_date').eq('status', 'open').lte('due_date', today).is('reminded_at', null).limit(200);
      if (error || !data?.length) return;
      const pIds = [...new Set(data.map((d) => d.psychologist_id))];
      const { data: ps } = await supabase.from('Psychologist').select('psychologist_id, user_id').in('psychologist_id', pIds);
      const userOf = new Map((ps || []).map((p) => [p.psychologist_id, p.user_id]));
      const rows = data.filter((d) => userOf.get(d.psychologist_id)).map((d) => ({
        user_id: userOf.get(d.psychologist_id), type: 'system', read: false, topic: 'reminders', category: 'reminder',
        title: d.due_date < today ? 'Client follow-up overdue' : 'Client follow-up due today',
        body: 'You set a follow-up reminder for one of your clients.',
        link: `/psychologist/clients/${d.resident_id}?tab=follow-ups`, dedupe_key: `followup:${d.follow_up_id}`,
      }));
      if (rows.length) await sendNotifications(rows);
      await supabase.from('Client_Follow_Up').update({ reminded_at: new Date().toISOString() }).in('follow_up_id', data.map((d) => d.follow_up_id));
    } catch { /* table may not exist yet */ }
  }
  setTimeout(remindDueFollowUps, 20000);
  setInterval(remindDueFollowUps, 30 * 60000);
}

function ageInfo(birthdate) {
  const { ageOn, ageGroupOf, GROUP_LABEL } = require('./ageAnalytics');
  const age = ageOn(birthdate, new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }));
  const g = ageGroupOf(age);
  return { age, age_group: g, age_group_label: GROUP_LABEL[g] };
}

module.exports = { createClientWorkspace };
