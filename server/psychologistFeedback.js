// Private psychologist ratings & feedback, and psychologist reports.
// SQL: db/psychologist_feedback_reports.sql
//
// Residents
//  - After a session is officially completed (Booking.completed_at) they can
//    give an optional 1-5 rating and/or written feedback, or skip. One per
//    session. They never get ratings/feedback back -- the API only says
//    whether they already responded.
//  - Separately, they can report the psychologist for a session that took
//    place (completed, or confirmed and its time has passed -- e.g. the
//    psychologist did not attend), with a reason, what happened and up to 3
//    evidence files (PDF/JPG/PNG, 10 MB each, checked by their bytes).
// Super Admins (role 'admin') only
//  - read individual feedback (without the resident's identity) with filters
//    and summary trends;
//  - read reports with the resident's identity, open evidence through short-
//    lived signed links, change status (pending / under_review / resolved /
//    dismissed), record the action taken and add private notes. Every view,
//    evidence open and change is kept in the report history and the audit log.
// Nothing here suspends or penalises a psychologist automatically.
// Written feedback, report descriptions and notes are encrypted at rest.

const crypto = require('crypto');
const multer = require('multer');
const { encryptBody, decryptBody } = require('./inquiryPrivacy');

const REASONS = {
  unprofessional: 'Unprofessional behavior',
  inappropriate_language: 'Inappropriate language or comments',
  harassment: 'Harassment or discrimination',
  privacy_violation: 'Violation of privacy or confidentiality',
  personal_requests: 'Inappropriate personal requests',
  no_show: 'Failure to attend a scheduled session',
  misconduct: 'Misconduct or misleading information',
  other: 'Other',
};
const STATUSES = ['pending', 'under_review', 'resolved', 'dismissed'];
const STATUS_LABEL = { pending: 'Pending', under_review: 'Under Review', resolved: 'Resolved', dismissed: 'Dismissed' };
const MAX_FILES = 3;
const MAX_BYTES = 10 * 1024 * 1024;
const BUCKET = 'report-evidence';
const MIGRATION = 'Ratings and reports need the db/psychologist_feedback_reports.sql migration. Please run it in Supabase.';
const isMissing = (e) => /Session_Feedback|Psychologist_Report|report-evidence|Bucket not found/i.test(e?.message || '');
const sessionRef = (bookingId) => `Session #${bookingId}`;
const clean = (v, max) => String(v ?? '').replace(/\s+\n/g, '\n').trim().slice(0, max);

