// Barangay Resident Risk Monitoring & Case Management (db/risk_case_management.sql).
//
// Alerts come only from existing, validated safety signals -- never from a
// mood check-in or an AI emotion analysis on its own:
//   psychologist_escalation  a licensed psychologist raised an emergency      -> critical
//   assessment_safety        wellness-check self-harm item answered            -> critical (often / almost always)
//                                                                              -> high (sometimes)
//   crisis_queue             resident asked for urgent help, nobody free yet  -> high
//   crisis_session           resident urgently connected with a psychologist  -> moderate (a psychologist is handling it)
//   manual_flag              the barangay office flagged the resident         -> chosen by the office (default moderate)
// Each alert attaches to the resident's one open case (or opens a new one).
// A case is only resolved or closed by a person -- never automatically.
//
// Barangay Administrators only ever reach residents of their own barangay;
// the barangay always comes from their account, never from the request.

const PRIORITIES = ['critical', 'high', 'moderate', 'low'];
const RANK = { critical: 4, high: 3, moderate: 2, low: 1 };
const OPEN = ['new', 'under_review', 'follow_up_assigned', 'referred', 'awaiting_response'];
const STATUS_LABEL = {
  new: 'New alert', under_review: 'Under review', follow_up_assigned: 'Follow-up assigned',
  referred: 'Referred to psychologist', awaiting_response: 'Awaiting response', resolved: 'Resolved', closed: 'Closed',
};
const SOURCE_LABEL = {
  psychologist_escalation: 'Psychologist emergency escalation',
  assessment_safety: 'Wellness check safety question',
  crisis_queue: 'Urgent help request (waiting for a psychologist)',
  crisis_session: 'Urgent session with a psychologist',
  manual_flag: 'Flagged by your barangay office',
};
const LOOKBACK_DAYS = 90;
const TZ = 'Asia/Manila';

const refId = (userId) => `R-${String(userId).padStart(5, '0')}`;
const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => `${w[0].toUpperCase()}.`).join(' ');
const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: TZ });
const addDays = (s, n) => ymd(new Date(new Date(`${s}T12:00:00+08:00`).getTime() + n * 86400000));
const dayStartIso = (s) => new Date(`${s}T00:00:00+08:00`).toISOString();
const dayEndIso = (s) => new Date(`${s}T23:59:59.999+08:00`).toISOString();
const clean = (v, max = 1000) => String(v ?? '').trim().slice(0, max);

