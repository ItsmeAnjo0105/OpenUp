// Super Admin Appointment Management (see client/src/pages/AdminAppointments.jsx).
//
//   GET  /admin/appointments                       filtered, sorted, paginated list + summary counts
//   GET  /admin/appointments/:id                   details + history (no session notes, journals,
//                                                  assessments, AI chats or the resident's booking reason)
//   GET  /admin/appointments/:id/reassign-options  verified psychologists + whether each is free then
//   POST /admin/bookings/:id/reassign              body { psychologist_id, confirm: true }
//   POST /admin/bookings/:id/cancel                body { reason, confirm: true }
//
// Cancel and reassign keep their old paths so the existing middleware still
// applies to them: completed sessions are locked, both participants' open pages
// get a live 'booking-updated', and every call lands in the audit log. On top of
// that, each one writes a readable audit entry that the details History shows.
const { pickPayment } = require('./psychReports');

const TZ = 'Asia/Manila';
const phYmd = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ });
const ymdOk = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00+08:00`));
const MIN_REASON = 5;
const TERMINAL = ['cancelled', 'declined', 'reschedule_rejected'];

// One state per booking. A session whose time has passed without being marked
// completed is never shown as active: it becomes "Past – not completed".
function adminState(b, nowMs, sessionMs) {
  if (b.completed_at) return 'completed';
  if (b.status === 'declined') return 'declined';
  if (TERMINAL.includes(b.status)) return 'cancelled';
  if (new Date(b.schedule).getTime() + sessionMs <= nowMs) return 'past';
  if (b.status === 'reschedule_proposed') return 'rescheduled';
  if (b.status === 'awaiting_payment') return 'awaiting_payment';
  if (b.status === 'pending') return 'pending';
  return 'confirmed'; // confirmed, reschedule_accepted
}
const ACTIVE_STATES = ['pending', 'awaiting_payment', 'confirmed', 'rescheduled'];
const STATE_FILTERS = ['active', 'all', 'pending', 'awaiting_payment', 'confirmed', 'rescheduled', 'completed', 'cancelled', 'declined', 'past'];

// A blank or placeholder name can't identify anyone: fall back to the ID and
// flag the record so an admin can fix the account.
const PLACEHOLDER_NAMES = /^(unknown|n\/?a|none|null|undefined|test|resident|user|-+)?$/i;
function residentLabel(id, name) {
  const clean = String(name || '').trim();
  if (PLACEHOLDER_NAMES.test(clean)) return { name: `Resident #${id}`, needs_review: true };
  return { name: clean, needs_review: false };
}

function paymentState(b, payment) {
  if (!payment) return b.care_credit_id ? 'care_credit' : 'none';
  if (payment.status === 'pending' && TERMINAL.includes(b.status)) return 'cancelled';
  return payment.status; // paid | pending | refunded | cancelled
}

