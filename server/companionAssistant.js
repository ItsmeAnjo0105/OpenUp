// AI Crisis Companion -- personal OpenUp assistant tools.
//
// The language model never touches the database. It can only ASK for one of
// the narrow lookups below (OpenAI-style "tool calling"); the server runs the
// lookup itself, always scoped to the signed-in resident's own user id taken
// from their login token -- never from anything the model or the message says.
// Each lookup returns only the fields needed to answer, so as little personal
// information as possible is sent to the AI service.

const TZ = 'Asia/Manila';
const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Dates (Philippine time)
// ---------------------------------------------------------------------------
const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: TZ }); // YYYY-MM-DD in Manila
const addDays = (dateStr, n) => {
  const d = new Date(`${dateStr}T12:00:00+08:00`);
  return ymd(new Date(d.getTime() + n * DAY_MS));
};
const weekdayIndex = (dateStr) => new Date(`${dateStr}T12:00:00+08:00`).getUTCDay(); // 0 = Sunday
const fmtDay = (dateStr) => new Date(`${dateStr}T12:00:00+08:00`).toLocaleDateString('en-PH', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const fmtDateTime = (iso) => new Date(iso).toLocaleString('en-PH', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const isDateStr = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

function nowInfo() {
  const now = new Date();
  return {
    today: ymd(now),
    text: now.toLocaleString('en-PH', { timeZone: TZ, weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
  };
}

// Resolves a named period to an inclusive [start, end] date range (Manila).
// Weeks run Monday to Sunday.
function resolvePeriod(period, startDate, endDate) {
  const today = ymd(new Date());
  const mondayOf = (d) => addDays(d, -((weekdayIndex(d) + 6) % 7));
  const monthStart = (d) => `${d.slice(0, 7)}-01`;
  switch (period) {
    case 'today': return { label: 'today', start: today, end: today };
    case 'yesterday': { const y = addDays(today, -1); return { label: 'yesterday', start: y, end: y }; }
    case 'this_week': return { label: 'this week (Monday to today)', start: mondayOf(today), end: today };
    case 'last_week': { const m = addDays(mondayOf(today), -7); return { label: 'last week', start: m, end: addDays(m, 6) }; }
    case 'last_7_days': return { label: 'the last 7 days', start: addDays(today, -6), end: today };
    case 'last_30_days': return { label: 'the last 30 days', start: addDays(today, -29), end: today };
    case 'this_month': return { label: 'this month', start: monthStart(today), end: today };
    case 'last_month': {
      const lastDay = addDays(monthStart(today), -1);
      return { label: 'last month', start: monthStart(lastDay), end: lastDay };
    }
    case 'custom':
      if (isDateStr(startDate) && isDateStr(endDate) && startDate <= endDate) {
        return { label: `${fmtDay(startDate)} to ${fmtDay(endDate)}`, start: startDate, end: endDate };
      }
      return null;
    default: return null;
  }
}

// The period right before, of the same length, for comparisons.
function previousPeriod(p) {
  const len = Math.round((new Date(`${p.end}T12:00:00Z`) - new Date(`${p.start}T12:00:00Z`)) / DAY_MS) + 1;
  return { start: addDays(p.start, -len), end: addDays(p.start, -1) };
}

// ---------------------------------------------------------------------------
// Appointment statuses (mirrors client/src/utils/appointmentStatus.js)
// ---------------------------------------------------------------------------
const STATUS_INFO = {
  pending: 'Pending approval (NOT confirmed yet)',
  awaiting_payment: 'Accepted, awaiting your payment (not confirmed until paid)',
  reschedule_proposed: 'New time proposed by psychologist (you need to accept or decline)',
  reschedule_accepted: 'Reschedule accepted, awaiting your payment',
  confirmed_paid: 'Confirmed',
  completed: 'Completed',
  declined: 'Declined by psychologist',
  reschedule_rejected: 'Reschedule declined (will not go ahead)',
  cancelled: 'Cancelled',
};
function deriveStatus(b) {
  if (b.status === 'cancelled') return 'cancelled';
  if (b.status === 'declined') return 'declined';
  if (b.status === 'reschedule_rejected') return 'reschedule_rejected';
  if (b.completed_at) return 'completed';
  if (['pending', 'awaiting_payment', 'reschedule_proposed', 'reschedule_accepted'].includes(b.status)) return b.status;
  const paid = Array.isArray(b.Payment) && b.Payment.some((p) => p.status === 'paid');
  return paid ? 'confirmed_paid' : 'awaiting_payment';
}
const ACTIVE = new Set(['pending', 'awaiting_payment', 'reschedule_proposed', 'reschedule_accepted', 'confirmed_paid']);

// ---------------------------------------------------------------------------
// Pages residents can open (the assistant may only link to these)
// ---------------------------------------------------------------------------
const RESIDENT_PAGES = [
  ['/dashboard', 'Dashboard', 'daily mood check-in, quick links'],
  ['/crisis-companion', 'AI Crisis Companion', 'this chat; New chat, History (view/delete past chats)'],
  ['/mood-tracker', 'Mood Tracker', 'calendar and history of mood check-ins'],
  ['/assessment', 'Mental Health Assessment', 'take the Quick Wellness Check; the result shows right after, and "Your previous check-ins" on the same page lists past results'],
  ['/voice-journal', 'Voice Journal', 'record entries; past entries listed on the same page'],
  ['/booking', 'Book Counseling', 'list of verified psychologists with search by name and a specialty filter (no other filters); open a profile (fee, languages, consultation types), pick an available date/time, send a request'],
  ['/appointments', 'My Appointments', 'requests and sessions with status; pay or use Care Credit, answer a proposed new time, cancel, join online session'],
  ['/group-counseling', 'Group Sessions', 'join upcoming group sessions'],
  ['/messages', 'Messages', 'inquiries with psychologists'],
  ['/community', 'Testimonials', 'resident testimonials and comments'],
  ['/resources', 'Resources', 'wellness articles'],
  ['/notifications', 'Notifications', 'all notifications'],
  ['/profile', 'Profile', 'change name, email, password (current + new), trusted contacts'],
  ['/privacy-settings', 'Privacy Settings', 'consent, optional permissions, download my data, privacy requests'],
];
const ALLOWED_PATHS = new Set(RESIDENT_PAGES.map(([p]) => p));

const PERIOD_ENUM = ['today', 'yesterday', 'this_week', 'last_week', 'last_7_days', 'last_30_days', 'this_month', 'last_month', 'custom'];

// Kept short on purpose: every word here is sent with each AI call, and the
// AI service limits tokens per minute.
const fn = (name, description, properties = {}, required = []) => ({
  type: 'function',
  function: { name, description, parameters: { type: 'object', properties, ...(required.length ? { required } : {}) } },
});
const TOOLS = [
  fn('get_mood_summary', "Resident's mood check-ins for a period, compared with the previous period.", {
    period: { type: 'string', enum: PERIOD_ENUM },
    start_date: { type: 'string', description: 'YYYY-MM-DD (custom)' },
    end_date: { type: 'string', description: 'YYYY-MM-DD (custom)' },
  }, ['period']),
  fn('get_appointments', "Resident's counseling appointments and booking requests: whether a psychologist accepted, declined or proposed a new time, plus payment.", {
    scope: { type: 'string', enum: ['today', 'tomorrow', 'this_week', 'next_week', 'date', 'upcoming', 'pending_requests', 'needs_action', 'past', 'all_recent'] },
    date: { type: 'string', description: 'YYYY-MM-DD (scope=date)' },
  }, ['scope']),
  fn('get_assessment_results', "Resident's Quick Wellness Check results, newest first.", { limit: { type: 'integer' } }),
  fn('get_journal', 'Voice Journal entry count and dates. include_reflections=true adds emotional summaries; only when they explicitly ask you to reflect on their journal.', { include_reflections: { type: 'boolean' } }),
  fn('get_notifications', "Resident's unread count and latest notifications.", { unread_only: { type: 'boolean' } }),
  fn('get_messages_status', 'Inquiry chats with psychologists (not booking requests): who replied last, unread replies.'),
  fn('get_care_credits', 'Care Credit balance.'),
  fn('find_psychologists', 'Verified psychologists to book.', { keyword: { type: 'string' }, language: { type: 'string' } }),
  fn('get_group_sessions', 'Upcoming group sessions and whether joined.'),
  fn('get_resources', 'Published wellness resources.', { keyword: { type: 'string' } }),
];

// ---------------------------------------------------------------------------
// Tool implementations. `uid` always comes from the verified login token.
// ---------------------------------------------------------------------------
function createCompanionTools(supabase) {
  const names = async (psychologistIds) => {
    const ids = [...new Set(psychologistIds.filter(Boolean))];
    if (!ids.length) return new Map();
    const { data: psychs } = await supabase.from('Psychologist').select('psychologist_id, user_id, professional_title').in('psychologist_id', ids);
    const userIds = (psychs || []).map((p) => p.user_id);
    const { data: users } = userIds.length ? await supabase.from('User').select('user_id, name').in('user_id', userIds) : { data: [] };
    const nameOf = new Map((users || []).map((u) => [u.user_id, u.name]));
    return new Map((psychs || []).map((p) => [p.psychologist_id, nameOf.get(p.user_id) || 'your psychologist']));
  };

  const impl = {
    async get_mood_summary(uid, { period, start_date: s, end_date: e }) {
      const p = resolvePeriod(period, s, e);
      if (!p) return { error: 'Unknown period. Use one of the listed periods, or custom with start_date and end_date (YYYY-MM-DD).' };
      // "This week" compares with all of last week, "this month" with all of last month.
      const prev = period === 'this_week' ? resolvePeriod('last_week') : period === 'this_month' ? resolvePeriod('last_month') : previousPeriod(p);
      const { data, error } = await supabase.from('Mood_Entry')
        .select('entry_date, mood_level, mood_label, tags')
        .eq('user_id', uid).gte('entry_date', prev.start).lte('entry_date', p.end)
        .order('entry_date', { ascending: true });
      if (error) throw error;
      const inP = data.filter((m) => m.entry_date >= p.start);
      const inPrev = data.filter((m) => m.entry_date < p.start);
      const stats = (rows) => {
        const counts = {};
        const tagCounts = {};
        for (const r of rows) {
          counts[r.mood_label || 'Unlabeled'] = (counts[r.mood_label || 'Unlabeled'] || 0) + 1;
          for (const t of r.tags || []) tagCounts[t] = (tagCounts[t] || 0) + 1;
        }
        const byMood = Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([mood, count]) => ({ mood, count }));
        const levels = rows.map((r) => Number(r.mood_level)).filter((n) => !Number.isNaN(n));
        return {
          check_ins: rows.length,
          by_mood: byMood,
          most_frequent: byMood[0]?.mood || null,
          average_level: levels.length ? Math.round((levels.reduce((a, b) => a + b, 0) / levels.length) * 10) / 10 : null,
          common_factors: Object.entries(tagCounts).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([factor, count]) => ({ factor, count })),
        };
      };
      const days = Math.round((new Date(`${p.end}T12:00:00Z`) - new Date(`${p.start}T12:00:00Z`)) / DAY_MS) + 1;
      const current = stats(inP);
      let trend = null;
      if (inP.length >= 4) {
        const half = Math.floor(inP.length / 2);
        const avg = (rows) => rows.reduce((a, r) => a + Number(r.mood_level || 0), 0) / rows.length;
        const diff = avg(inP.slice(half)) - avg(inP.slice(0, half));
        trend = diff > 0.4 ? 'later check-ins were higher (better) than earlier ones' : diff < -0.4 ? 'later check-ins were lower than earlier ones' : 'fairly steady across the period';
      }
      return {
        period: { label: p.label, from: fmtDay(p.start), to: fmtDay(p.end), days },
        scale: 'mood_level runs 1 (lowest) to 5 (highest)',
        ...current,
        within_period_trend: trend,
        enough_data_for_patterns: inP.length >= 3,
        entries: inP.slice(-31).map((m) => ({ date: fmtDay(m.entry_date), mood: m.mood_label, level: m.mood_level, factors: m.tags || [] })),
        previous_period: { from: fmtDay(prev.start), to: fmtDay(prev.end), ...stats(inPrev) },
      };
    },

    async get_appointments(uid, { scope, date }) {
      const today = ymd(new Date());
      let { data, error } = await supabase.from('Booking')
        .select('booking_id, schedule, status, session_type, consultation_mode, completed_at, proposed_schedule, payment_due_at, decline_reason, psychologist_id, Payment(status, amount, payment_method)')
        .eq('resident_id', uid)
        .order('schedule', { ascending: true });
      if (error) throw error;
      const rows = data.map((b) => ({ ...b, day: ymd(new Date(b.schedule)), key: deriveStatus(b) }));
      const mondayNext = addDays(today, 7 - ((weekdayIndex(today) + 6) % 7));
      const now = Date.now();
      let picked;
      let label;
      switch (scope) {
        case 'today': picked = rows.filter((b) => b.day === today); label = `today (${fmtDay(today)})`; break;
        case 'tomorrow': { const t = addDays(today, 1); picked = rows.filter((b) => b.day === t); label = `tomorrow (${fmtDay(t)})`; break; }
        case 'date':
          if (!isDateStr(date)) return { error: 'date must be YYYY-MM-DD' };
          picked = rows.filter((b) => b.day === date); label = fmtDay(date); break;
        case 'this_week': picked = rows.filter((b) => b.day >= today && b.day < mondayNext); label = `the rest of this week (${fmtDay(today)} to ${fmtDay(addDays(mondayNext, -1))})`; break;
        case 'next_week': picked = rows.filter((b) => b.day >= mondayNext && b.day < addDays(mondayNext, 7)); label = `next week (${fmtDay(mondayNext)} to ${fmtDay(addDays(mondayNext, 6))})`; break;
        case 'pending_requests': picked = rows.filter((b) => b.key === 'pending'); label = 'requests waiting for the psychologist'; break;
        case 'needs_action': picked = rows.filter((b) => ['awaiting_payment', 'reschedule_proposed', 'reschedule_accepted'].includes(b.key)); label = 'appointments waiting on the resident'; break;
        case 'past': picked = rows.filter((b) => new Date(b.schedule).getTime() < now).slice(-5); label = 'the 5 most recent past bookings'; break;
        case 'all_recent': picked = rows.slice(-10); label = 'the 10 most recent bookings'; break;
        case 'upcoming':
        default:
          picked = rows.filter((b) => new Date(b.schedule).getTime() >= now - 60 * 60 * 1000 && ACTIVE.has(b.key));
          label = 'upcoming active appointments';
      }
      const nameMap = await names(picked.map((b) => b.psychologist_id));
      const nextActive = rows.find((b) => new Date(b.schedule).getTime() >= now && ACTIVE.has(b.key));
      return {
        showing: label,
        count: picked.length,
        appointments: picked.map((b) => {
          const payment = (b.Payment || [])[0];
          return {
            psychologist: nameMap.get(b.psychologist_id) || 'your psychologist',
            when: fmtDateTime(b.schedule),
            type: b.session_type === 'crisis' ? 'Crisis session' : 'Counseling session',
            consultation_mode: b.consultation_mode === 'face_to_face' ? 'Face-to-face' : b.consultation_mode === 'online' ? 'Online' : null,
            status: STATUS_INFO[b.key],
            payment: payment ? `${payment.status}${payment.payment_method === 'care_credit' ? ' (Care Credit)' : ''}` : 'no payment yet',
            ...(b.key === 'awaiting_payment' && b.payment_due_at ? { pay_before: fmtDateTime(b.payment_due_at) } : {}),
            ...(b.key === 'reschedule_proposed' && b.proposed_schedule ? { proposed_new_time: fmtDateTime(b.proposed_schedule) } : {}),
            ...(b.key === 'declined' && b.decline_reason ? { decline_reason: b.decline_reason } : {}),
          };
        }),
        ...(picked.length === 0 && nextActive && scope !== 'upcoming' ? { next_active_appointment: fmtDateTime(nextActive.schedule) } : {}),
        where_to_manage: '/appointments',
      };
    },

    async get_assessment_results(uid, { limit = 1 }) {
      const lim = Math.min(Math.max(Number(limit) || 1, 1), 5);
      const q = (cols) => supabase.from('Assessment_Result').select(cols).eq('user_id', uid).order('created_at', { ascending: false }).limit(lim);
      let { data, error } = await q('created_at, mood_score, anxiety_score, stress_score, overall_band, safety_flag, instrument, depression_severity, anxiety_severity, stress_severity');
      if (error) ({ data, error } = await q('created_at, mood_score, anxiety_score, stress_score, overall_band, safety_flag'));
      if (error) throw error;
      const band = (score) => (score >= 10 ? 'elevated' : score >= 5 ? 'moderate' : 'low');
      const sev = (s) => String(s || '').replace('_', ' ');
      return {
        completed_count_shown: data.length,
        how_to_read: 'Monthly check-ins use the DASS-21: Depression, Anxiety and Stress are each scored 0-42 with their own severity levels (normal, mild, moderate, severe, extremely severe), about the past 7 days. Older "quick check" results used 0-15 per area (low / moderate / elevated). It is a screening and self-reflection tool, never a diagnosis -- do not label the person. Results are on the Wellness Check-In page.',
        results: data.map((r) => (r.instrument === 'dass21' ? {
          taken: fmtDateTime(r.created_at),
          version: 'monthly DASS-21 (0-42 per area)',
          depression: { score: r.mood_score, severity: sev(r.depression_severity) },
          anxiety: { score: r.anxiety_score, severity: sev(r.anxiety_severity) },
          stress: { score: r.stress_score, severity: sev(r.stress_severity) },
          ...(r.safety_flag ? { safety_question_answered_yes: true } : {}),
        } : {
          taken: fmtDateTime(r.created_at),
          version: 'earlier quick check (0-15 per area)',
          mood: { score: r.mood_score, band: band(r.mood_score) },
          anxiety: { score: r.anxiety_score, band: band(r.anxiety_score) },
          stress: { score: r.stress_score, band: band(r.stress_score) },
          overall: r.overall_band,
          ...(r.safety_flag ? { safety_question_answered_yes: true } : {}),
        })),
        take_it_at: '/assessment',
      };
    },

    async get_journal(uid, { include_reflections: withReflections }) {
      const { data, error } = await supabase.from('Voice_Journal')
        .select('created_at, title').eq('user_id', uid).order('created_at', { ascending: false });
      if (error) throw error;
      const since30 = Date.now() - 30 * DAY_MS;
      const out = {
        total_entries: data.length,
        entries_last_30_days: data.filter((j) => new Date(j.created_at).getTime() >= since30).length,
        last_entry: data[0] ? fmtDateTime(data[0].created_at) : null,
        recent: data.slice(0, 5).map((j) => ({ date: fmtDateTime(j.created_at), title: j.title || null })),
        page: '/voice-journal',
      };
      if (withReflections === true) {
        const { data: refl, error: rErr } = await supabase.from('Voice_Journal')
          .select('created_at, emotion_result, emotional_summary, key_concerns, positive_signs')
          .eq('user_id', uid).order('created_at', { ascending: false }).limit(3);
        if (rErr) throw rErr;
        const clip = (v) => (v == null ? null : (typeof v === 'string' ? v : JSON.stringify(v)).slice(0, 300));
        out.reflections = refl.map((r) => ({
          date: fmtDateTime(r.created_at), emotion: clip(r.emotion_result), summary: clip(r.emotional_summary),
          concerns: clip(r.key_concerns), positives: clip(r.positive_signs),
        }));
      }
      return out;
    },

    async get_notifications(uid, { unread_only: unreadOnly }) {
      const { count: unread } = await supabase.from('Notification').select('notification_id', { count: 'exact', head: true }).eq('user_id', uid).eq('read', false);
      let q = supabase.from('Notification').select('title, body, created_at, read').eq('user_id', uid).order('created_at', { ascending: false }).limit(5);
      if (unreadOnly) q = q.eq('read', false);
      const { data, error } = await q;
      if (error) throw error;
      return {
        unread_count: unread || 0,
        latest: data.map((n) => ({ title: n.title, detail: (n.body || '').slice(0, 160), when: fmtDateTime(n.created_at), read: n.read })),
        where: '/notifications',
      };
    },

    async get_messages_status(uid) {
      const { data, error } = await supabase.from('Inquiry_Message')
        .select('psychologist_id, sender_role, created_at, read_at')
        .eq('resident_id', uid).order('created_at', { ascending: false }).limit(300);
      if (error) throw error;
      const threads = new Map();
      for (const m of data) {
        if (!threads.has(m.psychologist_id)) threads.set(m.psychologist_id, { last: m, unread: 0 });
        if (m.sender_role === 'psychologist' && !m.read_at) threads.get(m.psychologist_id).unread += 1;
      }
      const nameMap = await names([...threads.keys()]);
      return {
        conversations: [...threads.entries()].map(([pid, t]) => ({
          psychologist: nameMap.get(pid) || 'a psychologist',
          last_message_from: t.last.sender_role === 'psychologist' ? 'the psychologist' : 'the resident (waiting for a reply)',
          last_message_at: fmtDateTime(t.last.created_at),
          unread_replies: t.unread,
        })),
        total_unread_replies: [...threads.values()].reduce((a, t) => a + t.unread, 0),
        where: '/messages',
      };
    },

    async get_care_credits(uid) {
      const { data, error } = await supabase.from('Care_Credit').select('amount, status').eq('resident_id', uid).in('status', ['available', 'reserved']);
      if (error) throw error;
      const sum = (s) => data.filter((c) => c.status === s).reduce((a, c) => a + Number(c.amount), 0);
      return {
        available_count: data.filter((c) => c.status === 'available').length,
        available_amount_php: sum('available'),
        reserved_amount_php: sum('reserved'),
        note: 'Reserved credits are held for a pending request and return to available if it is declined. Credits can be applied when paying in My Appointments.',
      };
    },

    async find_psychologists(_uid, { keyword, language }) {
      const { data, error } = await supabase.from('Psychologist')
        .select('psychologist_id, user_id, professional_title, specialties, expertise, languages, session_price, consultation_types, years_experience, rating, is_available')
        .eq('is_verified', true);
      if (error) throw error;
      const txt = (v) => (Array.isArray(v) ? v.join(', ') : v || '');
      const kw = String(keyword || '').toLowerCase().trim();
      const lang = String(language || '').toLowerCase().trim();
      const matches = data.filter((p) => (!kw || `${txt(p.specialties)} ${txt(p.expertise)} ${p.professional_title || ''}`.toLowerCase().includes(kw))
        && (!lang || txt(p.languages).toLowerCase().includes(lang)));
      const list = (matches.length ? matches : data).slice(0, 5);
      const userIds = list.map((p) => p.user_id);
      const { data: users } = userIds.length ? await supabase.from('User').select('user_id, name').in('user_id', userIds) : { data: [] };
      const nameOf = new Map((users || []).map((u) => [u.user_id, u.name]));
      return {
        matched_filters: matches.length > 0 || (!kw && !lang),
        total_verified: data.length,
        psychologists: list.map((p) => ({
          name: nameOf.get(p.user_id),
          title: p.professional_title || null,
          specialties: txt(p.specialties) || txt(p.expertise) || null,
          languages: txt(p.languages) || null,
          fee_php: p.session_price ?? null,
          consultation_types: txt(p.consultation_types) || null,
          years_experience: p.years_experience ?? null,
          accepting_requests: p.is_available !== false,
        })),
        book_at: '/booking',
      };
    },

    async get_group_sessions(uid) {
      const { data, error } = await supabase.from('Group_Session')
        .select('group_session_id, topic, schedule, max_participants, psychologist_id')
        .eq('status', 'scheduled').gte('schedule', new Date().toISOString()).order('schedule', { ascending: true }).limit(6);
      if (error) throw error;
      const ids = data.map((g) => g.group_session_id);
      const { data: parts } = ids.length ? await supabase.from('Group_Session_Participant').select('group_session_id, resident_id').in('group_session_id', ids) : { data: [] };
      const nameMap = await names(data.map((g) => g.psychologist_id));
      return {
        sessions: data.map((g) => {
          const joined = (parts || []).filter((x) => x.group_session_id === g.group_session_id);
          return {
            topic: g.topic,
            when: fmtDateTime(g.schedule),
            host: nameMap.get(g.psychologist_id) || null,
            spots_left: g.max_participants ? Math.max(g.max_participants - joined.length, 0) : null,
            you_joined: joined.some((x) => Number(x.resident_id) === Number(uid)),
          };
        }),
        where: '/group-counseling',
      };
    },

    async get_resources(_uid, { keyword }) {
      const { data, error } = await supabase.from('Resource').select('title, description, category').eq('is_published', true).order('created_at', { ascending: false });
      if (error) throw error;
      const kw = String(keyword || '').toLowerCase().trim();
      const hits = kw ? data.filter((r) => `${r.title} ${r.description || ''} ${r.category || ''}`.toLowerCase().includes(kw)) : data;
      return {
        total_published: data.length,
        resources: (hits.length ? hits : data).slice(0, 8).map((r) => ({ title: r.title, category: r.category, about: (r.description || '').slice(0, 140) })),
        where: '/resources',
      };
    },
  };

  // Runs one tool call for the signed-in resident. Never throws: errors become
  // a short message the model must relay honestly (no technical details).
  async function runTool(name, rawArgs, user) {
    if (!impl[name]) return { error: 'Unknown lookup.' };
    if (user.role !== 'resident') return { error: 'Personal record lookups are only available for resident accounts.' };
    let args = {};
    try { args = rawArgs ? JSON.parse(rawArgs) : {}; } catch { args = {}; }
    try {
      return await impl[name](Number(user.user_id), args || {});
    } catch (err) {
      console.error(`[companion] ${name} failed:`, err.message);
      return { error: 'These records could not be retrieved right now. Do not guess; tell the resident and point them to the page where they can check.' };
    }
  }

  return { runTool };
}

// Extra system instructions: who the assistant is now, the current date, the
// pages it may link to, and how to answer in English, Filipino, or Bisaya.
function assistantInstructions(firstName) {
  const now = nowInfo();
  const pages = RESIDENT_PAGES.map(([path, label, what]) => `[${label}](${path}): ${what}`).join('\n');
  return `You are also the resident's personal OpenUp assistant${firstName ? ` (their name: ${firstName})` : ''}. Now in the Philippines: ${now.text} (today ${now.today}); weeks run Monday-Sunday.

Records rules:
- For questions about their mood history, appointments, assessments, journal, notifications, messages, Care Credits, psychologists, group sessions or resources, call the matching tool. Answer only from tool results, never from guesses or what the user claims. Follow-ups ("what about last week/tomorrow?") mean the same tool with the new period.
- Empty result: say so plainly and offer the next step. Tool error: say you couldn't check and name the page. Never invent names, dates, times, counts or statuses.
- Repeat appointment status exactly as given. "Pending approval" is NOT confirmed; "awaiting payment" is not confirmed until paid. You can't book, cancel or pay; point to the page.
- Mood summary: date range, number of check-ins, top moods with counts, comparison with previous period, common factors, one kind observation. Too few check-ins = say no clear pattern yet. No guessing for missing days, no diagnosis.
- Assessment: explain bands simply; it's a wellness check, not a diagnosis. If safety_question_answered_yes, gently mention support and booking a psychologist.
- Share only what the question needs. A records or navigation question is not a crisis.

Pages (link with exactly [Label](/path); never invent pages or features; anything not listed doesn't exist):
${pages}

Format: short plain lines; "- " for list items; page links allowed; no other markdown.
Language: answer in the user's language (English, Filipino/Tagalog, Bisaya/Cebuano, or a mix like Taglish/Bisaya-English) and keep it until they switch. Sound natural and conversational, e.g. Bisaya "Atong tan-awon imong schedule karon.", Tagalog "Titingnan ko ang schedule mo ngayon." Understand informal spelling ("naa ba koy", "unsaon", "may sched ba ako").`;
}

// Which language the resident's latest message is in, from common words.
// Told to the model right before it replies, because models otherwise drift
// (e.g. answering an English question in Bisaya after Bisaya examples).
const BISAYA_WORDS = ['naa', 'wala', 'koy', 'kay', 'karon', 'ugma', 'gahapon', 'unsaon', 'unsa', 'asa', 'nimo', 'nako', 'nako', 'akong', 'imong', 'ako', 'og', 'ug', 'pila', 'kanus-a', 'kinsa', 'tan-awa', 'tan-awon', 'pwede', 'gusto', 'kaayo', 'lagi', 'diay', 'pud', 'bitaw', 'nga', 'adlaw', 'semana', 'bulan', 'nimo', 'nato', 'ato', 'mga', 'ba'];
const TAGALOG_WORDS = ['ako', 'ko', 'mo', 'ang', 'ng', 'mga', 'sa', 'ba', 'ngayon', 'bukas', 'kahapon', 'saan', 'paano', 'ano', 'kailan', 'sino', 'ilan', 'po', 'opo', 'hindi', 'wala', 'may', 'meron', 'akin', 'ko', 'naman', 'lang', 'talaga', 'ito', 'iyan', 'yung', 'makikita', 'linggo', 'buwan', 'gusto', 'pwede', 'kasi', 'nga'];
const BISAYA_ONLY = new Set(['naa', 'koy', 'karon', 'ugma', 'gahapon', 'unsaon', 'unsa', 'asa', 'nimo', 'nako', 'akong', 'imong', 'og', 'ug', 'pila', 'kanus-a', 'kinsa', 'tan-awa', 'tan-awon', 'kaayo', 'diay', 'pud', 'bitaw', 'adlaw', 'semana', 'bulan', 'nato', 'ato', 'nalipay', 'kapoy', 'gikapoy', 'mingaw', 'gimingaw', 'guol', 'naguol', 'kasuko', 'ganahan', 'karong', 'dili', 'unta', 'lisod', 'kulba', 'nakulbaan', 'ingon', 'nganong', 'ngano', 'kini', 'kana', 'gyud', 'jud']);
const TAGALOG_ONLY = new Set(['ang', 'ng', 'ngayon', 'bukas', 'kahapon', 'saan', 'paano', 'ano', 'kailan', 'sino', 'ilan', 'po', 'opo', 'hindi', 'meron', 'akin', 'naman', 'talaga', 'ito', 'iyan', 'yung', 'makikita', 'linggo', 'buwan', 'kasi', 'pagod', 'malungkot', 'nalulungkot', 'masaya', 'ngayong', 'dito', 'doon', 'tayo', 'natin', 'namin', 'siya', 'ikaw', 'kayo', 'nila', 'kong', 'yun', 'nang', 'para', 'pero', 'bakit', 'nag', 'naman']);
function detectLanguage(text) {
  const words = String(text || '').toLowerCase().match(/[a-z]+(?:-[a-z]+)?/g) || [];
  if (!words.length) return null;
  const bis = words.filter((w) => BISAYA_ONLY.has(w)).length;
  const tag = words.filter((w) => TAGALOG_ONLY.has(w)).length;
  const local = words.filter((w) => BISAYA_WORDS.includes(w) || TAGALOG_WORDS.includes(w)).length;
  // No clear Filipino or Bisaya word: English if nothing local at all, else let the model judge.
  if (bis === 0 && tag === 0) return local === 0 ? 'English' : null;
  if (bis >= tag && bis > 0) return local / words.length > 0.6 ? 'Bisaya/Cebuano' : 'Bisaya-English mix';
  if (tag > bis) return local / words.length > 0.6 ? 'Filipino/Tagalog' : 'Taglish (Tagalog-English mix)';
  return null;
}
function languageInstruction(text) {
  const lang = detectLanguage(text);
  if (!lang) return null;
  if (lang === 'English') return 'The latest message is in English: reply in English.';
  if (lang.startsWith('Bisaya')) return `IMPORTANT: the resident wrote in ${lang}. Write your whole reply in natural, conversational Bisaya/Cebuano (English words for app terms are fine), not in English and not in Tagalog (avoid "ang", "ng", "ngayon", "bukas"). Use "karong semanaha" for this week, "sa miaging semana" for last week.`;
  return `IMPORTANT: the resident wrote in ${lang}. Write your whole reply in natural, conversational Filipino/Tagalog (English words for app terms are fine), not in English and not in Bisaya (avoid "nimo", "ug", "og", "karon", "naa").`;
}

// Keeps only links to real resident pages in a reply; anything else is
// turned back into plain text so the assistant cannot send people elsewhere.
function sanitizeLinks(reply) {
  return String(reply || '')
    .replace(/<br\s*\/?>/gi, '\n') // models sometimes emit HTML line breaks
    .replace(/<\/?[a-z][^>]*>/gi, '') // and other tags: never render HTML
    .replace(/\[([^\]]{1,60})\]\(([^)\s]{1,120})\)/g, (m, label, path) => (ALLOWED_PATHS.has(path) ? `[${label}](${path})` : label));
}

module.exports = { TOOLS, createCompanionTools, assistantInstructions, sanitizeLinks, languageInstruction, detectLanguage, resolvePeriod, deriveStatus, ALLOWED_PATHS };
