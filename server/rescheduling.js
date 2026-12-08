// Resident-initiated appointment rescheduling (final-defense panel recommendation).
//
// A resident asks to move an accepted appointment (before or after paying),
// with a required reason. The appointment itself is NOT changed while the
// request is pending: it keeps its time, status and payment. The psychologist
// approves (the booking's schedule moves; status, Payment and Care Credit stay
// exactly as they were -- no new payment, no refund) or declines (nothing
// changes). Every request is kept as the appointment's history: original
// schedule, requested schedule, reason, details, decision and final schedule.
//
// Policies (Platform_Setting, editable by the Super Admin):
//   reschedule_max_requests      requests allowed per appointment (default 2)
//   reschedule_min_hours         minimum notice before the appointment (default 24)
//   reschedule_require_approval  psychologist approval needed (default true)
//   reschedule_allow_urgent      inside the notice window, allow an "Urgent" request (default true)
// Completed, cancelled, declined and past appointments cannot be rescheduled.

const REASONS = {
  personal: 'Personal matters',
  work_school: 'Work or school commitments',
  health: 'Health or medical reasons',
  family: 'Family responsibilities',
  transportation: 'Transportation or travel difficulties',
  emergency: 'Emergency or unexpected circumstances',
  conflict: 'Conflict with another scheduled activity',
  other: 'Other reason',
};
const POLICY_DEFAULTS = { max_requests: 2, min_hours: 24, require_approval: true, allow_urgent: true };
// Accepted appointments: awaiting payment (or a psychologist's accepted proposal awaiting payment) or confirmed/paid.
const UNPAID = ['awaiting_payment', 'reschedule_accepted'];
// 'pending' = not accepted yet: the new time simply replaces the requested one.
const RESCHEDULABLE = ['pending', ...UNPAID, 'confirmed'];

