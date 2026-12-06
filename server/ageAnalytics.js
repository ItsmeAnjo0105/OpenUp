// Age-based classification and mental health risk demographics.
//
// Age groups come from each resident's registered birthdate (User.birthdate,
// Asia/Manila calendar), recomputed on every request, so a birthday or a
// corrected birthdate moves the person to the right group automatically:
//   minor 15-17 · adult 18-55 · senior 56+ · unclassified (no / invalid birthdate)
//
// Risk level per MONITORED resident in a period (same "monitored" as the
// heatmap: took a wellness check or logged a mood check-in in the period, or
// is manually flagged by their barangay):
//   latest DASS-21 wellness check in the period -> worst of its three scales
//     normal -> Low, mild -> Mild, moderate -> Moderate, severe -> High,
//     extremely severe -> Critical  (older checks: overall band low/moderate/elevated)
//   any safety flag in the period, or an active barangay flag -> at least High
//   mood check-ins only (no wellness check) -> Low
// "Flagged" keeps the heatmap meaning: safety flag or barangay flag.
// These are monitoring signals, not diagnoses.
//
// Privacy (RA 10173): only totals leave the server. Never a name, birthdate,
// age, journal or answer. Any group with fewer than MIN monitored residents
// has its risk figures withheld ("suppressed"); minors' registered counts
// below MIN are withheld too, and per-barangay minor risk breakdowns need
// twice the usual group size.

const { SEVERITIES } = require('./dass21');

const GROUPS = ['minor', 'adult', 'senior'];
const GROUP_LABEL = { minor: 'Minors (15–17)', adult: 'Adults (18–55)', senior: 'Seniors (56+)', unclassified: 'Unclassified' };
const LEVELS = ['low', 'mild', 'moderate', 'high', 'critical'];
const LEVEL_LABEL = { low: 'Low', mild: 'Mild', moderate: 'Moderate', high: 'High', critical: 'Critical' };
const RANGE_DAYS = { week: 7, month: 30, quarter: 90 };
const DAY = 86400000;
const TREND_PERIODS = 6;

const phYmd = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });

function ageOn(birthdate, todayYmd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(birthdate || ''));
  if (!m) return null;
  const [ty, tm, td] = todayYmd.split('-').map(Number);
  const age = ty - +m[1] - ((tm < +m[2] || (tm === +m[2] && td < +m[3])) ? 1 : 0);
  return age >= 0 && age <= 120 ? age : null;
}
function ageGroupOf(age) {
  if (age == null || age < 15) return 'unclassified';
  if (age <= 17) return 'minor';
  if (age <= 55) return 'adult';
  return 'senior';
}

function levelFromAssessment(a) {
  const sev = [a.depression_severity, a.anxiety_severity, a.stress_severity].map((s) => SEVERITIES.indexOf(s)).filter((i) => i >= 0);
  let i;
  if (sev.length) i = Math.max(...sev);
  else i = { low: 0, moderate: 2, elevated: 3 }[a.overall_band] ?? 0;
  if (a.safety_flag) i = Math.max(i, 3);
  return LEVELS[i];
}
const atLeast = (lvl, min) => LEVELS[Math.max(LEVELS.indexOf(lvl), LEVELS.indexOf(min))];

// Per-resident level and flag for one window [start, end).
function classifyWindow({ start, end }, assessments, moods, manualFlags, current) {
  const latest = new Map(); const flagged = new Set(); const monitored = new Set();
  for (const a of assessments) {
    const t = new Date(a.created_at).getTime();
    if (t < start || t >= end) continue;
    monitored.add(a.user_id);
    if (a.safety_flag) flagged.add(a.user_id);
    const prev = latest.get(a.user_id);
    if (!prev || prev.created_at < a.created_at) latest.set(a.user_id, a);
  }
  const s = phYmd(start); const e = phYmd(end - 1);
  for (const m of moods) if (m.entry_date >= s && m.entry_date <= e) monitored.add(m.user_id);
  if (current) for (const id of manualFlags.keys()) { monitored.add(id); flagged.add(id); }
  const level = new Map();
  for (const id of monitored) {
    let lvl = latest.has(id) ? levelFromAssessment(latest.get(id)) : 'low';
    if (flagged.has(id)) lvl = atLeast(lvl, 'high');
    level.set(id, lvl);
  }
  return { level, flagged };
}