function createRiskModule({ supabase, app, requireAuth, requireRole, getOwnBarangayId, getLguUserIdForBarangay, notifyUser }) {
  const notifyBarangay = async (barangayId, title, body, link) => {
    const lguUserId = await getLguUserIdForBarangay(barangayId);
    if (lguUserId) await notifyUser(lguUserId, title, body, link);
  };
  const logEvent = (caseId, actor, action, note = null, details = null) =>
    supabase.from('Risk_Case_Event').insert([{ case_id: caseId, actor_user_id: actor ?? null, action, note, details }]);

  // ---------------------------------------------------------------------------
  // Alert sync: turns validated safety events into alerts + cases (idempotent).
  // ---------------------------------------------------------------------------
  async function syncBarangay(barangayId) {
    const { data: residents, error } = await supabase.from('User').select('user_id').eq('role', 'resident').eq('barangay_id', barangayId);
    if (error) throw error;
    const ids = residents.map((r) => r.user_id);
    if (!ids.length) return [];
    const since = new Date(Date.now() - LOOKBACK_DAYS * 86400000).toISOString();

    const [assess, queue, sessions, escal, flags] = await Promise.all([
      supabase.from('Assessment_Result').select('result_id, user_id, created_at, safety_score').in('user_id', ids).eq('safety_flag', true).gte('created_at', since),
      supabase.from('Crisis_Requests').select('*').in('user_id', ids).gte('created_at', since),
      supabase.from('Booking').select('booking_id, resident_id, created_at, schedule').in('resident_id', ids).eq('session_type', 'crisis').gte('created_at', since),
      supabase.from('Emergency_Escalation').select('escalation_id, created_at, Booking!inner(resident_id)').in('Booking.resident_id', ids).gte('created_at', since),
      supabase.from('LGU_Risk_Flag').select('flag_id, resident_id, created_at').eq('barangay_id', barangayId).eq('status', 'active'),
    ]);
    const candidates = [];
    for (const a of assess.data || []) candidates.push({ source: 'assessment_safety', source_ref: String(a.result_id), resident_id: a.user_id, occurred_at: a.created_at, priority: Number(a.safety_score) >= 2 ? 'critical' : 'high' });
    for (const q of queue.data || []) candidates.push({ source: 'crisis_queue', source_ref: String(q.request_id ?? q.id ?? `${q.user_id}:${q.created_at}`), resident_id: q.user_id, occurred_at: q.created_at, priority: 'high' });
    for (const b of sessions.data || []) candidates.push({ source: 'crisis_session', source_ref: String(b.booking_id), resident_id: b.resident_id, occurred_at: b.created_at, priority: 'moderate' });
    for (const e of escal.data || []) candidates.push({ source: 'psychologist_escalation', source_ref: String(e.escalation_id), resident_id: e.Booking?.resident_id, occurred_at: e.created_at, priority: 'critical' });
    for (const f of flags.data || []) if (ids.includes(f.resident_id)) candidates.push({ source: 'manual_flag', source_ref: String(f.flag_id), resident_id: f.resident_id, occurred_at: f.created_at, priority: 'moderate' });
    if (!candidates.length) return [];

    const { data: existing } = await supabase.from('Risk_Alert').select('source, source_ref').eq('barangay_id', barangayId);
    const have = new Set((existing || []).map((x) => `${x.source}:${x.source_ref}`));
    const fresh = candidates.filter((c) => c.resident_id && !have.has(`${c.source}:${c.source_ref}`))
      .sort((a, b) => new Date(a.occurred_at) - new Date(b.occurred_at));

    const created = [];
    for (const c of fresh) {
      const kase = await attachToCase(barangayId, c);
      const { data: alert, error: aErr } = await supabase.from('Risk_Alert')
        .insert([{ barangay_id: barangayId, resident_id: c.resident_id, case_id: kase.case_id, source: c.source, source_ref: c.source_ref, priority: c.priority, occurred_at: c.occurred_at }])
        .select('*').single();
      if (aErr) continue; // another sync inserted it first
      created.push({ alert, kase });
      // Notify only for recent urgent alerts (not for old history picked up on first sync).
      if (['critical', 'high'].includes(c.priority) && Date.now() - new Date(c.occurred_at).getTime() < 24 * 3600000) {
        await notifyBarangay(barangayId,
          c.priority === 'critical' ? 'New critical safety alert' : 'New high-priority alert',
          'A resident in your barangay needs follow-up. Open the case to review it.',
          `/lgu/risk-alerts?case=${kase.case_id}`);
      }
    }
    return created;
  }

  async function attachToCase(barangayId, c) {
    const { data: open } = await supabase.from('Risk_Case').select('*').eq('resident_id', c.resident_id).in('status', OPEN).maybeSingle();
    if (open) {
      if (RANK[c.priority] > RANK[open.priority]) {
        await supabase.from('Risk_Case').update({ priority: c.priority, updated_at: new Date().toISOString() }).eq('case_id', open.case_id);
        await logEvent(open.case_id, null, 'priority_raised', null, { from: open.priority, to: c.priority, source: c.source });
      }
      await logEvent(open.case_id, null, 'alert_added', null, { source: c.source, priority: c.priority });
      return open;
    }
    const { data: kase, error } = await supabase.from('Risk_Case')
      .insert([{ barangay_id: barangayId, resident_id: c.resident_id, priority: c.priority, status: 'new', opened_at: c.occurred_at }])
      .select('*').single();
    if (error) { // a concurrent sync opened it
      const { data: again } = await supabase.from('Risk_Case').select('*').eq('resident_id', c.resident_id).in('status', OPEN).maybeSingle();
      return again;
    }
    await logEvent(kase.case_id, null, 'opened', null, { source: c.source, priority: c.priority });
    return kase;
  }

  // Called right after a safety event so the alert appears (and notifies) immediately.
  async function raiseForResident(residentId) {
    try {
      const { data: u } = await supabase.from('User').select('barangay_id').eq('user_id', residentId).maybeSingle();
      if (u?.barangay_id) await syncBarangay(u.barangay_id);
    } catch (err) {
      console.error('[risk] could not raise alert:', err.message);
    }
  }

  // Reminders: follow-ups due within a day, and urgent cases untouched for 48h.
  async function runReminders() {
    try {
      const { data: barangays } = await supabase.from('Barangay').select('barangay_id');
      for (const b of barangays || []) await syncBarangay(b.barangay_id).catch(() => {});
      const tomorrow = addDays(ymd(new Date()), 1);
      const { data: due } = await supabase.from('Risk_Case').select('case_id, barangay_id, follow_up_due')
        .in('status', OPEN).lte('follow_up_due', tomorrow).is('due_reminder_sent_at', null);
      for (const k of due || []) {
        await notifyBarangay(k.barangay_id, 'Follow-up due soon', `A case follow-up is due on ${k.follow_up_due}. Open the case to record it.`, `/lgu/risk-alerts?case=${k.case_id}`);
        await supabase.from('Risk_Case').update({ due_reminder_sent_at: new Date().toISOString() }).eq('case_id', k.case_id);
      }
      const stale = new Date(Date.now() - 48 * 3600000).toISOString();
      const { data: urgent } = await supabase.from('Risk_Case').select('case_id, barangay_id, updated_at, stale_reminder_sent_at')
        .in('status', OPEN).in('priority', ['critical', 'high']).lt('updated_at', stale);
      for (const k of urgent || []) {
        if (k.stale_reminder_sent_at && new Date(k.stale_reminder_sent_at) > new Date(Date.now() - 24 * 3600000)) continue;
        await notifyBarangay(k.barangay_id, 'Unresolved high-priority case', 'A high-priority case has had no update for 2 days. Please review it.', `/lgu/risk-alerts?case=${k.case_id}`);
        await supabase.from('Risk_Case').update({ stale_reminder_sent_at: new Date().toISOString() }).eq('case_id', k.case_id);
      }
    } catch (err) {
      console.error('[risk] reminders skipped:', err.message);
    }
  }
  setTimeout(runReminders, 20000);
  setInterval(runReminders, 30 * 60 * 1000);

  // ---------------------------------------------------------------------------
  // Helpers for the routes
  // ---------------------------------------------------------------------------
  function resolveRange(q) {
    const today = ymd(new Date());
    if (q.range === 'today') return { key: 'today', from: today, to: today };
    if (q.range === 'month') return { key: 'month', from: addDays(today, -29), to: today };
    if (q.range === 'custom') {
      const ok = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
      if (ok(q.from) && ok(q.to) && q.from <= q.to && q.to <= today) {
        const days = (new Date(`${q.to}T12:00:00Z`) - new Date(`${q.from}T12:00:00Z`)) / 86400000;
        if (days <= 366) return { key: 'custom', from: q.from, to: q.to };
      }
      return null;
    }
    return { key: 'week', from: addDays(today, -6), to: today };
  }

  async function ownCase(req, res) {
    const barangayId = await getOwnBarangayId(req.user.user_id);
    const { data: kase } = await supabase.from('Risk_Case').select('*').eq('case_id', req.params.id).maybeSingle();
    if (!kase || Number(kase.barangay_id) !== Number(barangayId)) {
      res.status(404).json({ error: 'Case not found' });
      return null;
    }
    return kase;
  }
  const isOpen = (k) => OPEN.includes(k.status);
  async function updateCase(caseId, patch) {
    return supabase.from('Risk_Case').update({ ...patch, updated_at: new Date().toISOString() }).eq('case_id', caseId).select('*').single();
  }

  // Open cases by resident, for Manage Residents.
  async function openCasesByResident(barangayId) {
    const { data } = await supabase.from('Risk_Case').select('case_id, resident_id, priority, status, assigned_to').eq('barangay_id', barangayId).in('status', OPEN);
    return new Map((data || []).map((k) => [k.resident_id, k]));
  }

  // ---------------------------------------------------------------------------
  // Barangay Administrator routes
  // ---------------------------------------------------------------------------
  const lgu = [requireAuth, requireRole('lgu')];

  // GET /lgu/me/risk-center?range=today|week|month|custom&from&to
  app.get('/lgu/me/risk-center', ...lgu, async (req, res) => {
    const range = resolveRange(req.query);
    if (!range) return res.status(400).json({ error: 'Choose a valid date range (up to one year, not in the future).' });
    try {
      const barangayId = await getOwnBarangayId(req.user.user_id);
      if (!barangayId) return res.status(404).json({ error: 'Account not found' });
      await syncBarangay(barangayId);

      const fromIso = dayStartIso(range.from);
      const toIso = dayEndIso(range.to);
      const [{ data: residents }, { data: alerts }, { data: cases }, { data: referrals }] = await Promise.all([
        supabase.from('User').select('user_id, name, status').eq('role', 'resident').eq('barangay_id', barangayId),
        supabase.from('Risk_Alert').select('*').eq('barangay_id', barangayId).gte('occurred_at', fromIso).lte('occurred_at', toIso).order('occurred_at', { ascending: false }),
        supabase.from('Risk_Case').select('*').eq('barangay_id', barangayId).order('opened_at', { ascending: false }),
        supabase.from('Risk_Referral').select('referral_id, case_id, status, created_at, responded_at').eq('barangay_id', barangayId),
      ]);
      const caseIds = (cases || []).map((k) => k.case_id);
      const { data: events } = caseIds.length
        ? await supabase.from('Risk_Case_Event').select('case_id, action, created_at').in('case_id', caseIds).gte('created_at', fromIso).lte('created_at', toIso)
        : { data: [] };
      const nameOf = new Map((residents || []).map((r) => [r.user_id, r.name]));
      const caseById = new Map((cases || []).map((k) => [k.case_id, k]));
      const openCases = (cases || []).filter(isOpen);
      // Lists show a reference ID and initials only; the full name is in the case view.
      const who = (id) => ({ resident_ref: refId(id), resident_initials: initials(nameOf.get(id)) });

      // Alerts over time (daily up to 31 days, weekly beyond) by priority.
      const days = Math.round((new Date(`${range.to}T12:00:00Z`) - new Date(`${range.from}T12:00:00Z`)) / 86400000) + 1;
      const step = days <= 31 ? 1 : 7;
      const buckets = [];
      for (let s = range.from; s <= range.to; s = addDays(s, step)) {
        const e = [addDays(s, step - 1), range.to].sort()[0];
        const inB = (alerts || []).filter((a) => { const d = ymd(new Date(a.occurred_at)); return d >= s && d <= e; });
        const fmt = (x) => new Date(`${x}T12:00:00+08:00`).toLocaleDateString('en-PH', { timeZone: TZ, month: 'short', day: 'numeric' });
        buckets.push({
          label: fmt(s), range_label: s === e ? fmt(s) : `${fmt(s)} – ${fmt(e)}`,
          ...Object.fromEntries(PRIORITIES.map((p) => [p, inB.filter((a) => a.priority === p).length])),
        });
      }
      const inRangeDate = (t) => t && t >= fromIso && t <= toIso;

      res.json({
        range: { ...range, label: `${range.from} to ${range.to}` },
        summary: {
          registered_residents: (residents || []).length,
          flagged_residents: new Set(openCases.map((k) => k.resident_id)).size,
          high_priority_cases: openCases.filter((k) => ['critical', 'high'].includes(k.priority)).length,
          pending_follow_ups: openCases.length,
        },
        alerts: (alerts || []).map((a) => ({
          alert_id: a.alert_id, case_id: a.case_id, ...who(a.resident_id), priority: a.priority, source: a.source,
          source_label: SOURCE_LABEL[a.source], occurred_at: a.occurred_at, reviewed: Boolean(a.reviewed_at),
          case_status: caseById.get(a.case_id)?.status || null, assigned_to: caseById.get(a.case_id)?.assigned_to || null,
        })),
        cases: (cases || []).filter((k) => isOpen(k) || inRangeDate(k.closed_at) || inRangeDate(k.resolved_at)).map((k) => ({
          case_id: k.case_id, ...who(k.resident_id), priority: k.priority, status: k.status, status_label: STATUS_LABEL[k.status],
          assigned_to: k.assigned_to, follow_up_due: k.follow_up_due, opened_at: k.opened_at, updated_at: k.updated_at,
          sources: [...new Set((alerts || []).filter((a) => a.case_id === k.case_id).map((a) => SOURCE_LABEL[a.source]))],
        })),
        analytics: {
          alerts_over_time: buckets,
          alerts_by_priority: Object.fromEntries(PRIORITIES.map((p) => [p, (alerts || []).filter((a) => a.priority === p).length])),
          open_by_priority: Object.fromEntries(PRIORITIES.map((p) => [p, openCases.filter((k) => k.priority === p).length])),
          follow_ups_completed: (events || []).filter((e) => e.action === 'follow_up_recorded').length,
          pending_referrals: (referrals || []).filter((r) => r.status === 'pending').length,
          cases_resolved: (cases || []).filter((k) => inRangeDate(k.resolved_at) || inRangeDate(k.closed_at)).length,
        },
        status_labels: STATUS_LABEL,
      });
    } catch (err) {
      console.error('[risk center]', err.message);
      res.status(500).json({ error: /Risk_/.test(err.message) ? 'Run db/risk_case_management.sql to enable case management.' : 'Could not load risk alerts.' });
    }
  });

  // GET /lgu/me/risk-summary?range=week|month|quarter -- Risk Alerts SUMMARY for
  // GAD and SK personnel (and the Administrator). Totals only: no names,
  // reference IDs, initials, case details or links to residents. Any count
  // under 5 is shown as "fewer than 5" so nobody can be singled out.
  // SK's youth group follows the SK age range (15-30).
  const SUMMARY_MIN = 5;
  const SUMMARY_DAYS = { week: 7, month: 30, quarter: 90 };
  const hide = (n) => (n >= SUMMARY_MIN ? n : null); // null = fewer than 5
  function ageOn(birthdate, today) {
    if (!birthdate) return null;
    const [by, bm, bd] = String(birthdate).slice(0, 10).split('-').map(Number);
    const [ty, tm, td] = today.split('-').map(Number);
    return ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
  }
  app.get('/lgu/me/risk-summary', ...lgu, async (req, res) => {
    const key = SUMMARY_DAYS[req.query.range] ? req.query.range : 'month';
    const days = SUMMARY_DAYS[key];
    try {
      const barangayId = await getOwnBarangayId(req.user.user_id);
      if (!barangayId) return res.status(404).json({ error: 'Account not found' });
      await syncBarangay(barangayId);
      const today = ymd(new Date());
      const from = addDays(today, -(days - 1));
      const prevFrom = addDays(from, -days);
      const [{ data: residents }, { data: alerts }, { data: cases }] = await Promise.all([
        supabase.from('User').select('user_id, birthdate').eq('role', 'resident').eq('barangay_id', barangayId),
        supabase.from('Risk_Alert').select('resident_id, priority, occurred_at').eq('barangay_id', barangayId).gte('occurred_at', dayStartIso(prevFrom)).lte('occurred_at', dayEndIso(today)),
        supabase.from('Risk_Case').select('resident_id, priority, status').eq('barangay_id', barangayId),
      ]);
      const inPeriod = (alerts || []).filter((a) => ymd(new Date(a.occurred_at)) >= from);
      const inPrev = (alerts || []).filter((a) => ymd(new Date(a.occurred_at)) < from);
      const open = (cases || []).filter((k) => !['resolved', 'closed'].includes(k.status));
      const birth = new Map((residents || []).map((r) => [r.user_id, r.birthdate]));
      const groupOf = (id) => {
        const age = ageOn(birth.get(id), today);
        if (age == null) return 'unknown';
        return age >= 15 && age <= 30 ? 'youth' : age > 30 ? 'adult' : 'unknown';
      };
      const uniq = (rows) => new Set(rows.map((r) => r.resident_id));
      const flagged = uniq(inPeriod);
      const byGroup = { youth: 0, adult: 0, unknown: 0 };
      flagged.forEach((id) => { byGroup[groupOf(id)] += 1; });
      const total = inPeriod.length; const prevTotal = inPrev.length;
      // Weekly totals for the last 8 weeks (each hidden when under 5).
      const weeks = [];
      for (let i = 7; i >= 0; i -= 1) {
        const ws = addDays(today, -(i * 7 + 6)); const we = addDays(today, -(i * 7));
        weeks.push({ from: ws, to: we, alerts: 0 });
      }
      // The 8-week chart needs its own wider query.
      const { data: wide } = await supabase.from('Risk_Alert').select('occurred_at').eq('barangay_id', barangayId).gte('occurred_at', dayStartIso(addDays(today, -55)));
      for (const w of weeks) w.alerts = hide((wide || []).filter((a) => { const d = ymd(new Date(a.occurred_at)); return d >= w.from && d <= w.to; }).length);

      res.json({
        range: { key, from, to: today, days },
        min_group_size: SUMMARY_MIN,
        registered_residents: (residents || []).length,
        alerts: { total: hide(total), ...Object.fromEntries(PRIORITIES.map((p) => [p, hide(inPeriod.filter((a) => a.priority === p).length)])) },
        high_and_critical: hide(inPeriod.filter((a) => ['high', 'critical'].includes(a.priority)).length),
        residents_with_alerts: hide(flagged.size),
        open_cases: hide(open.length),
        open_high_and_critical: hide(open.filter((k) => ['high', 'critical'].includes(k.priority)).length),
        // Change vs the previous period of the same length, only when both are large enough to share.
        trend: total >= SUMMARY_MIN && prevTotal >= SUMMARY_MIN ? { previous: prevTotal, change_pct: Math.round(((total - prevTotal) / prevTotal) * 100) } : null,
        by_age_group: { youth: hide(byGroup.youth), adult: hide(byGroup.adult), unknown: hide(byGroup.unknown) },
        weekly: weeks,
      });
    } catch (err) {
      console.error('[risk summary]', err.message);
      res.status(500).json({ error: 'Could not load the risk alerts summary.' });
    }
  });

  // GET /lgu/me/risk-cases/:id -- the case, with the resident's identity for
  // authorized safety follow-up (this view is recorded in the audit log).
  app.get('/lgu/me/risk-cases/:id', ...lgu, async (req, res) => {
    const kase = await ownCase(req, res);
    if (!kase) return;
    const [{ data: resident }, { data: alerts }, { data: events }, { data: referrals }, { data: lastMood }] = await Promise.all([
      supabase.from('User').select('user_id, name, email, status, created_at').eq('user_id', kase.resident_id).maybeSingle(),
      supabase.from('Risk_Alert').select('alert_id, source, priority, occurred_at, reviewed_at').eq('case_id', kase.case_id).order('occurred_at', { ascending: false }),
      supabase.from('Risk_Case_Event').select('event_id, actor_user_id, action, note, details, created_at').eq('case_id', kase.case_id).order('created_at', { ascending: false }),
      supabase.from('Risk_Referral').select('referral_id, psychologist_id, note, status, response_note, created_at, responded_at').eq('case_id', kase.case_id).order('created_at', { ascending: false }),
      supabase.from('Mood_Entry').select('entry_date').eq('user_id', kase.resident_id).order('entry_date', { ascending: false }).limit(1),
    ]);
    const psychIds = [...new Set((referrals || []).map((r) => r.psychologist_id))];
    const { data: psychs } = psychIds.length ? await supabase.from('Psychologist').select('psychologist_id, User(name)').in('psychologist_id', psychIds) : { data: [] };
    const psychName = new Map((psychs || []).map((p) => [p.psychologist_id, p.User?.name]));
    const actorIds = [...new Set((events || []).map((e) => e.actor_user_id).filter(Boolean))];
    const { data: actors } = actorIds.length ? await supabase.from('User').select('user_id, name').in('user_id', actorIds) : { data: [] };
    const actorName = new Map((actors || []).map((a) => [a.user_id, a.name]));
    res.json({
      case: { ...kase, status_label: STATUS_LABEL[kase.status] },
      resident: resident && {
        resident_ref: refId(resident.user_id), name: resident.name, email: resident.email,
        account_status: resident.status, registered_at: resident.created_at, last_check_in: lastMood?.[0]?.entry_date || null,
      },
      alerts: (alerts || []).map((a) => ({ ...a, source_label: SOURCE_LABEL[a.source] })),
      history: (events || []).map((e) => ({ ...e, actor: e.actor_user_id ? actorName.get(e.actor_user_id) || 'Barangay office' : 'OpenUp (automatic)' })),
      referrals: (referrals || []).map((r) => ({ ...r, psychologist: psychName.get(r.psychologist_id) || 'Psychologist' })),
      privacy_note: 'Journals, recordings, AI conversations, assessment answers and session notes are never shown here.',
    });
  });

  const caseAction = (path, handler) => app.post(`/lgu/me/risk-cases/:id/${path}`, ...lgu, async (req, res) => {
    const kase = await ownCase(req, res);
    if (!kase) return;
    try { await handler(req, res, kase); } catch (err) {
      console.error(`[risk ${path}]`, err.message);
      res.status(500).json({ error: 'Could not update the case.' });
    }
  });
  const requireOpen = (kase, res) => {
    if (isOpen(kase)) return true;
    res.status(409).json({ error: 'This case is already resolved or closed.' });
    return false;
  };

  caseAction('review', async (req, res, kase) => {
    if (!requireOpen(kase, res)) return;
    const now = new Date().toISOString();
    const { data } = await updateCase(kase.case_id, { reviewed_at: kase.reviewed_at || now, ...(kase.status === 'new' ? { status: 'under_review' } : {}) });
    await supabase.from('Risk_Alert').update({ reviewed_at: now }).eq('case_id', kase.case_id).is('reviewed_at', null);
    await logEvent(kase.case_id, req.user.user_id, 'reviewed', clean(req.body?.note) || null);
    res.json(data);
  });

  caseAction('assign', async (req, res, kase) => {
    if (!requireOpen(kase, res)) return;
    const assignee = clean(req.body?.assigned_to, 120);
    const due = req.body?.follow_up_due;
    if (!assignee) return res.status(400).json({ error: 'Enter the name of the staff member responsible.' });
    if (due && (!/^\d{4}-\d{2}-\d{2}$/.test(due) || due < ymd(new Date()))) return res.status(400).json({ error: 'The follow-up date must be today or later.' });
    const { data } = await updateCase(kase.case_id, { assigned_to: assignee, follow_up_due: due || null, due_reminder_sent_at: null, status: kase.status === 'referred' || kase.status === 'awaiting_response' ? kase.status : 'follow_up_assigned', reviewed_at: kase.reviewed_at || new Date().toISOString() });
    await logEvent(kase.case_id, req.user.user_id, 'assigned', clean(req.body?.note) || null, { assigned_to: assignee, follow_up_due: due || null });
    await notifyUser(req.user.user_id, 'Follow-up assigned', `A case was assigned to ${assignee}${due ? `, due ${due}` : ''}.`, `/lgu/risk-alerts?case=${kase.case_id}`);
    res.json(data);
  });

  caseAction('follow-up', async (req, res, kase) => {
    if (!requireOpen(kase, res)) return;
    const note = clean(req.body?.note, 2000);
    if (!note) return res.status(400).json({ error: 'Describe the follow-up (no private conversation details).' });
    const next = req.body?.next_status;
    if (next && !['under_review', 'follow_up_assigned', 'awaiting_response'].includes(next)) return res.status(400).json({ error: 'Invalid next status.' });
    const { data } = await updateCase(kase.case_id, { ...(next ? { status: next } : {}), reviewed_at: kase.reviewed_at || new Date().toISOString() });
    await logEvent(kase.case_id, req.user.user_id, 'follow_up_recorded', note, next ? { status: next } : null);
    res.json(data);
  });

  caseAction('refer', async (req, res, kase) => {
    if (!requireOpen(kase, res)) return;
    if (req.body?.consent_confirmed !== true) return res.status(400).json({ error: 'Confirm that the resident agreed to the referral, or that it is an urgent safety referral.' });
    const psychologistId = Number(req.body?.psychologist_id);
    const { data: psych } = await supabase.from('Psychologist').select('psychologist_id, user_id, is_verified').eq('psychologist_id', psychologistId).maybeSingle();
    if (!psych || !psych.is_verified) return res.status(400).json({ error: 'Choose a verified psychologist.' });
    const { data: pending } = await supabase.from('Risk_Referral').select('referral_id').eq('case_id', kase.case_id).eq('status', 'pending').limit(1);
    if (pending?.length) return res.status(409).json({ error: 'This case already has a referral waiting for a response.' });
    const note = clean(req.body?.note, 1000);
    const { data: referral, error } = await supabase.from('Risk_Referral').insert([{
      case_id: kase.case_id, barangay_id: kase.barangay_id, resident_id: kase.resident_id, psychologist_id: psychologistId,
      note: note || null, created_by: req.user.user_id,
    }]).select('*').single();
    if (error) throw error;
    await updateCase(kase.case_id, { status: 'referred' });
    await logEvent(kase.case_id, req.user.user_id, 'referred', note || null, { referral_id: referral.referral_id, psychologist_id: psychologistId, consent_confirmed: true });
    const { data: b } = await supabase.from('Barangay').select('name').eq('barangay_id', kase.barangay_id).maybeSingle();
    await notifyUser(psych.user_id, 'New barangay referral', `Barangay ${b?.name || ''} referred a resident to you. Please accept or decline.`, '/psychologist/requests#referrals');
    res.status(201).json(referral);
  });

  caseAction('escalate', async (req, res, kase) => {
    if (!requireOpen(kase, res)) return;
    const note = clean(req.body?.note, 1000);
    if (!note) return res.status(400).json({ error: 'Describe why this needs escalation.' });
    const { data } = await updateCase(kase.case_id, { priority: 'critical', reviewed_at: kase.reviewed_at || new Date().toISOString(), ...(kase.status === 'new' ? { status: 'under_review' } : {}) });
    await logEvent(kase.case_id, req.user.user_id, 'escalated', note, { from: kase.priority, to: 'critical' });
    const { data: admins } = await supabase.from('User').select('user_id').eq('role', 'admin');
    for (const a of admins || []) await notifyUser(a.user_id, 'Barangay escalated a safety concern', 'A barangay office escalated a resident safety case to critical. No personal details are included here.', '/admin/dashboard');
    res.json(data);
  });

  caseAction('resolve', async (req, res, kase) => {
    if (!requireOpen(kase, res)) return;
    const note = clean(req.body?.note, 1000);
    if (!note) return res.status(400).json({ error: 'Describe the outcome before resolving.' });
    const { data } = await updateCase(kase.case_id, { status: 'resolved', resolved_at: new Date().toISOString() });
    await logEvent(kase.case_id, req.user.user_id, 'resolved', note);
    res.json(data);
  });

  caseAction('close', async (req, res, kase) => {
    if (kase.status === 'closed') return res.status(409).json({ error: 'This case is already closed.' });
    const reason = clean(req.body?.reason, 1000);
    if (!reason) return res.status(400).json({ error: 'A reason is required to close a case.' });
    const now = new Date().toISOString();
    const { data } = await updateCase(kase.case_id, { status: 'closed', closed_at: now, close_reason: reason });
    // An office flag behind this case is resolved with it.
    const { data: manual } = await supabase.from('Risk_Alert').select('source_ref').eq('case_id', kase.case_id).eq('source', 'manual_flag');
    if (manual?.length) await supabase.from('LGU_Risk_Flag').update({ status: 'resolved', resolved_at: now }).in('flag_id', manual.map((m) => Number(m.source_ref)));
    await supabase.from('Risk_Referral').update({ status: 'cancelled' }).eq('case_id', kase.case_id).eq('status', 'pending');
    await logEvent(kase.case_id, req.user.user_id, 'closed', reason);
    res.json(data);
  });

  // POST /lgu/me/risk-alerts/:id/review -- mark one alert as seen.
  app.post('/lgu/me/risk-alerts/:id/review', ...lgu, async (req, res) => {
    const barangayId = await getOwnBarangayId(req.user.user_id);
    const { data: alert } = await supabase.from('Risk_Alert').select('*').eq('alert_id', req.params.id).maybeSingle();
    if (!alert || Number(alert.barangay_id) !== Number(barangayId)) return res.status(404).json({ error: 'Alert not found' });
    const now = new Date().toISOString();
    await supabase.from('Risk_Alert').update({ reviewed_at: alert.reviewed_at || now }).eq('alert_id', alert.alert_id);
    if (alert.case_id) {
      const { data: kase } = await supabase.from('Risk_Case').select('*').eq('case_id', alert.case_id).maybeSingle();
      if (kase && kase.status === 'new') await updateCase(kase.case_id, { status: 'under_review', reviewed_at: now });
      await logEvent(alert.case_id, req.user.user_id, 'alert_reviewed', null, { alert_id: alert.alert_id, source: alert.source });
    }
    res.json({ reviewed: true });
  });

  // POST /lgu/me/residents/:id/open-case { priority, reason } -- the office
  // flags one of its residents and opens (or joins) their case.
  app.post('/lgu/me/residents/:residentId/open-case', ...lgu, async (req, res) => {
    const barangayId = await getOwnBarangayId(req.user.user_id);
    const residentId = Number(req.params.residentId);
    const { data: resident } = await supabase.from('User').select('user_id, barangay_id, role').eq('user_id', residentId).maybeSingle();
    if (!resident || resident.role !== 'resident' || Number(resident.barangay_id) !== Number(barangayId)) return res.status(404).json({ error: 'Resident not found in your barangay' });
    const priority = PRIORITIES.includes(req.body?.priority) ? req.body.priority : 'moderate';
    const reason = clean(req.body?.reason, 500);
    if (!reason) return res.status(400).json({ error: 'Give the reason for raising a case (no private conversation details).' });
    const { data: flag, error } = await supabase.from('LGU_Risk_Flag').insert([{ resident_id: residentId, barangay_id: barangayId, flagged_by: req.user.user_id, reason }]).select('flag_id').single();
    if (error) return res.status(500).json({ error: 'Could not flag this resident.' });
    await syncBarangay(barangayId);
    const { data: alert } = await supabase.from('Risk_Alert').select('alert_id, case_id').eq('source', 'manual_flag').eq('source_ref', String(flag.flag_id)).maybeSingle();
    if (alert) {
      await supabase.from('Risk_Alert').update({ priority }).eq('alert_id', alert.alert_id);
      const { data: kase } = await supabase.from('Risk_Case').select('*').eq('case_id', alert.case_id).maybeSingle();
      const { data: caseAlerts } = await supabase.from('Risk_Alert').select('alert_id').eq('case_id', alert.case_id);
      // A case opened by this flag takes the chosen priority; an existing case
      // is only ever raised, never lowered, by a new flag.
      if (kase && (caseAlerts?.length === 1 || RANK[priority] > RANK[kase.priority])) await updateCase(kase.case_id, { priority });
      await logEvent(alert.case_id, req.user.user_id, 'flagged_by_office', reason, { priority });
    }
    res.status(201).json({ case_id: alert?.case_id || null });
  });

  // PATCH /lgu/me/residents/:id/status { status: 'active'|'suspended', reason }
  app.patch('/lgu/me/residents/:residentId/status', ...lgu, async (req, res) => {
    const barangayId = await getOwnBarangayId(req.user.user_id);
    const residentId = Number(req.params.residentId);
    const next = req.body?.status;
    if (!['active', 'suspended'].includes(next)) return res.status(400).json({ error: "status must be 'active' or 'suspended'" });
    const reason = clean(req.body?.reason, 500);
    if (next === 'suspended' && !reason) return res.status(400).json({ error: 'Give the reason for deactivating this account.' });
    const { data: resident } = await supabase.from('User').select('user_id, barangay_id, role, status').eq('user_id', residentId).maybeSingle();
    if (!resident || resident.role !== 'resident' || Number(resident.barangay_id) !== Number(barangayId)) return res.status(404).json({ error: 'Resident not found in your barangay' });
    if (resident.status === next) return res.status(409).json({ error: `This account is already ${next === 'suspended' ? 'deactivated' : 'active'}.` });
    const { error } = await supabase.from('User').update({ status: next }).eq('user_id', residentId);
    if (error) return res.status(500).json({ error: 'Could not update the account.' });
    res.json({ user_id: residentId, status: next });
  });

  // GET /lgu/me/referral-psychologists -- verified psychologists to refer to.
  app.get('/lgu/me/referral-psychologists', ...lgu, async (req, res) => {
    const { data: psychs, error } = await supabase.from('Psychologist')
      .select('psychologist_id, user_id, professional_title, specialties, languages, consultation_types, is_available, User(name)')
      .eq('is_verified', true);
    if (error) return res.status(500).json({ error: 'Could not load psychologists.' });
    const ids = psychs.map((p) => p.psychologist_id);
    const [{ data: slots }, { data: pending }] = await Promise.all([
      ids.length ? supabase.from('Psychologist_Availability').select('psychologist_id, day_of_week, start_time, end_time').in('psychologist_id', ids) : { data: [] },
      ids.length ? supabase.from('Risk_Referral').select('psychologist_id').in('psychologist_id', ids).eq('status', 'pending') : { data: [] },
    ]);
    const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const t = (s) => String(s || '').slice(0, 5);
    res.json(psychs.map((p) => ({
      psychologist_id: p.psychologist_id,
      name: p.User?.name,
      title: p.professional_title,
      specialties: Array.isArray(p.specialties) ? p.specialties : [],
      languages: Array.isArray(p.languages) ? p.languages : [],
      consultation_types: Array.isArray(p.consultation_types) ? p.consultation_types : [],
      accepting_requests: p.is_available !== false,
      weekly_hours: (slots || []).filter((s) => s.psychologist_id === p.psychologist_id).sort((a, b) => a.day_of_week - b.day_of_week)
        .map((s) => `${DAY[s.day_of_week] ?? s.day_of_week} ${t(s.start_time)}–${t(s.end_time)}`),
      pending_referrals: (pending || []).filter((r) => r.psychologist_id === p.psychologist_id).length,
    })).sort((a, b) => Number(b.accepting_requests) - Number(a.accepting_requests)));
  });

  // ---------------------------------------------------------------------------
  // Psychologist side: barangay referrals
  // ---------------------------------------------------------------------------
  const psychOf = async (userId) => (await supabase.from('Psychologist').select('psychologist_id').eq('user_id', userId).maybeSingle()).data;

  app.get('/psychologists/me/referrals', requireAuth, requireRole('psychologist'), async (req, res) => {
    const psych = await psychOf(req.user.user_id);
    if (!psych) return res.status(404).json({ error: 'No psychologist profile found for this account' });
    const { data, error } = await supabase.from('Risk_Referral').select('*').eq('psychologist_id', psych.psychologist_id).order('created_at', { ascending: false }).limit(50);
    if (error) return res.json([]);
    const residentIds = [...new Set(data.map((r) => r.resident_id))];
    const barangayIds = [...new Set(data.map((r) => r.barangay_id))];
    const [{ data: residents }, { data: barangays }, { data: cases }] = await Promise.all([
      residentIds.length ? supabase.from('User').select('user_id, name').in('user_id', residentIds) : { data: [] },
      barangayIds.length ? supabase.from('Barangay').select('barangay_id, name').in('barangay_id', barangayIds) : { data: [] },
      data.length ? supabase.from('Risk_Case').select('case_id, priority').in('case_id', data.map((r) => r.case_id)) : { data: [] },
    ]);
    const lguContacts = {};
    for (const bid of barangayIds) {
      const lguId = await getLguUserIdForBarangay(bid);
      if (lguId) lguContacts[bid] = (await supabase.from('User').select('email').eq('user_id', lguId).maybeSingle()).data?.email || null;
    }
    const rName = new Map((residents || []).map((r) => [r.user_id, r.name]));
    const bName = new Map((barangays || []).map((b) => [b.barangay_id, b.name]));
    const prio = new Map((cases || []).map((k) => [k.case_id, k.priority]));
    // Only what a psychologist needs to respond: who, which barangay, how urgent, the office's note.
    res.json(data.map((r) => ({
      referral_id: r.referral_id, status: r.status, created_at: r.created_at, responded_at: r.responded_at,
      resident_name: rName.get(r.resident_id) || 'Resident', resident_ref: refId(r.resident_id),
      barangay: bName.get(r.barangay_id) || null, barangay_contact: lguContacts[r.barangay_id] || null,
      priority: prio.get(r.case_id) || null, note: r.note, response_note: r.response_note,
    })));
  });

  app.post('/psychologists/me/referrals/:id/respond', requireAuth, requireRole('psychologist'), async (req, res) => {
    const psych = await psychOf(req.user.user_id);
    const { data: ref } = await supabase.from('Risk_Referral').select('*').eq('referral_id', req.params.id).maybeSingle();
    if (!psych || !ref || ref.psychologist_id !== psych.psychologist_id) return res.status(404).json({ error: 'Referral not found' });
    if (ref.status !== 'pending') return res.status(409).json({ error: 'This referral was already answered or cancelled.' });
    const decision = req.body?.decision;
    if (!['accepted', 'declined'].includes(decision)) return res.status(400).json({ error: "decision must be 'accepted' or 'declined'" });
    const note = clean(req.body?.note, 500);
    if (decision === 'declined' && !note) return res.status(400).json({ error: 'Give a short reason so the barangay can refer elsewhere.' });
    const now = new Date().toISOString();
    const { data } = await supabase.from('Risk_Referral').update({ status: decision, response_note: note || null, responded_at: now }).eq('referral_id', ref.referral_id).select('*').single();
    const { data: kase } = await supabase.from('Risk_Case').select('*').eq('case_id', ref.case_id).maybeSingle();
    if (kase && isOpen(kase)) await updateCase(kase.case_id, { status: decision === 'accepted' ? 'awaiting_response' : 'under_review' });
    await logEvent(ref.case_id, req.user.user_id, decision === 'accepted' ? 'referral_accepted' : 'referral_declined', note || null, { referral_id: ref.referral_id });
    await notifyBarangay(ref.barangay_id, decision === 'accepted' ? 'Referral accepted' : 'Referral declined',
      decision === 'accepted' ? 'A psychologist accepted your referral. Open the case for next steps.' : 'A psychologist declined your referral. Open the case to refer elsewhere.',
      `/lgu/risk-alerts?case=${ref.case_id}`);
    res.json(data);
  });

  return { raiseForResident, syncBarangay, openCasesByResident, refId, STATUS_LABEL };
}

module.exports = { createRiskModule };
