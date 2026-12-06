// Barangay (LGU) pages: Resource Allocation, Psychologist Directory engagement,
// and Data Governance & Consent. Every route is scoped to the signed-in LGU
// account's own barangay (resolved server-side, never from the request).

const ACTIVITY_LABELS = [
  [/^GET \/lgu\/me\/residents$/, () => 'Viewed the resident list'],
  [/^GET \/lgu\/me\/monitoring/, () => 'Viewed barangay monitoring'],
  [/^GET \/lgu\/me\/risk-cases\/:id$/, () => 'Opened a risk case'],
  [/^POST \/lgu\/me\/risk-cases\/:id\/([\w-]+)/, (m) => ({
    review: 'Reviewed a risk case', assign: 'Assigned a risk case', 'follow-up': 'Added a follow-up to a risk case',
    refer: 'Referred a risk case', escalate: 'Escalated a risk case', close: 'Closed a risk case', resolve: 'Resolved a risk case',
  }[m[1]] || 'Updated a risk case')],
  [/^POST \/lgu\/me\/residents\/:id\/open-case/, () => 'Opened a case for a resident'],
  [/^PATCH \/lgu\/me\/residents\/:id\/status/, () => "Updated a resident's status"],
  [/^POST \/lgu\/me\/care-credits\/issue/, () => 'Issued Care Credits'],
  [/^EXPORT report:(.+)/, (m) => `Exported a report (${m[1].replace(/-/g, ' ')})`],
  [/^POST \/consent\/me/, () => 'Updated privacy consent'],
  [/^\w+ \/admin\//, () => 'Tried to open an admin-only feature'],
];
function activityLabel(action) {
  for (const [re, fn] of ACTIVITY_LABELS) {
    const m = re.exec(action || '');
    if (m) return fn(m);
  }
  return null; // routine actions (notifications etc.) are left out
}

function createLguInsights({ supabase, app, requireAuth, requireRole, getOwnBarangayId, getPolicyState, consentIsCurrent, optionalConsentsOf }) {
  const residentsOf = async (barangayId) => {
    const { data, error } = await supabase.from('User').select('user_id, name').eq('role', 'resident').eq('barangay_id', barangayId);
    if (error) throw error;
    return data || [];
  };
  const fail = (res, e) => res.status(500).json({ error: e.message || String(e) });

  // GET /lgu/me/resource-allocation -- Care Credits per resident.
  app.get('/lgu/me/resource-allocation', requireAuth, requireRole('lgu'), async (req, res) => {
    try {
      const barangayId = await getOwnBarangayId(req.user.user_id);
      if (!barangayId) return res.status(404).json({ error: 'Account not found' });
      const [residents, creditsRes, budgetRes, brgyRes] = await Promise.all([
        residentsOf(barangayId),
        supabase.from('Care_Credit').select('credit_id, resident_id, amount, status, created_at, User!Care_Credit_resident_id_fkey(name)').eq('barangay_id', barangayId),
        supabase.from('Budget').select('total_funded, total_spent').eq('barangay_id', barangayId).maybeSingle(),
        supabase.from('Barangay').select('name').eq('barangay_id', barangayId).maybeSingle(),
      ]);
      if (creditsRes.error) throw creditsRes.error;
      const credits = creditsRes.data || [];
      const by = new Map();
      for (const c of credits) {
        const r = by.get(c.resident_id) || { resident_id: c.resident_id, name: c.User?.name || `Resident #${c.resident_id}`, issued: 0, allocated: 0, used: 0, used_value: 0, reserved: 0, available: 0, last_issued_at: null };
        const amt = Number(c.amount);
        r.issued += 1; r.allocated += amt;
        if (c.status === 'used') { r.used += 1; r.used_value += amt; } else if (c.status === 'reserved') r.reserved += 1; else r.available += 1;
        if (!r.last_issued_at || c.created_at > r.last_issued_at) r.last_issued_at = c.created_at;
        by.set(c.resident_id, r);
      }
      const rows = [...by.values()];
      const sum = (f) => credits.reduce((a, c) => a + f(c), 0);
      const funded = Number(budgetRes.data?.total_funded || 0);
      const spent = Number(budgetRes.data?.total_spent || 0);
      res.json({
        barangay: brgyRes.data?.name || null,
        totals: {
          allocated: sum((c) => Number(c.amount)),
          used_value: sum((c) => (c.status === 'used' ? Number(c.amount) : 0)),
          issued: credits.length,
          used: credits.filter((c) => c.status === 'used').length,
          reserved: credits.filter((c) => c.status === 'reserved').length,
          available: credits.filter((c) => c.status !== 'used' && c.status !== 'reserved').length,
          residents_reached: rows.length,
          resident_count: residents.length,
          budget_remaining: funded - spent,
        },
        residents: rows,
      });
    } catch (e) { return fail(res, e); }
  });

  // GET /lgu/me/psychologist-engagement -- per psychologist, how many of THIS
  // barangay's residents they have worked with (counts only, no names).
  app.get('/lgu/me/psychologist-engagement', requireAuth, requireRole('lgu'), async (req, res) => {
    try {
      const barangayId = await getOwnBarangayId(req.user.user_id);
      if (!barangayId) return res.status(404).json({ error: 'Account not found' });
      const ids = (await residentsOf(barangayId)).map((r) => r.user_id);
      if (!ids.length) return res.json({});
      const { data, error } = await supabase.from('Booking').select('psychologist_id, resident_id, status, completed_at, schedule')
        .in('resident_id', ids).eq('status', 'confirmed');
      if (error) throw error;
      const now = Date.now();
      const out = {};
      for (const b of data || []) {
        const e = out[b.psychologist_id] || (out[b.psychologist_id] = { residents: new Set(), completed: 0, upcoming: 0 });
        e.residents.add(b.resident_id);
        if (b.completed_at) e.completed += 1;
        else if (new Date(b.schedule).getTime() > now) e.upcoming += 1;
      }
      res.json(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { residents: v.residents.size, completed: v.completed, upcoming: v.upcoming }])));
    } catch (e) { return fail(res, e); }
  });

  // GET /lgu/me/data-governance
  app.get('/lgu/me/data-governance', requireAuth, requireRole('lgu'), async (req, res) => {
    try {
      const barangayId = await getOwnBarangayId(req.user.user_id);
      if (!barangayId) return res.status(404).json({ error: 'Account not found' });
      const residents = await residentsOf(barangayId);
      const ids = residents.map((r) => r.user_id);
      const idFilter = ids.length ? ids : [0];

      const [consentRes, assessRes, bookingRes, staffRes, adminRes, policy] = await Promise.all([
        supabase.from('User_Consent').select('*').in('user_id', idFilter),
        supabase.from('Consent_Record').select('user_id, consent_type, granted_at').in('user_id', idFilter).order('granted_at', { ascending: false }),
        supabase.from('Booking').select('resident_id, Psychologist(psychologist_id, User(name))').in('resident_id', idFilter).eq('status', 'confirmed'),
        supabase.from('User').select('user_id, name').eq('role', 'lgu').eq('barangay_id', barangayId),
        supabase.from('User').select('user_id', { count: 'exact', head: true }).eq('role', 'admin'),
        getPolicyState('general'),
      ]);
      if (bookingRes.error) throw bookingRes.error;

      // Privacy consent (every resident must accept the current policy to use the app).
      const consentRows = consentRes.error ? [] : consentRes.data || [];
      const consentByUser = new Map(consentRows.map((c) => [c.user_id, c]));
      let accepted = 0; let outdated = 0; let declined = 0; let shareWellness = 0; let aiCompanion = 0;
      for (const id of ids) {
        const row = consentByUser.get(id);
        if (!row) continue;
        if (consentIsCurrent(row, policy)) {
          accepted += 1;
          const o = optionalConsentsOf(row);
          if (o === null || o.share_wellness) shareWellness += 1;
          if (o === null || o.ai_companion) aiCompanion += 1;
        } else if (row.status === 'accepted') outdated += 1;
        else declined += 1;
      }
      const pct = (n) => (ids.length ? Math.round((n / ids.length) * 100) : null);

      // Who can see what.
      const byPsych = new Map();
      for (const b of bookingRes.data || []) {
        const pid = b.Psychologist?.psychologist_id;
        if (!pid) continue;
        const e = byPsych.get(pid) || { name: b.Psychologist.User?.name || `Psychologist #${pid}`, residents: new Set() };
        e.residents.add(b.resident_id); byPsych.set(pid, e);
      }
      const sharesWellness = (id) => {
        const row = consentByUser.get(id);
        if (!row || !consentIsCurrent(row, policy)) return false;
        const o = optionalConsentsOf(row);
        return o === null ? true : o.share_wellness;
      };
      const psychologists = [...byPsych.values()].map((p) => ({
        name: p.name,
        resident_count: p.residents.size,
        wellness_shared_count: [...p.residents].filter(sharesWellness).length,
      })).sort((a, b) => b.resident_count - a.resident_count);

      // This office's own recent activity (audit log).
      const staff = staffRes.data || [];
      const staffName = new Map(staff.map((s) => [s.user_id, s.name]));
      let activity = [];
      if (staff.length) {
        const { data: logs } = await supabase.from('Audit_Log').select('log_id, actor_user_id, action, outcome, created_at')
          .in('actor_user_id', staff.map((s) => s.user_id)).order('created_at', { ascending: false }).limit(80);
        // Repeats of the same thing by the same person within 10 minutes (e.g.
        // reloading the resident list) are one line with a count.
        for (const l of logs || []) {
          const item = { id: l.log_id, label: activityLabel(l.action), by: staffName.get(l.actor_user_id) || 'Barangay office', at: l.created_at, refused: l.outcome === 'failure', count: 1 };
          if (!item.label) continue;
          const prev = activity[activity.length - 1];
          if (prev && prev.label === item.label && prev.by === item.by && prev.refused === item.refused
            && new Date(prev.first_at || prev.at) - new Date(item.at) < 10 * 60000) {
            prev.count += 1; prev.first_at = prev.first_at || prev.at;
            continue;
          }
          activity.push(item);
          if (activity.length > 12) { activity.pop(); break; }
        }
        activity = activity.map(({ first_at, ...a }) => a); // eslint-disable-line no-unused-vars
      }

      const assessments = assessRes.error ? [] : assessRes.data || [];
      res.json({
        resident_count: ids.length,
        policy_version: policy?.current?.version || null,
        privacy: { accepted, accepted_pct: pct(accepted), outdated, declined, none: ids.length - accepted - outdated - declined },
        sharing: { share_wellness: shareWellness, share_wellness_pct: pct(shareWellness), ai_companion: aiCompanion, ai_companion_pct: pct(aiCompanion) },
        assessment: {
          residents: new Set(assessments.map((c) => c.user_id)).size,
          records: assessments.length,
          latest: assessments[0]?.granted_at || null,
        },
        access: {
          psychologists,
          office_accounts: staff.length,
          admin_accounts: adminRes.count || 0,
        },
        activity,
        protections: [
          'Every resident must accept the Privacy Policy before using OpenUp, and can withdraw consent or ask for their data at any time.',
          "Psychologists see a resident's mood and wellness history only when that resident has turned on wellness sharing.",
          'Private progress notes are visible only to the psychologist who wrote them. Session summaries are shared only with the resident in that session.',
          'Your office sees only residents registered in your barangay. Other barangays appear only as totals, never as individuals.',
          'Resident inquiries are visible only to the resident and the psychologist they contacted.',
          'Opening sensitive records and exporting reports is recorded in the audit log.',
          'All data is stored in tables protected by row-level security; only the OpenUp server can read or write it.',
        ],
      });
    } catch (e) { return fail(res, e); }
  });
}

module.exports = { createLguInsights, activityLabel };