const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : null);

// Aggregate one set of residents (already narrowed to a barangay / patient list).
function aggregate(residents, win, { min, minorMin }) {
  const groups = {};
  for (const g of [...GROUPS, 'unclassified']) groups[g] = { registered: 0, monitored: 0, levels: Object.fromEntries(LEVELS.map((l) => [l, 0])), flagged: 0 };
  let monitored = 0; let flagged = 0; const all = Object.fromEntries(LEVELS.map((l) => [l, 0]));
  for (const r of residents) {
    const g = groups[r.group];
    g.registered += 1;
    const lvl = win.level.get(r.user_id);
    if (!lvl) continue;
    g.monitored += 1; g.levels[lvl] += 1; monitored += 1; all[lvl] += 1;
    if (win.flagged.has(r.user_id)) { g.flagged += 1; flagged += 1; }
  }
  const registered = residents.length;
  const out = {};
  for (const [key, g] of Object.entries(groups)) {
    const need = key === 'minor' ? minorMin : min;
    const suppressed = g.monitored > 0 && g.monitored < need;
    const hc = g.levels.high + g.levels.critical;
    const hideReg = key === 'minor' && g.registered > 0 && g.registered < min;
    out[key] = {
      label: GROUP_LABEL[key],
      registered: hideReg ? null : g.registered,
      registered_pct: hideReg ? null : pct(g.registered, registered),
      monitored: suppressed ? null : g.monitored,
      monitored_pct: suppressed ? null : pct(g.monitored, monitored),
      suppressed,
      no_data: g.monitored === 0,
      levels: suppressed || key === 'unclassified' ? null : Object.fromEntries(LEVELS.map((l) => [l, { count: g.levels[l], pct: pct(g.levels[l], g.monitored) }])),
      flagged: suppressed ? null : g.flagged,
      hc_count: suppressed ? null : hc,
      hc_pct: suppressed || !g.monitored ? null : pct(hc, g.monitored),
    };
  }
  const rated = monitored >= min;
  const hc = all.high + all.critical;
  const ranked = GROUPS.filter((k) => out[k].hc_pct != null && out[k].monitored > 0).sort((a, b) => out[b].hc_pct - out[a].hc_pct);
  return {
    registered,
    monitored: rated ? monitored : null,
    monitored_raw_ok: rated,
    flagged: rated ? flagged : null,
    hc_count: rated ? hc : null,
    hc_pct: rated ? pct(hc, monitored) : null,
    levels: rated ? Object.fromEntries(LEVELS.map((l) => [l, { count: all[l], pct: pct(all[l], monitored) }])) : null,
    groups: out,
    most_affected: ranked.length && out[ranked[0]].hc_pct > 0 ? { group: ranked[0], label: GROUP_LABEL[ranked[0]], hc_pct: out[ranked[0]].hc_pct } : null,
  };
}

// Data-based program suggestions (wording avoids any diagnosis).
function recommendations(summary, trend, noun) {
  const recs = [];
  const g = summary.groups;
  const rising = (k) => { const a = trend.at(-1)?.[k]; const b = trend.at(-2)?.[k]; return a != null && b != null && a > b; };
  const why = (k) => `${g[k].hc_pct}% of monitored ${GROUP_LABEL[k].toLowerCase().replace(/ \(.*/, '')} were at a High or Critical level this ${noun}${rising(k) ? ', up from the previous period' : ''}`;
  const concern = (k) => g[k].hc_pct != null && (g[k].hc_pct >= 20 || (summary.most_affected?.group === k && g[k].hc_pct > 0) || rising(k));
  if (concern('minor')) {
    recs.push({ group: 'minor', program: 'Youth Mental Wellness Program', reason: `${why('minor')}.` });
    recs.push({ group: 'minor', program: 'Adolescent Emotional Support Activities', reason: 'Peer support circles and school-linked activities with parental consent, led by trained facilitators.' });
  }
  if (concern('adult')) recs.push({ group: 'adult', program: 'Adult Stress Management Program', reason: `${why('adult')}.` });
  if (concern('senior')) recs.push({ group: 'senior', program: 'Senior Emotional Wellness Program', reason: `${why('senior')}.` });
  const engagement = summary.registered ? (summary.monitored ?? 0) / summary.registered : 0;
  if ((summary.hc_pct != null && summary.hc_pct >= 10) || engagement < 0.25) {
    recs.push({ group: 'all', program: 'Community Social Support Activities', reason: summary.hc_pct != null && summary.hc_pct >= 10
      ? `${summary.hc_pct}% of all monitored residents were at a High or Critical level this ${noun}.`
      : `Only ${Math.round(engagement * 100)}% of registered residents took part in wellness monitoring this ${noun}; community activities can encourage check-ins.` });
  }
  const unclassified = g.unclassified.registered || 0;
  if (summary.registered && unclassified / summary.registered >= 0.3) {
    recs.push({ group: 'all', program: 'Encourage residents to complete their profile', reason: `${unclassified} of ${summary.registered} registered residents have no birthdate on file, so they can't be counted in an age group.` });
  }
  return recs;
}