function createPsychologistFeedback({ supabase, app, requireAuth, requireRole, writeAudit, sendNotifications, sniffDocumentType }) {
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: MAX_FILES } });
  const handleUpload = (req, res, next) => upload.array('evidence', MAX_FILES)(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Each file must be 10 MB or smaller.' });
    if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') return res.status(400).json({ error: `Attach up to ${MAX_FILES} files.` });
    return res.status(400).json({ error: err.message || 'Upload failed.' });
  });
  const fail = (res, error) => res.status(isMissing(error) ? 503 : 500).json({ error: isMissing(error) ? MIGRATION : error.message });

  async function ownBooking(bookingId, residentId) {
    const { data } = await supabase.from('Booking')
      .select('booking_id, resident_id, psychologist_id, schedule, status, completed_at, Psychologist(psychologist_id, user_id, User(name))')
      .eq('booking_id', Number(bookingId)).maybeSingle();
    return data && Number(data.resident_id) === Number(residentId) ? data : null;
  }
  // A report needs a session that actually took place (or should have).
  const reportable = (b) => Boolean(b.completed_at) || (b.status === 'confirmed' && new Date(b.schedule).getTime() <= Date.now());

  async function notifyAdmins(title, body, link) {
    const { data: admins } = await supabase.from('User').select('user_id').eq('role', 'admin');
    if (admins?.length) await sendNotifications(admins.map((a) => ({ user_id: a.user_id, type: 'system', title, body, link, read: false }))).catch(() => {});
  }
  const logAction = (reportId, actor, action, extra = {}) => supabase.from('Psychologist_Report_Action').insert([{
    report_id: reportId, actor_user_id: actor?.user_id ?? null, action,
    from_status: extra.from || null, to_status: extra.to || null, note: extra.note ? encryptBody(extra.note) : null,
  }]);

  // ------------------------------------------------------------------ residents
  // Which of my sessions I already responded to / reported. No ratings returned.
  app.get('/residents/me/session-feedback', requireAuth, requireRole('resident'), async (req, res) => {
    const uid = req.user.user_id;
    const [fb, rp] = await Promise.all([
      supabase.from('Session_Feedback').select('booking_id').eq('resident_id', uid),
      supabase.from('Psychologist_Report').select('booking_id, reference_no, status').eq('resident_id', uid),
    ]);
    if (fb.error || rp.error) return fail(res, fb.error || rp.error);
    res.json({
      responded: fb.data.map((r) => r.booking_id),
      reported: rp.data.map((r) => ({ booking_id: r.booking_id, reference_no: r.reference_no, status: r.status, status_label: STATUS_LABEL[r.status] })),
      reasons: Object.entries(REASONS).map(([value, label]) => ({ value, label })),
    });
  });

  app.post('/bookings/:id/feedback', requireAuth, requireRole('resident'), async (req, res) => {
    const b = await ownBooking(req.params.id, req.user.user_id);
    if (!b) return res.status(404).json({ error: 'Session not found.' });
    if (!b.completed_at) return res.status(409).json({ error: 'You can share feedback once the session has been marked as completed.' });
    const skip = req.body?.skip === true;
    const rating = req.body?.rating == null || req.body.rating === '' ? null : Number(req.body.rating);
    const text = clean(req.body?.feedback, 2000);
    if (!skip) {
      if (rating !== null && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) return res.status(400).json({ error: 'Choose a rating from 1 to 5 stars.' });
      if (rating === null && !text) return res.status(400).json({ error: 'Choose a star rating or write some feedback, or skip.' });
    }
    const { error } = await supabase.from('Session_Feedback').insert([{
      booking_id: b.booking_id, psychologist_id: b.psychologist_id, resident_id: req.user.user_id,
      rating: skip ? null : rating, feedback: skip || !text ? null : encryptBody(text), skipped: skip,
    }]);
    if (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'You already responded for this session.' });
      return fail(res, error);
    }
    writeAudit({ actor: req.user, action: skip ? 'session feedback skipped' : 'session feedback submitted', resourceType: 'booking', resourceId: b.booking_id });
    res.status(201).json({ ok: true, skipped: skip });
  });

  app.post('/bookings/:id/report', requireAuth, requireRole('resident'), handleUpload, async (req, res) => {
    const files = req.files || [];
    const b = await ownBooking(req.params.id, req.user.user_id);
    if (!b) return res.status(404).json({ error: 'Session not found.' });
    if (!reportable(b)) return res.status(409).json({ error: 'You can report a psychologist once the session time has passed.' });
    const reason = String(req.body?.reason || '');
    if (!REASONS[reason]) return res.status(400).json({ error: 'Choose a reason for the report.' });
    const description = clean(req.body?.description, 4000);
    if (description.length < 10) return res.status(400).json({ error: 'Please describe what happened (at least 10 characters).' });
    const typed = files.map((f) => ({ f, t: sniffDocumentType(f.buffer, f.originalname) }));
    const bad = typed.find((x) => !x.t);
    if (bad) return res.status(400).json({ error: `"${bad.f.originalname}" isn't a PDF, JPG or PNG file.` });

    const { data: existing } = await supabase.from('Psychologist_Report').select('reference_no').eq('booking_id', b.booking_id).eq('resident_id', req.user.user_id).maybeSingle();
    if (existing) return res.status(409).json({ error: `You already reported this session (reference ${existing.reference_no}). Our team is reviewing it.` });

    const ymd = new Date(Date.now() + 8 * 3600000).toISOString().slice(2, 10).replace(/-/g, '');
    const referenceNo = `RPT-${ymd}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const { data: report, error } = await supabase.from('Psychologist_Report').insert([{
      reference_no: referenceNo, booking_id: b.booking_id, psychologist_id: b.psychologist_id, resident_id: req.user.user_id,
      reason, description: encryptBody(description),
    }]).select('report_id').single();
    if (error) {
      if (error.code === '23505') return res.status(409).json({ error: 'You already reported this session. Our team is reviewing it.' });
      return fail(res, error);
    }
    // Evidence: if any upload fails, the whole report is withdrawn so nothing half-saved remains.
    const saved = [];
    for (const { f, t } of typed) {
      const path = `${report.report_id}/${crypto.randomUUID()}.${t.ext}`;
      const up = await supabase.storage.from(BUCKET).upload(path, f.buffer, { contentType: t.mime });
      if (up.error) {
        if (saved.length) await supabase.storage.from(BUCKET).remove(saved).catch(() => {});
        await supabase.from('Psychologist_Report').delete().eq('report_id', report.report_id);
        return res.status(isMissing(up.error) ? 503 : 500).json({ error: isMissing(up.error) ? MIGRATION : 'Could not upload your files. Please try again.' });
      }
      saved.push(path);
      await supabase.from('Psychologist_Report_Evidence').insert([{
        report_id: report.report_id, file_path: path, file_name: f.originalname.replace(/[^\w.\- ()]/g, '_').slice(0, 200), mime_type: t.mime, size_bytes: f.size,
      }]);
    }
    await logAction(report.report_id, req.user, 'submitted', { to: 'pending' });
    writeAudit({ actor: req.user, action: 'psychologist report submitted', resourceType: 'psychologist_report', resourceId: report.report_id });
    await notifyAdmins('New psychologist report', `Report ${referenceNo} (${REASONS[reason]}) needs review.`, `/admin/psychologist-reports?id=${report.report_id}`);
    res.status(201).json({ ok: true, reference_no: referenceNo });
  });

  // ------------------------------------------------------------------ super admin: feedback
  app.get('/admin/session-feedback', requireAuth, requireRole('admin'), async (req, res) => {
    const { psychologist_id: psychId, rating, from, to } = req.query;
    let q = supabase.from('Session_Feedback')
      .select('feedback_id, booking_id, psychologist_id, rating, feedback, skipped, created_at, Booking(schedule), Psychologist(User(name))')
      .order('created_at', { ascending: false }).limit(2000);
    if (psychId) q = q.eq('psychologist_id', Number(psychId));
    if (from) q = q.gte('created_at', new Date(`${from}T00:00:00+08:00`).toISOString());
    if (to) q = q.lt('created_at', new Date(new Date(`${to}T00:00:00+08:00`).getTime() + 86400000).toISOString());
    const { data, error } = await q;
    if (error) return fail(res, error);

    const answered = data.filter((r) => !r.skipped);
    const rated = answered.filter((r) => r.rating != null);
    const avg = (rows) => (rows.length ? Math.round((rows.reduce((s, r) => s + r.rating, 0) / rows.length) * 10) / 10 : null);
    // Monthly trend (Manila months) for the last 6 months in the filtered set.
    const months = [];
    const now = new Date(Date.now() + 8 * 3600000);
    for (let i = 5; i >= 0; i--) { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)); months.push(d.toISOString().slice(0, 7)); }
    const monthOf = (iso) => new Date(new Date(iso).getTime() + 8 * 3600000).toISOString().slice(0, 7);
    const trend = months.map((m) => { const rows = rated.filter((r) => monthOf(r.created_at) === m); return { month: m, count: rows.length, average: avg(rows) }; });
    const byPsych = new Map();
    for (const r of rated) {
      const e = byPsych.get(r.psychologist_id) || { psychologist_id: r.psychologist_id, name: r.Psychologist?.User?.name || 'Psychologist', rows: [] };
      e.rows.push(r); byPsych.set(r.psychologist_id, e);
    }
    let items = answered.map((r) => ({
      feedback_id: r.feedback_id, booking_id: r.booking_id, session_ref: sessionRef(r.booking_id), session_at: r.Booking?.schedule || null,
      psychologist_id: r.psychologist_id, psychologist_name: r.Psychologist?.User?.name || 'Psychologist',
      rating: r.rating, feedback: r.feedback ? decryptBody(r.feedback) : null, created_at: r.created_at,
    }));
    if (rating) items = items.filter((r) => String(r.rating) === String(rating));

    const { data: psychs } = await supabase.from('Psychologist').select('psychologist_id, User(name)').eq('is_verified', true);
    writeAudit({ actor: req.user, action: 'viewed session feedback', resourceType: 'session_feedback', resourceId: psychId ? `psychologist:${psychId}` : 'all' });
    res.json({
      items,
      summary: {
        responses: answered.length, rated: rated.length, skipped: data.length - answered.length, average: avg(rated),
        distribution: [5, 4, 3, 2, 1].map((s) => ({ stars: s, count: rated.filter((r) => r.rating === s).length })),
        trend,
        by_psychologist: [...byPsych.values()].map((e) => ({ psychologist_id: e.psychologist_id, name: e.name, count: e.rows.length, average: avg(e.rows), low: e.rows.filter((r) => r.rating <= 2).length }))
          .sort((a, b) => a.average - b.average),
      },
      psychologists: (psychs || []).map((p) => ({ psychologist_id: p.psychologist_id, name: p.User?.name || `Psychologist #${p.psychologist_id}` })).sort((a, b) => a.name.localeCompare(b.name)),
    });
  });

  // ------------------------------------------------------------------ super admin: reports
  app.get('/admin/psychologist-reports', requireAuth, requireRole('admin'), async (req, res) => {
    const { status, reason, psychologist_id: psychId } = req.query;
    let q = supabase.from('Psychologist_Report')
      .select('report_id, reference_no, booking_id, psychologist_id, resident_id, reason, status, created_at, updated_at, Psychologist(User(name)), User!Psychologist_Report_resident_id_fkey(name), Psychologist_Report_Evidence(evidence_id)')
      .order('created_at', { ascending: false }).limit(1000);
    if (reason && REASONS[reason]) q = q.eq('reason', reason);
    if (psychId) q = q.eq('psychologist_id', Number(psychId));
    const { data, error } = await q;
    if (error) return fail(res, error);
    const counts = Object.fromEntries(STATUSES.map((s) => [s, data.filter((r) => r.status === s).length]));
    const rows = status && STATUSES.includes(status) ? data.filter((r) => r.status === status) : data;
    writeAudit({ actor: req.user, action: 'viewed psychologist reports list', resourceType: 'psychologist_report', resourceId: 'list' });
    res.json({
      counts,
      reasons: Object.entries(REASONS).map(([value, label]) => ({ value, label })),
      items: rows.map((r) => ({
        report_id: r.report_id, reference_no: r.reference_no, session_ref: sessionRef(r.booking_id), booking_id: r.booking_id,
        psychologist_id: r.psychologist_id, psychologist_name: r.Psychologist?.User?.name || 'Psychologist',
        resident_name: r.User?.name || 'Resident', reason: r.reason, reason_label: REASONS[r.reason],
        status: r.status, status_label: STATUS_LABEL[r.status], evidence_count: r.Psychologist_Report_Evidence?.length || 0,
        created_at: r.created_at, updated_at: r.updated_at,
      })),
    });
  });

  async function loadReport(id) {
    const { data, error } = await supabase.from('Psychologist_Report')
      .select('*, Booking(schedule, status, completed_at, consultation_mode), Psychologist(psychologist_id, User(name, email)), User!Psychologist_Report_resident_id_fkey(user_id, name, email), Psychologist_Report_Evidence(evidence_id, file_name, mime_type, size_bytes, created_at)')
      .eq('report_id', Number(id)).maybeSingle();
    return { data, error };
  }

  app.get('/admin/psychologist-reports/:id', requireAuth, requireRole('admin'), async (req, res) => {
    const { data: r, error } = await loadReport(req.params.id);
    if (error) return fail(res, error);
    if (!r) return res.status(404).json({ error: 'Report not found.' });
    await logAction(r.report_id, req.user, 'viewed');
    writeAudit({ actor: req.user, action: 'viewed psychologist report', resourceType: 'psychologist_report', resourceId: r.report_id });
    const { data: acts } = await supabase.from('Psychologist_Report_Action')
      .select('action_id, action, from_status, to_status, note, created_at, User(name, role)').eq('report_id', r.report_id).order('created_at', { ascending: true });
    res.json({
      report_id: r.report_id, reference_no: r.reference_no, status: r.status, status_label: STATUS_LABEL[r.status],
      reason: r.reason, reason_label: REASONS[r.reason], description: decryptBody(r.description), action_taken: r.action_taken ? decryptBody(r.action_taken) : null,
      created_at: r.created_at, updated_at: r.updated_at,
      session: { booking_id: r.booking_id, ref: sessionRef(r.booking_id), schedule: r.Booking?.schedule, status: r.Booking?.completed_at ? 'completed' : r.Booking?.status, mode: r.Booking?.consultation_mode },
      psychologist: { psychologist_id: r.psychologist_id, name: r.Psychologist?.User?.name, email: r.Psychologist?.User?.email },
      resident: { user_id: r.resident_id, name: r.User?.name, email: r.User?.email },
      evidence: (r.Psychologist_Report_Evidence || []).map((e) => ({ evidence_id: e.evidence_id, file_name: e.file_name, mime_type: e.mime_type, size_bytes: e.size_bytes })),
      history: (acts || []).map((a) => ({
        action_id: a.action_id, action: a.action, from_status: a.from_status, to_status: a.to_status,
        from_label: STATUS_LABEL[a.from_status] || null, to_label: STATUS_LABEL[a.to_status] || null,
        note: a.note ? decryptBody(a.note) : null, by: a.User ? `${a.User.name}${a.User.role === 'resident' ? ' (resident)' : ''}` : 'System', created_at: a.created_at,
      })),
    });
  });

  app.get('/admin/psychologist-reports/:id/evidence/:evidenceId', requireAuth, requireRole('admin'), async (req, res) => {
    const { data: e, error } = await supabase.from('Psychologist_Report_Evidence').select('evidence_id, file_path, file_name')
      .eq('evidence_id', Number(req.params.evidenceId)).eq('report_id', Number(req.params.id)).maybeSingle();
    if (error) return fail(res, error);
    if (!e) return res.status(404).json({ error: 'File not found.' });
    const { data, error: signErr } = await supabase.storage.from(BUCKET).createSignedUrl(e.file_path, 300);
    if (signErr) return fail(res, signErr);
    await logAction(Number(req.params.id), req.user, 'evidence_opened', { note: e.file_name });
    writeAudit({ actor: req.user, action: 'opened report evidence', resourceType: 'psychologist_report', resourceId: req.params.id });
    res.json({ url: data.signedUrl, file_name: e.file_name });
  });

  app.patch('/admin/psychologist-reports/:id', requireAuth, requireRole('admin'), async (req, res) => {
    const status = String(req.body?.status || '');
    const actionTaken = clean(req.body?.action_taken, 2000);
    const note = clean(req.body?.note, 2000);
    if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Choose a valid status.' });
    const { data: r } = await supabase.from('Psychologist_Report').select('report_id, reference_no, status, resident_id').eq('report_id', Number(req.params.id)).maybeSingle();
    if (!r) return res.status(404).json({ error: 'Report not found.' });
    if (r.status === status) return res.status(409).json({ error: `This report is already ${STATUS_LABEL[status]}.` });
    if (['resolved', 'dismissed'].includes(status) && actionTaken.length < 5) {
      return res.status(400).json({ error: status === 'resolved' ? 'Describe the action taken before resolving.' : 'Give the reason for dismissing this report.' });
    }
    const patch = { status, updated_at: new Date().toISOString() };
    if (actionTaken) patch.action_taken = encryptBody(actionTaken);
    const { data: upd, error } = await supabase.from('Psychologist_Report').update(patch).eq('report_id', r.report_id).eq('status', r.status).select('report_id');
    if (error) return fail(res, error);
    if (!upd?.length) return res.status(409).json({ error: 'Someone else just updated this report. Reload and try again.' });
    await logAction(r.report_id, req.user, 'status_changed', { from: r.status, to: status, note: [actionTaken && `Action taken: ${actionTaken}`, note].filter(Boolean).join('\n') || null });
    writeAudit({ actor: req.user, action: `psychologist report ${status === 'resolved' ? 'resolved' : `status: ${status}`}`, resourceType: 'psychologist_report', resourceId: r.report_id });
    // The resident only learns the status, never the investigation details.
    const msg = {
      under_review: `Your report ${r.reference_no} is now under review by the OpenUp team.`,
      resolved: `Your report ${r.reference_no} has been reviewed and resolved. Thank you for helping keep OpenUp safe.`,
      dismissed: `Your report ${r.reference_no} has been reviewed and closed.`,
    }[status];
    if (msg) await sendNotifications([{ user_id: r.resident_id, type: 'system', title: 'Update on your report', body: msg, link: '/appointments', read: false }]).catch(() => {});
    res.json({ ok: true, status, status_label: STATUS_LABEL[status] });
  });

  app.post('/admin/psychologist-reports/:id/notes', requireAuth, requireRole('admin'), async (req, res) => {
    const note = clean(req.body?.note, 2000);
    if (note.length < 2) return res.status(400).json({ error: 'Write a note first.' });
    const { data: r } = await supabase.from('Psychologist_Report').select('report_id').eq('report_id', Number(req.params.id)).maybeSingle();
    if (!r) return res.status(404).json({ error: 'Report not found.' });
    const { error } = await logAction(r.report_id, req.user, 'note', { note });
    if (error) return fail(res, error);
    await supabase.from('Psychologist_Report').update({ updated_at: new Date().toISOString() }).eq('report_id', r.report_id);
    writeAudit({ actor: req.user, action: 'added report note', resourceType: 'psychologist_report', resourceId: r.report_id });
    res.status(201).json({ ok: true });
  });
}

module.exports = { createPsychologistFeedback, REASONS };