function createAdminAppointments({
  supabase, app, requireAuth, requireRole, fetchAllRows, isOfferedSlot, expireUnpaidAppointments,
  notifyUser, writeAudit, fmtDate, fmtTime, drName, residentLink, psychLink, sessionMinutes,
}) {
  const SESSION_MS = sessionMinutes * 60000;
  const admin = [requireAuth, requireRole('admin')];

  async function loadAll() {
    return fetchAllRows(() => supabase
      .from('Booking')
      .select('booking_id, created_at, resident_id, psychologist_id, care_credit_id, schedule, status, session_type, consultation_mode, completed_at, rescheduled_at, cancellation_reason, User(name), Psychologist(psychologist_id, User(name)), Payment(payment_id, status, amount)')
      .order('booking_id'));
  }

  function shape(b, nowMs, dupes) {
    const payment = pickPayment(b.Payment);
    const r = residentLabel(b.resident_id, b.User?.name);
    return {
      booking_id: b.booking_id,
      created_at: b.created_at,
      schedule: b.schedule,
      resident_id: b.resident_id,
      resident_name: r.name,
      resident_needs_review: r.needs_review,
      psychologist_id: b.psychologist_id,
      psychologist_name: b.Psychologist?.User?.name || `Psychologist #${b.psychologist_id}`,
      consultation_mode: b.consultation_mode || 'online',
      session_type: b.session_type || null,
      state: adminState(b, nowMs, SESSION_MS),
      raw_status: b.status,
      rescheduled: Boolean(b.rescheduled_at),
      payment_status: paymentState(b, payment),
      amount: payment ? Number(payment.amount || 0) : null,
      possible_duplicate: dupes.has(b.booking_id),
    };
  }

  // Two live bookings for the same resident within one session length of each
  // other are flagged -- new requests are refused (see the POST /bookings guard).
  function findDuplicates(rows, nowMs) {
    const live = rows.filter((b) => ACTIVE_STATES.includes(adminState(b, nowMs, SESSION_MS)));
    const byResident = {};
    for (const b of live) (byResident[b.resident_id] ||= []).push(b);
    const out = new Set();
    for (const list of Object.values(byResident)) {
      list.sort((a, b) => new Date(a.schedule) - new Date(b.schedule));
      for (let i = 1; i < list.length; i++) {
        if (new Date(list[i].schedule) - new Date(list[i - 1].schedule) < SESSION_MS) { out.add(list[i].booking_id); out.add(list[i - 1].booking_id); }
      }
    }
    return out;
  }

  app.get('/admin/appointments', ...admin, async (req, res) => {
    const q = req.query;
    const status = STATE_FILTERS.includes(q.status) ? q.status : 'active';
    const from = q.from || null;
    const to = q.to || null;
    if ((from && !ymdOk(from)) || (to && !ymdOk(to))) return res.status(400).json({ error: 'Dates must look like YYYY-MM-DD.' });
    if (from && to && to < from) return res.status(400).json({ error: 'The end date cannot be earlier than the start date.' });
    const page = Math.max(1, parseInt(q.page, 10) || 1);
    // export=1 returns every matching row in one page (for Export Report).
    const pageSize = q.export === '1' ? 100000 : Math.min(50, Math.max(5, parseInt(q.page_size, 10) || 10));
    const sort = ['newest', 'oldest', 'date_asc', 'date_desc'].includes(q.sort) ? q.sort : 'date_asc';
    const residentQ = String(q.resident || '').trim().toLowerCase().slice(0, 80);
    const psychQ = String(q.psychologist || '').trim().toLowerCase().slice(0, 80);

    try { await expireUnpaidAppointments(); } catch { /* listing still works */ }
    let rows;
    try { rows = await loadAll(); } catch (err) { return res.status(500).json({ error: err.message }); }

    const nowMs = Date.now();
    const dupes = findDuplicates(rows, nowMs);
    let list = rows.map((b) => shape(b, nowMs, dupes));

    // Summary cards follow the date range only, so they always add up.
    if (from) list = list.filter((a) => phYmd(a.schedule) >= from);
    if (to) list = list.filter((a) => phYmd(a.schedule) <= to);
    const counts = { total: list.length };
    for (const s of ['pending', 'awaiting_payment', 'confirmed', 'rescheduled', 'completed', 'cancelled', 'declined', 'past']) counts[s] = list.filter((a) => a.state === s).length;
    counts.active = list.filter((a) => ACTIVE_STATES.includes(a.state)).length;
    counts.needs_review = list.filter((a) => a.resident_needs_review || a.possible_duplicate).length;

    if (status === 'active') list = list.filter((a) => ACTIVE_STATES.includes(a.state));
    else if (status !== 'all') list = list.filter((a) => a.state === status);
    if (residentQ) {
      const idQ = residentQ.replace(/^#/, '');
      list = list.filter((a) => a.resident_name.toLowerCase().includes(residentQ) || String(a.resident_id) === idQ || String(a.booking_id) === idQ);
    }
    if (psychQ) list = list.filter((a) => a.psychologist_name.toLowerCase().includes(psychQ));

    const t = (a) => new Date(a.schedule).getTime();
    const c = (a) => new Date(a.created_at).getTime();
    const cmp = {
      date_asc: (a, b) => t(a) - t(b),
      date_desc: (a, b) => t(b) - t(a),
      newest: (a, b) => c(b) - c(a) || b.booking_id - a.booking_id,
      oldest: (a, b) => c(a) - c(b) || a.booking_id - b.booking_id,
    }[sort];
    list.sort(cmp);

    const total = list.length;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const p = Math.min(page, pages);
    res.json({ items: list.slice((p - 1) * pageSize, p * pageSize), total, page: p, pages, page_size: pageSize, counts });
  });

  async function loadOne(id) {
    const { data, error } = await supabase
      .from('Booking')
      .select('booking_id, created_at, resident_id, psychologist_id, care_credit_id, schedule, status, session_type, consultation_mode, completed_at, rescheduled_at, accepted_at, confirmed_at, status_changed_at, payment_due_at, proposed_schedule, cancellation_reason, User(user_id, name, status, created_at, barangay_id, Barangay(name)), Psychologist(psychologist_id, user_id, license_no, session_price, User(name)), Payment(payment_id, status, amount, platform_fee, psychologist_payout, payment_method, receipt_no, paid_at, created_at)')
      .eq('booking_id', id).maybeSingle();
    if (error) throw error;
    return data;
  }

  app.get('/admin/appointments/:id', ...admin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid appointment.' });
    let b;
    try { b = await loadOne(id); } catch (err) { return res.status(500).json({ error: err.message }); }
    if (!b) return res.status(404).json({ error: 'Appointment not found.' });

    const nowMs = Date.now();
    const payment = pickPayment(b.Payment);
    const r = residentLabel(b.resident_id, b.User?.name);

    // History: the booking's own timestamps + payments + admin actions recorded
    // in the audit log for this booking. Nothing from the session itself.
    const history = [];
    const add = (at, label, detail = null) => { if (at) history.push({ at, label, detail }); };
    add(b.created_at, 'Appointment requested');
    add(b.accepted_at, 'Accepted by the psychologist');
    for (const p of b.Payment || []) {
      if (p.paid_at) add(p.paid_at, 'Payment received', `₱${Number(p.amount || 0).toLocaleString('en-PH')}${p.payment_method ? ` · ${p.payment_method}` : ''}`);
      if (p.status === 'refunded') add(p.paid_at || p.created_at, 'Payment marked for refund');
    }
    if (b.care_credit_id) add(b.confirmed_at || b.accepted_at || b.created_at, 'Covered by a Care Credit');
    add(b.confirmed_at, 'Confirmed');
    add(b.rescheduled_at, 'Rescheduled');
    if (b.status === 'reschedule_proposed') add(b.status_changed_at, 'New time proposed', b.proposed_schedule ? `${fmtDate(b.proposed_schedule)}, ${fmtTime(b.proposed_schedule)}` : null);
    add(b.completed_at, 'Session completed');
    if (b.status === 'declined') add(b.status_changed_at, 'Declined by the psychologist');
    if (b.status === 'cancelled' && b.cancellation_reason !== 'admin') {
      const by = { resident: 'the resident', psychologist: 'the psychologist', payment_deadline: 'the system (payment deadline passed)' }[b.cancellation_reason];
      add(b.status_changed_at || b.created_at, `Cancelled${by ? ` by ${by}` : ''}`);
    }
    const { data: audit } = await supabase
      .from('Audit_Log').select('created_at, action, actor_user_id, outcome')
      .eq('resource_type', 'booking').eq('resource_id', String(id)).eq('outcome', 'success')
      .order('created_at');
    for (const a of audit || []) add(a.created_at, a.action, 'By a Super Admin');
    history.sort((x, y) => new Date(x.at) - new Date(y.at));

    res.json({
      booking_id: b.booking_id,
      state: adminState(b, nowMs, SESSION_MS),
      raw_status: b.status,
      schedule: b.schedule,
      end: new Date(new Date(b.schedule).getTime() + SESSION_MS).toISOString(),
      created_at: b.created_at,
      consultation_mode: b.consultation_mode || 'online',
      session_type: b.session_type || null,
      payment_due_at: b.status === 'awaiting_payment' ? b.payment_due_at : null,
      resident: {
        id: b.resident_id, name: r.name, needs_review: r.needs_review,
        barangay: b.User?.Barangay?.name || null, account_status: b.User?.status || null, member_since: b.User?.created_at || null,
      },
      psychologist: {
        id: b.psychologist_id, name: b.Psychologist?.User?.name || `Psychologist #${b.psychologist_id}`,
        license_no: b.Psychologist?.license_no || null,
      },
      payment: payment ? {
        status: paymentState(b, payment), amount: Number(payment.amount || 0), platform_fee: Number(payment.platform_fee || 0),
        payout: Number(payment.psychologist_payout || 0), method: payment.payment_method || null, receipt_no: payment.receipt_no || null, paid_at: payment.paid_at || null,
      } : { status: paymentState(b, null) },
      history,
    });
  });

  // Who could take this session: verified, active psychologists other than the
  // current one, each marked free/busy at this exact time.
  app.get('/admin/appointments/:id/reassign-options', ...admin, async (req, res) => {
    const id = Number(req.params.id);
    let b;
    try { b = await loadOne(id); } catch (err) { return res.status(500).json({ error: err.message }); }
    if (!b) return res.status(404).json({ error: 'Appointment not found.' });

    const { data: psychs, error } = await supabase
      .from('Psychologist')
      .select('psychologist_id, session_price, consultation_types, specialties, User!inner(name, status)')
      .eq('is_verified', true).neq('psychologist_id', b.psychologist_id);
    if (error) return res.status(500).json({ error: error.message });

    const ids = psychs.map((p) => p.psychologist_id);
    const startMs = new Date(b.schedule).getTime();
    const { data: theirs } = ids.length ? await supabase
      .from('Booking').select('psychologist_id, schedule, status, proposed_schedule')
      .in('psychologist_id', ids).not('status', 'in', '(cancelled,declined,reschedule_rejected)')
      .gte('schedule', new Date(startMs - SESSION_MS).toISOString()).lte('schedule', new Date(startMs + SESSION_MS).toISOString())
      : { data: [] };
    const busy = new Set((theirs || []).filter((x) => Math.abs(new Date(x.schedule).getTime() - startMs) < SESSION_MS).map((x) => x.psychologist_id));

    const mode = b.consultation_mode || 'online';
    const options = await Promise.all(psychs
      .filter((p) => !p.User?.status || p.User.status === 'active')
      .map(async (p) => {
        const offersMode = !Array.isArray(p.consultation_types) || !p.consultation_types.length || p.consultation_types.includes(mode);
        let availability;
        if (busy.has(p.psychologist_id)) availability = 'busy';
        else availability = (await isOfferedSlot(p.psychologist_id, b.schedule).catch(() => false)) ? 'available' : 'outside_hours';
        return {
          psychologist_id: p.psychologist_id, name: p.User?.name || `Psychologist #${p.psychologist_id}`,
          session_price: p.session_price == null ? null : Number(p.session_price),
          specialties: Array.isArray(p.specialties) ? p.specialties.slice(0, 3) : [],
          offers_mode: offersMode, availability,
          can_assign: offersMode && availability !== 'busy' && p.session_price != null,
        };
      }));
    const rank = { available: 0, outside_hours: 1, busy: 2 };
    options.sort((x, y) => (y.can_assign - x.can_assign) || rank[x.availability] - rank[y.availability] || x.name.localeCompare(y.name));
    res.json({ schedule: b.schedule, consultation_mode: mode, options });
  });

  const describeError = (res, error) => {
    if (error.message === 'BOOKING_NOT_FOUND') return res.status(404).json({ error: 'Appointment not found.' });
    if (error.message === 'ALREADY_TERMINAL') return res.status(409).json({ error: 'This appointment is already cancelled or declined.' });
    if (error.message === 'NEW_PSYCHOLOGIST_NOT_FOUND_OR_UNVERIFIED') return res.status(404).json({ error: 'That psychologist was not found or is not verified.' });
    if (error.code === '23505') return res.status(409).json({ error: 'That psychologist already has a booking at this exact time.' });
    return res.status(500).json({ error: error.message });
  };

  app.post('/admin/bookings/:id/reassign', ...admin, async (req, res) => {
    const id = Number(req.params.id);
    const newId = Number(req.body?.psychologist_id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid appointment.' });
    if (!Number.isInteger(newId)) return res.status(400).json({ error: 'Choose a psychologist.' });
    if (req.body?.confirm !== true) return res.status(400).json({ error: 'Please confirm the reassignment.' });

    let b;
    try { b = await loadOne(id); } catch (err) { return res.status(500).json({ error: err.message }); }
    if (!b) return res.status(404).json({ error: 'Appointment not found.' });
    if (TERMINAL.includes(b.status)) return res.status(409).json({ error: 'This appointment is already cancelled or declined.' });
    if (new Date(b.schedule).getTime() <= Date.now()) return res.status(409).json({ error: 'This appointment time has already passed, so it can’t be reassigned.' });
    if (b.status === 'reschedule_proposed') return res.status(409).json({ error: 'A new time was proposed and is waiting for the resident’s reply. Reassign after they respond.' });
    if (newId === b.psychologist_id) return res.status(400).json({ error: 'That psychologist is already assigned.' });

    const { data: np } = await supabase
      .from('Psychologist').select('psychologist_id, user_id, is_verified, session_price, consultation_types, User(name, status)')
      .eq('psychologist_id', newId).maybeSingle();
    if (!np?.is_verified || np.session_price == null || (np.User?.status && np.User.status !== 'active')) {
      return res.status(404).json({ error: 'That psychologist was not found, is not verified, or is not active.' });
    }
    const mode = b.consultation_mode || 'online';
    if (Array.isArray(np.consultation_types) && np.consultation_types.length && !np.consultation_types.includes(mode)) {
      return res.status(400).json({ error: `That psychologist doesn’t offer ${mode === 'face_to_face' ? 'face-to-face' : 'online'} consultations.` });
    }
    // Overlap check: the unique index only catches the exact same start time.
    const startMs = new Date(b.schedule).getTime();
    const { data: clash } = await supabase
      .from('Booking').select('booking_id, schedule')
      .eq('psychologist_id', newId).not('status', 'in', '(cancelled,declined,reschedule_rejected)')
      .gte('schedule', new Date(startMs - SESSION_MS + 1000).toISOString()).lte('schedule', new Date(startMs + SESSION_MS - 1000).toISOString());
    if (clash?.length) return res.status(409).json({ error: 'That psychologist already has a session overlapping this time.' });

    const { error } = await supabase.rpc('admin_reassign_booking', { p_booking_id: id, p_new_psychologist_id: newId });
    if (error) return describeError(res, error);

    const oldName = b.Psychologist?.User?.name || `Psychologist #${b.psychologist_id}`;
    const newName = np.User?.name || `Psychologist #${newId}`;
    writeAudit({ actor: req.user, action: `Reassigned from ${drName(oldName)} to ${drName(newName)}`, resourceType: 'booking', resourceId: id });

    const when = `${fmtDate(b.schedule)} at ${fmtTime(b.schedule)}`;
    await Promise.all([
      notifyUser(b.resident_id, 'Your psychologist was changed', `Your appointment on ${when} is now with ${drName(newName)}. The date and time stay the same.`, residentLink(id)),
      b.Psychologist?.user_id && notifyUser(b.Psychologist.user_id, 'Appointment reassigned', `Your appointment on ${when} was reassigned to another psychologist by the OpenUp admin team.`, '/psychologist/schedule'),
      notifyUser(np.user_id, 'New appointment assigned to you', `An appointment on ${when} was assigned to you by the OpenUp admin team.`, psychLink(id)),
    ].filter(Boolean));

    res.json({ ok: true, booking_id: id, psychologist_id: newId });
  });

  app.post('/admin/bookings/:id/cancel', ...admin, async (req, res) => {
    const id = Number(req.params.id);
    const reason = String(req.body?.reason || '').trim().replace(/\s+/g, ' ');
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid appointment.' });
    if (reason.length < MIN_REASON) return res.status(400).json({ error: 'Please give a cancellation reason (at least 5 characters).' });
    if (req.body?.confirm !== true) return res.status(400).json({ error: 'Please confirm the cancellation.' });

    let b;
    try { b = await loadOne(id); } catch (err) { return res.status(500).json({ error: err.message }); }
    if (!b) return res.status(404).json({ error: 'Appointment not found.' });
    if (TERMINAL.includes(b.status)) return res.status(409).json({ error: 'This appointment is already cancelled or declined.' });

    const wasPaid = (b.Payment || []).some((p) => p.status === 'paid');
    const { error } = await supabase.rpc('admin_cancel_booking', { p_booking_id: id });
    if (error) return describeError(res, error);
    // The booking row is kept (history is never deleted); this only records who cancelled.
    await supabase.from('Booking').update({ cancellation_reason: 'admin', status_changed_at: new Date().toISOString() }).eq('booking_id', id);

    writeAudit({ actor: req.user, action: `Cancelled by admin — reason: ${reason}`.slice(0, 200), resourceType: 'booking', resourceId: id });

    const when = `${fmtDate(b.schedule)} at ${fmtTime(b.schedule)}`;
    const psychName = b.Psychologist?.User?.name || 'your psychologist';
    await Promise.all([
      notifyUser(b.resident_id, 'Appointment cancelled', `Your appointment with ${drName(psychName)} on ${when} was cancelled by the OpenUp admin team. Reason: ${reason.slice(0, 300)}${wasPaid ? ' Your payment will be refunded.' : ''}${b.care_credit_id ? ' Your Care Credit was returned to you.' : ''}`, residentLink(id)),
      b.Psychologist?.user_id && notifyUser(b.Psychologist.user_id, 'Appointment cancelled', `Your appointment on ${when} was cancelled by the OpenUp admin team. Reason: ${reason.slice(0, 300)}`, psychLink(id)),
    ].filter(Boolean));

    res.json({ ok: true, booking_id: id, refunded: wasPaid });
  });
}

module.exports = { createAdminAppointments, adminState, residentLabel };
