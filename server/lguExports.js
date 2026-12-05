// GET /lgu/me/export/:module?from=YYYY-MM-DD&to=YYYY-MM-DD  (omit both = all records)
//
// Period-filtered data behind the barangay "Export Report" dialog, for the
// modules whose on-screen views use fixed windows. Always the signed-in LGU
// account's own barangay (resolved server-side). Each module filters on its own
// real timestamp, in Philippine time:
//   dashboard        everything below, as headline indicators
//   monitoring       mood check-ins / assessments / risk signals per day|week|month
//   wellness         Community Wellness Index per day|week|month
//   risk-cases       Risk_Case.opened_at
//   residents        User.created_at (registration date)
//   subscription     Subscription_History.created_at + Subscription_Request.requested_at
//   ai               Voice_Journal / AI_Detection_Log / crisis Booking / Crisis_Requests / AI_Rating timestamps
//   governance       User_Consent_Event.created_at + this office's Audit_Log.created_at
//   psychologists    sessions with this barangay's residents, by session date
// Small-group rules match the pages: monitoring counts under 5 are shown as
// "Fewer than 5", and a wellness index needs at least MIN_GROUP_SIZE residents.

const TZ = 'Asia/Manila';
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const ymdOf = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ });
const addDays = (s, n) => ymdOf(new Date(new Date(`${s}T12:00:00+08:00`).getTime() + n * 86400000));
const isoStart = (s) => new Date(`${s}T00:00:00+08:00`).toISOString();
const fmtDay = (s, o = { month: 'short', day: 'numeric', year: 'numeric' }) => new Date(`${s}T12:00:00+08:00`).toLocaleDateString('en-PH', { timeZone: TZ, ...o });
const fmtTs = (t) => new Date(t).toLocaleString('en-PH', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const peso = (n) => Number(n || 0).toFixed(2);
const MIN_MONITORED = 5;
const people = (n) => (n > 0 && n < MIN_MONITORED ? `Fewer than ${MIN_MONITORED}` : n);

const SUB_ACTION = {
  subscribed: 'Subscribed', renewed: 'Renewed', plan_changed: 'Plan changed', status_changed: 'Status changed',
  request_submitted: 'Renewal request submitted', request_approved: 'Request approved', request_rejected: 'Request rejected',
  request_cancelled: 'Request cancelled', payment_submitted: 'Payment details submitted', payment_verified: 'Payment verified',
  activated: 'Subscription activated', credits_issued: 'Care Credits issued', expired: 'Subscription expired',
};
const PRIORITY = { critical: 'Critical', high: 'High', moderate: 'Moderate', low: 'Low' };

// Buckets for trend tables: daily up to 14 days, weekly (Mon-Sun) up to ~4 months, else monthly.
function bucketsFor(from, to) {
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
  const out = [];
  if (days <= 14) {
    for (let d = from; d <= to; d = addDays(d, 1)) out.push({ start: d, end: d, label: fmtDay(d) });
  } else if (days <= 124) {
    let d = addDays(from, -((new Date(`${from}T12:00:00+08:00`).getUTCDay() + 6) % 7));
    while (d <= to) {
      const s = d < from ? from : d; const e = addDays(d, 6) > to ? to : addDays(d, 6);
      out.push({ start: s, end: e, label: `Week of ${fmtDay(s, { month: 'short', day: 'numeric' })}` });
      d = addDays(d, 7);
    }
  } else {
    let [y, m] = from.split('-').map(Number);
    for (;;) {
      const first = `${y}-${String(m).padStart(2, '0')}-01`;
      const last = ymdOf(new Date(Date.UTC(y, m, 0, 4)));
      const s = first < from ? from : first; const e = last > to ? to : last;
      out.push({ start: s, end: e, label: fmtDay(first, { month: 'long', year: 'numeric' }) });
      if (last >= to) break;
      m += 1; if (m > 12) { m = 1; y += 1; }
    }
  }
  return out;
}

function createLguExports({
  supabase, app, requireAuth, requireRole, getOwnBarangayId, fetchAllRows,
  wellnessIndexFrom, minGroupSize, getActiveManualFlagsByResident, activityLabel, riskStatusLabel,
}) {
  app.get('/lgu/me/export/:module', requireAuth, requireRole('lgu'), async (req, res) => {
    const { from, to } = req.query;
    const all = !from && !to;
    if (!all) {
      if (!YMD.test(from || '') || !YMD.test(to || '')) return res.status(400).json({ error: 'Dates must look like YYYY-MM-DD.' });
      if (to < from) return res.status(400).json({ error: 'The end date cannot be earlier than the start date.' });
    }
    try {
      const barangayId = await getOwnBarangayId(req.user.user_id);
      if (!barangayId) return res.status(404).json({ error: 'Account not found' });
      const { data: brgy } = await supabase.from('Barangay').select('name, city').eq('barangay_id', barangayId).maybeSingle();
      const { data: residents, error: rErr } = await supabase.from('User').select('user_id, name, status, created_at').eq('role', 'resident').eq('barangay_id', barangayId);
      if (rErr) throw rErr;
      const ids = residents.map((r) => r.user_id);
      const idFilter = ids.length ? ids : [0];
      const nameOf = new Map(residents.map((r) => [r.user_id, r.name]));
      // Timestamp filters (query-side) and a JS check for date-only columns.
      const lo = all ? null : isoStart(from);
      const hi = all ? null : isoStart(addDays(to, 1));
      const ranged = (q, col) => (all ? q : q.gte(col, lo).lt(col, hi));
      const inPeriod = (t) => all || (ymdOf(t) >= from && ymdOf(t) <= to);
      const fetchRows = (build) => fetchAllRows(build);

      const mod = req.params.module;
      const out = { barangay: brgy?.name || null, city: brgy?.city || null };

      if (mod === 'residents') {
        const [moods, cases, manual] = await Promise.all([
          fetchRows(() => supabase.from('Mood_Entry').select('user_id, entry_date').in('user_id', idFilter).order('entry_date', { ascending: false })),
          supabase.from('Risk_Case').select('resident_id, status, priority').eq('barangay_id', barangayId).not('status', 'in', '(resolved,closed)'),
          getActiveManualFlagsByResident().catch(() => new Map()),
        ]);
        const lastCheck = new Map();
        for (const m of moods) if (!lastCheck.has(m.user_id)) lastCheck.set(m.user_id, m.entry_date);
        const openCase = new Map((cases.data || []).map((c) => [c.resident_id, c]));
        const rows = residents.filter((r) => inPeriod(r.created_at)).sort((a, b) => a.name.localeCompare(b.name));
        out.rows = rows.map((r) => ({
          name: r.name, registered: r.created_at, account_status: r.status,
          last_checkin: lastCheck.get(r.user_id) || null,
          flagged: manual.has(r.user_id),
          open_case: openCase.has(r.user_id) ? `${PRIORITY[openCase.get(r.user_id).priority] || ''} · ${riskStatusLabel[openCase.get(r.user_id).status] || openCase.get(r.user_id).status}` : null,
        }));
        out.total_residents = residents.length;
        return res.json(out);
      }

      if (mod === 'risk-cases') {
        const { data, error } = await ranged(supabase.from('Risk_Case').select('*').eq('barangay_id', barangayId), 'opened_at').order('opened_at');
        if (error) throw error;
        out.rows = (data || []).map((c) => ({
          opened: c.opened_at, resident: nameOf.get(c.resident_id) || `Resident #${c.resident_id}`, priority: PRIORITY[c.priority] || c.priority,
          status: riskStatusLabel[c.status] || c.status, assigned_to: c.assigned_to || '', follow_up_due: c.follow_up_due || '',
          resolved: c.resolved_at || c.closed_at || null,
        }));
        return res.json(out);
      }

      if (mod === 'subscription') {
        const [hist, reqs] = await Promise.all([
          ranged(supabase.from('Subscription_History').select('*').eq('barangay_id', barangayId), 'created_at').order('created_at'),
          ranged(supabase.from('Subscription_Request').select('*').eq('barangay_id', barangayId), 'requested_at').order('requested_at'),
        ]);
        if (hist.error) throw hist.error;
        out.history = (hist.data || []).map((h) => ({
          date: h.created_at, action: SUB_ACTION[h.action] || h.action, plan: h.plan_name || '', status: h.status || '',
          price: h.price ?? null, credits: h.care_credits ?? null, by: h.actor_role === 'admin' ? 'OpenUp admin' : h.actor_role === 'system' ? 'System' : 'Barangay office',
        }));
        out.requests = (reqs.data || []).map((r) => ({ date: r.requested_at, plan: r.plan_name, status: r.status, price: r.price ?? null }));
        return res.json(out);
      }

      if (mod === 'psychologists') {
        const [{ data: psychs, error: pErr }, bookings] = await Promise.all([
          supabase.from('Psychologist').select('psychologist_id, credentials, specialties, session_price, years_experience, User(name)').eq('is_verified', true),
          fetchRows(() => ranged(supabase.from('Booking').select('psychologist_id, resident_id, status, completed_at, schedule').in('resident_id', idFilter), 'schedule')),
        ]);
        if (pErr) throw pErr;
        const by = new Map();
        for (const b of bookings) {
          const e = by.get(b.psychologist_id) || { residents: new Set(), requested: 0, completed: 0 };
          e.requested += 1; if (b.status === 'confirmed') e.residents.add(b.resident_id); if (b.completed_at) e.completed += 1;
          by.set(b.psychologist_id, e);
        }
        out.rows = (psychs || []).map((p) => {
          const e = by.get(p.psychologist_id);
          return {
            name: p.User?.name || `Psychologist #${p.psychologist_id}`, credentials: p.credentials || '', specialties: (p.specialties || []).join(', '),
            fee: p.session_price, experience: p.years_experience, residents: e ? e.residents.size : 0, sessions: e ? e.requested : 0, completed: e ? e.completed : 0,
          };
        }).sort((a, b) => b.residents - a.residents || a.name.localeCompare(b.name));
        return res.json(out);
      }

      if (mod === 'governance') {
        const [events, staff] = await Promise.all([
          ranged(supabase.from('User_Consent_Event').select('user_id, action, policy_version, created_at').in('user_id', idFilter), 'created_at').order('created_at'),
          supabase.from('User').select('user_id, name').eq('role', 'lgu').eq('barangay_id', barangayId),
        ]);
        const staffRows = staff.data || [];
        const staffName = new Map(staffRows.map((s) => [s.user_id, s.name]));
        let logs = [];
        if (staffRows.length) {
          const r = await ranged(supabase.from('Audit_Log').select('actor_user_id, action, outcome, created_at').in('actor_user_id', staffRows.map((s) => s.user_id)), 'created_at').order('created_at').limit(5000);
          logs = r.data || [];
        }
        const ACTION = { accepted: 'Accepted the Privacy Policy', declined: 'Declined the Privacy Policy', withdrawn: 'Withdrew consent' };
        const rows = [
          ...(events.error ? [] : events.data || []).map((e) => ({ date: e.created_at, category: 'Resident consent', event: `${ACTION[e.action] || e.action} (v${e.policy_version})`, by: nameOf.get(e.user_id) || 'Resident', outcome: '' })),
          ...logs.map((l) => ({ date: l.created_at, category: 'Office activity', event: activityLabel(l.action), by: staffName.get(l.actor_user_id) || 'Barangay office', outcome: l.outcome === 'failure' ? 'Refused' : 'Done' })).filter((r) => r.event),
        ].sort((a, b) => String(a.date).localeCompare(String(b.date)));
        out.rows = rows;
        out.consent_counts = {
          accepted: rows.filter((r) => r.category === 'Resident consent' && r.event.startsWith('Accepted')).length,
          declined: rows.filter((r) => r.category === 'Resident consent' && r.event.startsWith('Declined')).length,
          withdrawn: rows.filter((r) => r.category === 'Resident consent' && r.event.startsWith('Withdrew')).length,
        };
        return res.json(out);
      }

      // Trend modules need a bounded period.
      if (all) return res.status(400).json({ error: 'Choose a reporting period for this report.' });
      const buckets = bucketsFor(from, to);
      const [moods, assessments, journals, chats, crisisBookings, crisisQueue, ratings, credits, bookings] = await Promise.all([
        fetchRows(() => supabase.from('Mood_Entry').select('user_id, entry_date, mood_level').in('user_id', idFilter).gte('entry_date', from).lte('entry_date', to).order('entry_date')),
        fetchRows(() => ranged(supabase.from('Assessment_Result').select('user_id, created_at, safety_flag').in('user_id', idFilter), 'created_at')),
        fetchRows(() => ranged(supabase.from('Voice_Journal').select('user_id, created_at, risk_flag').in('user_id', idFilter), 'created_at')),
        fetchRows(() => ranged(supabase.from('AI_Detection_Log').select('user_id, created_at, crisis_detected').in('user_id', idFilter), 'created_at')).catch(() => []),
        fetchRows(() => ranged(supabase.from('Booking').select('resident_id, status, schedule').in('resident_id', idFilter).eq('session_type', 'crisis'), 'schedule')),
        fetchRows(() => ranged(supabase.from('Crisis_Requests').select('user_id, status, created_at').in('user_id', idFilter), 'created_at')).catch(() => []),
        fetchRows(() => ranged(supabase.from('AI_Rating').select('user_id, rating, created_at').in('user_id', idFilter), 'created_at')).catch(() => []),
        fetchRows(() => ranged(supabase.from('Care_Credit').select('amount, status, created_at').eq('barangay_id', barangayId), 'created_at')),
        fetchRows(() => ranged(supabase.from('Booking').select('resident_id, status, completed_at, schedule, session_type').in('resident_id', idFilter), 'schedule')),
      ]);
      const inB = (b, day) => day >= b.start && day <= b.end;
      const wellness = (rows) => {
        const latest = new Map();
        for (const m of [...rows].sort((a, b) => String(b.entry_date).localeCompare(String(a.entry_date)))) if (!latest.has(m.user_id)) latest.set(m.user_id, m.mood_level);
        return wellnessIndexFrom(ids, latest);
      };
      const flaggedIn = (b) => new Set([
        ...assessments.filter((a) => a.safety_flag && inB(b, ymdOf(a.created_at))).map((a) => a.user_id),
        ...journals.filter((j) => j.risk_flag && inB(b, ymdOf(j.created_at))).map((j) => j.user_id),
        ...chats.filter((c) => c.crisis_detected && inB(b, ymdOf(c.created_at))).map((c) => c.user_id),
      ]);
      const whole = { start: from, end: to };

      if (mod === 'wellness' || mod === 'monitoring' || mod === 'dashboard') {
        out.trend = buckets.map((b) => {
          const m = moods.filter((x) => inB(b, x.entry_date));
          const monitored = new Set([...m.map((x) => x.user_id), ...assessments.filter((a) => inB(b, ymdOf(a.created_at))).map((a) => a.user_id)]);
          const dist = [1, 2, 3, 4, 5].map((lvl) => m.filter((x) => x.mood_level === lvl).length);
          return {
            label: b.label, checkins: m.length, residents_checked_in: people(new Set(m.map((x) => x.user_id)).size),
            wellness_index: wellness(m), monitored: people(monitored.size), flagged: monitored.size >= MIN_MONITORED ? flaggedIn(b).size : (flaggedIn(b).size ? `Fewer than ${MIN_MONITORED}` : 0),
            crisis_events: crisisBookings.filter((x) => inB(b, ymdOf(x.schedule))).length + crisisQueue.filter((x) => inB(b, ymdOf(x.created_at))).length,
            mood_distribution: dist,
          };
        });
        out.min_group_size = minGroupSize;
      }
      if (mod === 'ai' || mod === 'dashboard') {
        const detections = journals.filter((j) => j.risk_flag).length + chats.filter((c) => c.crisis_detected).length;
        const checks = journals.length + chats.length;
        out.ai = {
          checks, detections, detection_rate: checks ? Math.round((detections / checks) * 1000) / 10 : null,
          escalations_matched: crisisBookings.length, escalations_confirmed: crisisBookings.filter((b) => b.status === 'confirmed').length,
          escalations_queued: crisisQueue.length,
          ratings: ratings.length, rating_avg: ratings.length ? Math.round((ratings.reduce((a, r) => a + r.rating, 0) / ratings.length) * 10) / 10 : null,
        };
        if (mod === 'ai') {
          out.events = [
            ...journals.map((j) => ({ date: j.created_at, source: 'Voice Journal', event: j.risk_flag ? 'Risk detected' : 'No risk detected' })),
            ...chats.map((c) => ({ date: c.created_at, source: 'AI Crisis Companion', event: c.crisis_detected ? 'Crisis detected' : 'No crisis detected' })),
            ...crisisBookings.map((b) => ({ date: b.schedule, source: 'Escalation', event: `Matched with a psychologist (${b.status})` })),
            ...crisisQueue.map((q) => ({ date: q.created_at, source: 'Escalation', event: `Waiting for a psychologist (${q.status})` })),
            ...ratings.map((r) => ({ date: r.created_at, source: 'Resident rating', event: `${r.rating} of 5` })),
          ].sort((a, b) => String(a.date).localeCompare(String(b.date)));
        }
      }
      if (mod === 'dashboard') {
        const used = credits.filter((c) => c.status === 'used');
        out.indicators = [
          ['Registered residents (today)', residents.length],
          ['New registrations in period', residents.filter((r) => inPeriod(r.created_at)).length],
          ['Mood check-ins', moods.length],
          ['Residents who checked in', people(new Set(moods.map((m) => m.user_id)).size)],
          ['Community wellness index (%)', wellness(moods) ?? `Not enough check-ins (needs ${minGroupSize})`],
          ['Wellness assessments taken', assessments.length],
          ['Residents with a risk signal', flaggedIn(whole).size],
          ['Counseling sessions requested', bookings.length],
          ['Sessions confirmed', bookings.filter((b) => b.status === 'confirmed').length],
          ['Sessions completed', bookings.filter((b) => b.completed_at).length],
          ['Crisis escalations', crisisBookings.length + crisisQueue.length],
          ['Care Credits issued', credits.length],
          ['Care Credits issued (PHP)', peso(credits.reduce((a, c) => a + Number(c.amount), 0))],
          ['Care Credits used', used.length],
        ];
      }
      if (!['dashboard', 'wellness', 'monitoring', 'ai'].includes(mod)) return res.status(404).json({ error: 'Unknown report.' });
      return res.json(out);
    } catch (e) {
      console.error('[lgu export]', e.message);
      return res.status(500).json({ error: 'Could not prepare the report.' });
    }
  });
}

module.exports = { createLguExports, bucketsFor };