function createRescheduling({
  supabase, app, requireAuth, requireRole, isOfferedSlot, notifyUser, writeAudit,
  fmtDate, fmtTime, drName, paymentDueAt, getOwnPsychologistId, residentLink, psychLink,
}) {
  const missing = (e) => /Reschedule_Request/.test(e?.message || '');
  const MIGRATION = 'Rescheduling is being set up. Run db/panel_recommendations.sql in Supabase.';

  async function policy() {
    const { data } = await supabase.from('Platform_Setting').select('key, value').like('key', 'reschedule_%');
    const v = Object.fromEntries((data || []).map((r) => [r.key, r.value]));
    const num = (k, d) => (Number.isFinite(Number(v[k])) && v[k] !== '' && v[k] != null ? Math.max(0, Number(v[k])) : d);
    const bool = (k, d) => (v[k] == null ? d : String(v[k]) === 'true');
    return {
      max_requests: num('reschedule_max_requests', POLICY_DEFAULTS.max_requests),
      min_hours: num('reschedule_min_hours', POLICY_DEFAULTS.min_hours),
      require_approval: bool('reschedule_require_approval', POLICY_DEFAULTS.require_approval),
      allow_urgent: bool('reschedule_allow_urgent', POLICY_DEFAULTS.allow_urgent),
    };
  }

  async function loadBooking(id) {
    const { data } = await supabase.from('Booking')
      .select('booking_id, resident_id, psychologist_id, schedule, status, completed_at, payment_due_at, care_credit_id, User(name), Psychologist(user_id, User(name)), Payment(payment_id, status, amount)')
      .eq('booking_id', Number(id)).maybeSingle();
    return data;
  }
  const isPaid = (b) => b.status === 'confirmed' || (b.Payment || []).some((p) => p.status === 'paid');
  const paymentLabel = (b) => ((b.Payment || []).some((p) => p.status === 'paid') ? 'Paid' : b.status === 'confirmed' ? (b.care_credit_id ? 'Covered by Care Credit' : 'Confirmed') : 'Awaiting payment');

  // Is this appointment still open to a reschedule request? Returns an error message or null.
  function blockReason(b, pol, count, now = Date.now()) {
    if (b.completed_at) return 'This appointment is already completed.';
    if (['cancelled', 'declined', 'reschedule_rejected'].includes(b.status)) return 'This appointment is cancelled or declined and cannot be rescheduled.';
    if (b.status === 'reschedule_proposed') return 'Your psychologist already proposed a new schedule. Please accept or reject it first.';
    if (!RESCHEDULABLE.includes(b.status)) return 'This appointment cannot be rescheduled.';
    if (new Date(b.schedule).getTime() <= now) return 'This appointment has already started or passed.';
    if (count >= pol.max_requests) return `You have reached the limit of ${pol.max_requests} rescheduling request${pol.max_requests === 1 ? '' : 's'} for this appointment.`;
    return null;
  }

  // Lazily close requests whose appointment ended or was cancelled.
  async function expireStale(rows) {
    const now = Date.now();
    const stale = rows.filter((r) => r.status === 'pending' && (new Date(r.original_schedule).getTime() <= now || ['cancelled', 'declined'].includes(r.Booking?.status)));
    if (!stale.length) return rows;
    await supabase.from('Reschedule_Request').update({ status: 'expired', decided_at: new Date().toISOString() }).in('request_id', stale.map((r) => r.request_id));
    const ids = new Set(stale.map((r) => r.request_id));
    return rows.map((r) => (ids.has(r.request_id) ? { ...r, status: 'expired' } : r));
  }

  const serialize = (r) => ({
    request_id: r.request_id, booking_id: r.booking_id, original_schedule: r.original_schedule, requested_schedule: r.requested_schedule,
    reason_code: r.reason_code, reason_label: REASONS[r.reason_code] || r.reason_code, reason_details: r.reason_details || null,
    was_paid: r.was_paid, urgent: r.urgent, status: r.status, decision_note: r.decision_note || null,
    decided_at: r.decided_at, final_schedule: r.final_schedule, created_at: r.created_at,
  });

  // Moves the appointment. Status, Payment and Care Credit are left as they are.
  async function approve(request, booking, deciderId, note) {
    if (!(await isOfferedSlot(booking.psychologist_id, request.requested_schedule, booking.booking_id))) {
      return { status: 409, error: 'The requested time is no longer available. Decline this request so the resident can choose another time.' };
    }
    const patch = { schedule: request.requested_schedule, rescheduled_at: new Date().toISOString() };
    // Not paid yet: the payment deadline follows the same rule as a newly accepted appointment.
    if (UNPAID.includes(booking.status)) {
      const due = paymentDueAt(request.requested_schedule);
      if (due) patch.payment_due_at = due;
    }
    const { error: moveError } = await supabase.from('Booking').update(patch).eq('booking_id', booking.booking_id).eq('schedule', booking.schedule);
    if (moveError) {
      if (moveError.code === '23505') return { status: 409, error: 'The requested time was just taken by another appointment.' };
      return { status: 500, error: moveError.message };
    }
    const { data, error } = await supabase.from('Reschedule_Request').update({
      status: 'approved', decided_by: deciderId, decided_at: new Date().toISOString(), final_schedule: request.requested_schedule, decision_note: note || null,
    }).eq('request_id', request.request_id).eq('status', 'pending').select('*').single();
    if (error) return { status: 500, error: error.message };
    const when = `${fmtDate(request.requested_schedule)} at ${fmtTime(request.requested_schedule)}`;
    const psychName = drName(booking.Psychologist?.User?.name || 'your psychologist');
    await notifyUser(booking.resident_id, 'Rescheduling approved',
      `${psychName} approved your request. Your appointment is now on ${when}.${isPaid(booking) ? ' Your payment stays valid; you do not need to pay again.' : ' Please complete your payment before the deadline shown.'}${note ? ` Note: ${note}` : ''}`,
      residentLink(booking.booking_id));
    if (booking.Psychologist?.user_id && deciderId !== booking.Psychologist.user_id) {
      await notifyUser(booking.Psychologist.user_id, 'Appointment moved', `Your appointment with ${booking.User?.name || 'a resident'} moved to ${when}.`, psychLink(booking.booking_id));
    }
    return { request: data };
  }

  // ---------------------------------------------------------------------------
  // Policy (any signed-in user; shown before a resident requests)
  // ---------------------------------------------------------------------------
  app.get('/reschedule/policy', requireAuth, async (req, res) => {
    res.json({ ...(await policy()), reasons: Object.entries(REASONS).map(([code, label]) => ({ code, label })) });
  });

  // ---------------------------------------------------------------------------
  // Resident
  // ---------------------------------------------------------------------------
  // POST /bookings/:id/reschedule-requests { schedule, reason_code, reason_details? }
  app.post('/bookings/:id/reschedule-requests', requireAuth, requireRole('resident'), async (req, res) => {
    const b = await loadBooking(req.params.id);
    if (!b || b.resident_id !== req.user.user_id) return res.status(404).json({ error: 'Appointment not found.' });
    const pol = await policy();
    const { data: prior, error: priorErr } = await supabase.from('Reschedule_Request').select('request_id, status').eq('booking_id', b.booking_id);
    if (priorErr) return res.status(missing(priorErr) ? 503 : 500).json({ error: missing(priorErr) ? MIGRATION : priorErr.message });
    if ((prior || []).some((r) => r.status === 'pending')) return res.status(409).json({ error: 'You already have a rescheduling request waiting for this appointment.' });
    const counted = (prior || []).filter((r) => r.status !== 'withdrawn').length;
    const blocked = blockReason(b, pol, counted);
    if (blocked) return res.status(409).json({ error: blocked });

    const code = req.body?.reason_code;
    if (!REASONS[code]) return res.status(400).json({ error: 'Please choose a reason for rescheduling.' });
    const details = String(req.body?.reason_details || '').trim();
    if (details.length > 500) return res.status(400).json({ error: 'Additional details must be 500 characters or fewer.' });
    if (code === 'other' && details.length < 3) return res.status(400).json({ error: 'Please briefly explain your reason when you choose "Other reason".' });

    const schedule = req.body?.schedule;
    const when = new Date(schedule || '');
    if (!schedule || Number.isNaN(when.getTime())) return res.status(400).json({ error: 'Choose a new date and time.' });
    if (when.getTime() <= Date.now()) return res.status(400).json({ error: 'Choose a time in the future.' });
    if (when.getTime() === new Date(b.schedule).getTime()) return res.status(400).json({ error: 'Choose a time different from your current schedule.' });
    if (!(await isOfferedSlot(b.psychologist_id, when.toISOString(), b.booking_id))) {
      return res.status(409).json({ error: 'That time is no longer available. Please choose another schedule.' });
    }

    const hoursLeft = (new Date(b.schedule).getTime() - Date.now()) / 3600000;
    const urgent = hoursLeft < pol.min_hours;
    if (urgent && !pol.allow_urgent) {
      return res.status(409).json({ error: `Rescheduling must be requested at least ${pol.min_hours} hours before the appointment. Please message your psychologist directly.` });
    }

    const { data: created, error } = await supabase.from('Reschedule_Request').insert([{
      booking_id: b.booking_id, resident_id: b.resident_id, psychologist_id: b.psychologist_id,
      original_schedule: b.schedule, requested_schedule: when.toISOString(), reason_code: code, reason_details: details || null,
      was_paid: isPaid(b), urgent,
    }]).select('*').single();
    if (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'You already have a rescheduling request waiting for this appointment.' });
      return res.status(missing(error) ? 503 : 500).json({ error: missing(error) ? MIGRATION : error.message });
    }

    const residentName = b.User?.name || 'A resident';
    const fromTxt = `${fmtDate(b.schedule)} at ${fmtTime(b.schedule)}`;
    const toTxt = `${fmtDate(created.requested_schedule)} at ${fmtTime(created.requested_schedule)}`;

    // Still waiting for the psychologist to accept: change the requested time now
    // (with the same psychologist). They review the request at its new time.
    if (b.status === 'pending') {
      const { error: moveError } = await supabase.from('Booking').update({ schedule: created.requested_schedule, rescheduled_at: new Date().toISOString() })
        .eq('booking_id', b.booking_id).eq('status', 'pending').eq('schedule', b.schedule);
      if (moveError) {
        await supabase.from('Reschedule_Request').update({ status: 'expired', decided_at: new Date().toISOString() }).eq('request_id', created.request_id);
        return res.status(moveError.code === '23505' ? 409 : 500).json({ error: moveError.code === '23505' ? 'That time was just taken. Please choose another schedule.' : moveError.message });
      }
      const { data: done } = await supabase.from('Reschedule_Request').update({
        status: 'approved', decided_at: new Date().toISOString(), final_schedule: created.requested_schedule,
        decision_note: 'Requested time changed before the psychologist accepted.',
      }).eq('request_id', created.request_id).select('*').single();
      if (b.Psychologist?.user_id) {
        await notifyUser(b.Psychologist.user_id, 'Appointment request time changed',
          `${residentName} changed their requested time from ${fromTxt} to ${toTxt}. Reason: ${REASONS[code]}. Please review the request.`,
          psychLink(b.booking_id));
      }
      return res.status(201).json({ request: serialize(done || created), auto_approved: true, pending_request: true });
    }

    if (!pol.require_approval) {
      const r = await approve(created, b, null, 'Approved automatically (the time was free).');
      if (r.error) {
        await supabase.from('Reschedule_Request').update({ status: 'declined', decided_at: new Date().toISOString(), decision_note: r.error }).eq('request_id', created.request_id);
        return res.status(r.status).json({ error: r.error });
      }
      return res.status(201).json({ request: serialize(r.request), auto_approved: true });
    }

    if (b.Psychologist?.user_id) {
      await notifyUser(b.Psychologist.user_id, `${urgent ? 'Urgent rescheduling request' : 'Rescheduling request'}`,
        `${residentName} asked to move their appointment from ${fromTxt} to ${toTxt}. Reason: ${REASONS[code]}. Please approve or decline it.`,
        `/psychologist/requests?tab=reschedule`);
    }
    await notifyUser(b.resident_id, 'Rescheduling request sent',
      `Your request to move your appointment to ${toTxt} was sent. Your current appointment on ${fromTxt} stays as it is until your psychologist approves.`,
      residentLink(b.booking_id));
    res.status(201).json({ request: serialize(created) });
  });

  // GET /residents/me/reschedule-requests -- own requests (history), newest first.
  app.get('/residents/me/reschedule-requests', requireAuth, requireRole('resident'), async (req, res) => {
    const { data, error } = await supabase.from('Reschedule_Request').select('*, Booking(status)').eq('resident_id', req.user.user_id).order('created_at', { ascending: false }).limit(200);
    if (error) return missing(error) ? res.json({ available: false, requests: [], policy: await policy() }) : res.status(500).json({ error: error.message });
    res.json({ available: true, requests: (await expireStale(data || [])).map(serialize), policy: await policy() });
  });

  // POST /reschedule-requests/:id/withdraw -- the resident takes back a pending request.
  app.post('/reschedule-requests/:id/withdraw', requireAuth, requireRole('resident'), async (req, res) => {
    const { data, error } = await supabase.from('Reschedule_Request').update({ status: 'withdrawn', decided_at: new Date().toISOString() })
      .eq('request_id', Number(req.params.id)).eq('resident_id', req.user.user_id).eq('status', 'pending').select('*').maybeSingle();
    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: 'No pending request found.' });
    const b = await loadBooking(data.booking_id);
    if (b?.Psychologist?.user_id) await notifyUser(b.Psychologist.user_id, 'Rescheduling request withdrawn', `${b.User?.name || 'A resident'} withdrew their request. The appointment stays on ${fmtDate(b.schedule)} at ${fmtTime(b.schedule)}.`, psychLink(b.booking_id));
    res.json({ request: serialize(data) });
  });

  // ---------------------------------------------------------------------------
  // Psychologist
  // ---------------------------------------------------------------------------
  app.get('/psychologists/me/reschedule-requests', requireAuth, requireRole('psychologist'), async (req, res) => {
    const pid = await getOwnPsychologistId(req.user.user_id);
    if (!pid) return res.status(404).json({ error: 'No psychologist profile found for this account' });
    let q = supabase.from('Reschedule_Request')
      .select('*, Booking(status, schedule, care_credit_id, consultation_mode, User(name), Payment(status, amount))')
      .eq('psychologist_id', pid).order('created_at', { ascending: false }).limit(200);
    if (req.query.status === 'pending') q = q.eq('status', 'pending');
    const { data, error } = await q;
    if (error) return missing(error) ? res.json({ available: false, requests: [] }) : res.status(500).json({ error: error.message });
    const rows = await expireStale(data || []);
    res.json({
      available: true,
      requests: rows.map((r) => ({
        ...serialize(r),
        resident_name: r.Booking?.User?.name || 'Resident',
        appointment_status: r.Booking?.status || null,
        current_schedule: r.Booking?.schedule || null,
        consultation_mode: r.Booking?.consultation_mode || null,
        payment_status: r.Booking ? paymentLabel(r.Booking) : null,
      })),
    });
  });

  async function ownRequest(req, res) {
    const pid = await getOwnPsychologistId(req.user.user_id);
    const { data: r } = await supabase.from('Reschedule_Request').select('*').eq('request_id', Number(req.params.id)).maybeSingle();
    if (!r || r.psychologist_id !== pid) { res.status(404).json({ error: 'Request not found.' }); return null; }
    if (r.status !== 'pending') { res.status(409).json({ error: `This request was already ${r.status}.` }); return null; }
    const b = await loadBooking(r.booking_id);
    if (!b || ['cancelled', 'declined'].includes(b.status) || b.completed_at || new Date(b.schedule).getTime() <= Date.now()) {
      await supabase.from('Reschedule_Request').update({ status: 'expired', decided_at: new Date().toISOString() }).eq('request_id', r.request_id);
      res.status(409).json({ error: 'This appointment is no longer active, so the request has expired.' });
      return null;
    }
    if (new Date(b.schedule).getTime() !== new Date(r.original_schedule).getTime()) {
      await supabase.from('Reschedule_Request').update({ status: 'expired', decided_at: new Date().toISOString() }).eq('request_id', r.request_id);
      res.status(409).json({ error: 'The appointment time changed since this request was made, so it has expired.' });
      return null;
    }
    return { r, b };
  }

  app.post('/reschedule-requests/:id/approve', requireAuth, requireRole('psychologist'), async (req, res) => {
    const own = await ownRequest(req, res); if (!own) return undefined;
    const note = String(req.body?.note || '').trim().slice(0, 500);
    const out = await approve(own.r, own.b, req.user.user_id, note);
    if (out.error) return res.status(out.status).json({ error: out.error });
    writeAudit({ actor: req.user, action: 'Approved rescheduling request', resourceType: 'reschedule_request', resourceId: own.r.request_id });
    res.json({ request: serialize(out.request) });
  });

  app.post('/reschedule-requests/:id/decline', requireAuth, requireRole('psychologist'), async (req, res) => {
    const own = await ownRequest(req, res); if (!own) return undefined;
    const note = String(req.body?.note || '').trim().slice(0, 500);
    const { data, error } = await supabase.from('Reschedule_Request').update({
      status: 'declined', decided_by: req.user.user_id, decided_at: new Date().toISOString(), decision_note: note || null, final_schedule: own.b.schedule,
    }).eq('request_id', own.r.request_id).eq('status', 'pending').select('*').single();
    if (error) return res.status(500).json({ error: error.message });
    await notifyUser(own.b.resident_id, 'Rescheduling declined',
      `${drName(own.b.Psychologist?.User?.name || 'Your psychologist')} could not move your appointment. It stays on ${fmtDate(own.b.schedule)} at ${fmtTime(own.b.schedule)}.${note ? ` Note: ${note}` : ''} You can request a different time if one is available.`,
      residentLink(own.b.booking_id));
    writeAudit({ actor: req.user, action: 'Declined rescheduling request', resourceType: 'reschedule_request', resourceId: own.r.request_id });
    res.json({ request: serialize(data) });
  });

  // Appointment history for one booking (resident owner or its psychologist).
  app.get('/bookings/:id/reschedule-history', requireAuth, requireRole('resident', 'psychologist'), async (req, res) => {
    const b = await loadBooking(req.params.id);
    if (!b) return res.status(404).json({ error: 'Appointment not found.' });
    if (req.user.role === 'resident' && b.resident_id !== req.user.user_id) return res.status(404).json({ error: 'Appointment not found.' });
    if (req.user.role === 'psychologist' && b.psychologist_id !== (await getOwnPsychologistId(req.user.user_id))) return res.status(404).json({ error: 'Appointment not found.' });
    const { data, error } = await supabase.from('Reschedule_Request').select('*').eq('booking_id', b.booking_id).order('created_at', { ascending: true });
    if (error) return missing(error) ? res.json({ requests: [] }) : res.status(500).json({ error: error.message });
    res.json({ current_schedule: b.schedule, requests: (data || []).map(serialize) });
  });

  return { REASONS, policy };
}

module.exports = { createRescheduling, REASONS };