function createAgeAnalytics({ supabase, app, requireAuth, requireRole, writeAudit, fetchAllRows, getManualFlags, getOwnBarangayId, getOwnPsychologistId, MIN }) {
  // Resolve the reporting window: ?range=week|month|quarter (rolling) or ?from&to (YYYY-MM-DD, Manila).
  function windowOf(q) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.from || '') && /^\d{4}-\d{2}-\d{2}$/.test(q.to || '') && q.to >= q.from) {
      const start = new Date(`${q.from}T00:00:00+08:00`).getTime();
      const end = Math.min(new Date(`${q.to}T00:00:00+08:00`).getTime() + DAY, Date.now());
      return { start, end, len: end - start, noun: 'period', key: 'custom' };
    }
    const key = RANGE_DAYS[q.range] ? q.range : 'week';
    const end = Date.now();
    return { start: end - RANGE_DAYS[key] * DAY, end, len: RANGE_DAYS[key] * DAY, noun: key, key };
  }
  const fmt = (ms) => new Date(ms).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric' });

  async function compute(win, { residentFilter } = {}) {
    const today = phYmd(Date.now());
    const [{ data: barangays, error: bErr }, residentsRows] = await Promise.all([
      supabase.from('Barangay').select('barangay_id, name, city').order('name'),
      fetchAllRows(() => supabase.from('User').select('user_id, barangay_id, birthdate').eq('role', 'resident').order('user_id')),
    ]);
    if (bErr) throw bErr;
    let residents = residentsRows.map((r) => ({ user_id: r.user_id, barangay_id: r.barangay_id, group: ageGroupOf(ageOn(r.birthdate, today)) }));
    if (residentFilter) residents = residents.filter((r) => residentFilter.has(r.user_id));

    const since = new Date(win.end - TREND_PERIODS * win.len).toISOString();
    const [assessments, moods, manualFlags] = await Promise.all([
      fetchAllRows(() => supabase.from('Assessment_Result').select('user_id, created_at, safety_flag, overall_band, depression_severity, anxiety_severity, stress_severity').gte('created_at', since).order('created_at')),
      fetchAllRows(() => supabase.from('Mood_Entry').select('user_id, entry_date').gte('entry_date', phYmd(since)).order('entry_date')),
      getManualFlags(),
    ]);
    const windows = Array.from({ length: TREND_PERIODS }, (_, i) => {
      const end = win.end - (TREND_PERIODS - 1 - i) * win.len;
      return { start: end - win.len, end };
    });
    const classified = windows.map((w, i) => classifyWindow(w, assessments, moods, manualFlags, i === TREND_PERIODS - 1));
    const cur = classified.at(-1); const prev = classified.at(-2);
    const opts = { min: MIN, minorMin: MIN };
    const barangayOpts = { min: MIN, minorMin: MIN * 2 };

    const byBrgy = new Map();
    for (const r of residents) { if (!byBrgy.has(r.barangay_id)) byBrgy.set(r.barangay_id, []); byBrgy.get(r.barangay_id).push(r); }
    const brgyList = barangays.map((b) => {
      const rs = byBrgy.get(b.barangay_id) || [];
      const now = aggregate(rs, cur, barangayOpts);
      const before = aggregate(rs, prev, barangayOpts);
      return {
        barangay_id: b.barangay_id, name: b.name, city: b.city,
        ...now,
        previous_hc_pct: before.hc_pct,
        change: now.hc_pct != null && before.hc_pct != null ? Math.round((now.hc_pct - before.hc_pct) * 10) / 10 : null,
        suppressed: !now.monitored_raw_ok && rs.some((r) => cur.level.has(r.user_id)),
      };
    });

    const trend = windows.map((w, i) => {
      const a = aggregate(residents, classified[i], opts);
      return { label: `${fmt(w.start)} – ${fmt(w.end - 1)}`, all: a.hc_pct, ...Object.fromEntries(GROUPS.map((g) => [g, a.groups[g].hc_pct])) };
    });
    return { residents, cur, prev, classified, windows, trend, barangays: brgyList };
  }

  function summaryFor(residents, c, noun) {
    const s = aggregate(residents, c.cur, { min: MIN, minorMin: MIN });
    const before = aggregate(residents, c.prev, { min: MIN, minorMin: MIN });
    for (const g of GROUPS) s.groups[g].previous_hc_pct = before.groups[g].hc_pct;
    s.previous_hc_pct = before.hc_pct;
    return { ...s, recommendations: recommendations(s, c.trend, noun) };
  }

  const meta = (win) => ({
    period: { key: win.key, from: phYmd(win.start), to: phYmd(win.end - 1), label: `${fmt(win.start)} – ${fmt(win.end - 1)}`, noun: win.noun },
    min_group_size: MIN,
    groups: [...GROUPS, 'unclassified'].map((k) => ({ key: k, label: GROUP_LABEL[k] })),
    levels: LEVELS.map((k) => ({ key: k, label: LEVEL_LABEL[k] })),
    note: 'Risk levels are monitoring signals from wellness checks and safety flags, not diagnoses. Groups with fewer than 5 monitored residents are not shown.',
  });

  // Barangay Administrator: their own barangay in detail + every barangay's totals (ranking / heatmap).
  app.get('/lgu/me/age-analytics', requireAuth, requireRole('lgu'), async (req, res) => {
    try {
      const win = windowOf(req.query);
      const barangayId = await getOwnBarangayId(req.user.user_id);
      if (!barangayId) return res.status(404).json({ error: 'Your account is not linked to a barangay.' });
      const c = await compute(win);
      const mine = c.residents.filter((r) => Number(r.barangay_id) === Number(barangayId));
      const own = c.barangays.find((b) => Number(b.barangay_id) === Number(barangayId));
      const trend = c.windows.map((w, i) => { const a = aggregate(mine, c.classified[i], { min: MIN, minorMin: MIN }); return { label: c.trend[i].label, all: a.hc_pct, ...Object.fromEntries(GROUPS.map((g) => [g, a.groups[g].hc_pct])) }; });
      writeAudit({ actor: req.user, action: 'viewed age demographics', resourceType: 'barangay', resourceId: barangayId });
      res.json({ ...meta(win), scope: 'barangay', barangay: { barangay_id: barangayId, name: own?.name, city: own?.city }, summary: summaryFor(mine, { ...c, trend }, win.noun), trend, barangays: c.barangays });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // Super Admin: citywide.
  app.get('/admin/age-analytics', requireAuth, requireRole('admin'), async (req, res) => {
    try {
      const win = windowOf(req.query);
      const c = await compute(win);
      writeAudit({ actor: req.user, action: 'viewed citywide age demographics', resourceType: 'age_analytics', resourceId: win.key });
      res.json({ ...meta(win), scope: 'city', summary: summaryFor(c.residents, c, win.noun), trend: c.trend, barangays: c.barangays });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // Psychologist: aggregated age trends among THEIR OWN patients only.
  app.get('/psychologists/me/patient-age-analytics', requireAuth, requireRole('psychologist'), async (req, res) => {
    try {
      const psychologistId = await getOwnPsychologistId(req.user.user_id);
      if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });
      const { data: bookings, error } = await supabase.from('Booking').select('resident_id').eq('psychologist_id', psychologistId).not('status', 'in', '(declined)');
      if (error) throw error;
      const ids = new Set((bookings || []).map((b) => b.resident_id));
      const win = windowOf(req.query);
      const c = await compute(win, { residentFilter: ids });
      res.json({ ...meta(win), scope: 'patients', patients: ids.size, summary: summaryFor(c.residents, c, win.noun), trend: c.trend });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  return { ageOn, ageGroupOf, GROUP_LABEL };
}

module.exports = { createAgeAnalytics, ageOn, ageGroupOf, GROUP_LABEL };
