// Super Admin control center: platform overview, needs-attention items,
// activity feed, security summary, analytics, live service health and the
// emergency-escalation workflow. Everything is computed from real records;
// nothing is estimated or hard-coded. Mental-health data appears only as
// aggregate counts (no journals, assessments, chats or notes).

const DAY = 864e5;
const isMissingSchema = (e) => /does not exist|schema cache|Could not find/i.test(e?.message || '');
const count = (rows, f) => (rows || []).filter(f).length;
const tally = (rows, key) => (rows || []).reduce((m, r) => { const k = r[key] ?? 'unknown'; m[k] = (m[k] || 0) + 1; return m; }, {});
const ESC_STATUSES = ['new', 'under_review', 'assigned', 'resolved'];
const ESC_PRIORITIES = ['critical', 'high', 'moderate'];

async function timed(fn, ms = 6000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { return await fn(ctrl.signal); } finally { clearTimeout(t); }
}

function createAdminOverview({ supabase, app, requireAuth, requireRole, jwt, io, canSignJaas, notify = async () => ({}) }) {
  const admin = [requireAuth, requireRole('admin')];

  // ---------------- Overview ----------------
  app.get('/admin/overview', ...admin, async (req, res) => {
    const now = Date.now();
    const since7 = new Date(now - 7 * DAY).toISOString();
    const since30 = new Date(now - 30 * DAY).toISOString();
    const q = (p) => p.then((r) => r).catch((e) => ({ error: e }));
    const [users, psychs, subs, reqs, credits, pays, escs, reports, held, dataReqs, audit, secNotes, barangays] = await Promise.all([
      q(supabase.from('User').select('user_id, name, role, status, created_at, barangay_id')),
      q(supabase.from('Psychologist').select('user_id, verification_status, verification_submitted_at, verification_decided_at, pending_credentials, User(name)')),
      q(supabase.from('Subscription').select('subscription_id, barangay_id, status, expires_at, plan_name')),
      q(supabase.from('Subscription_Request').select('request_id, barangay_id, plan_name, kind, status, payment_status, requested_at, approved_at, activated_at, rejected_at')),
      q(supabase.from('Care_Credit').select('status, amount')),
      q(supabase.from('Payment').select('status, amount, paid_at, created_at')),
      q(supabase.from('Emergency_Escalation').select('*')),
      q(supabase.from('Testimonial_Report').select('report_id', { count: 'exact', head: true }).eq('status', 'open')),
      q(supabase.from('Testimonial').select('testimonial_id', { count: 'exact', head: true }).eq('status', 'held')),
      q(supabase.from('Data_Request').select('request_id', { count: 'exact', head: true }).in('status', ['pending', 'in_review'])),
      q(supabase.from('Audit_Log').select('log_id, actor_user_id, actor_role, action, resource_type, resource_id, outcome, status_code, created_at').gte('created_at', since30).order('created_at', { ascending: false }).limit(2000)),
      q(supabase.from('Notification').select('notification_id', { count: 'exact', head: true }).eq('user_id', req.user.user_id).eq('topic', 'security').eq('read', false)),
      q(supabase.from('Barangay').select('barangay_id, name')),
    ]);
    if (users.error) return res.status(500).json({ error: users.error.message });
    const bName = new Map((barangays.data || []).map((b) => [b.barangay_id, b.name]));
    const U = users.data || [];
    const active = (u) => String(u.status || 'active').toLowerCase() === 'active';
    const P = psychs.data || [];
    const S = subs.data || [];
    const R = reqs.data || [];
    const A = audit.data || [];
    const in14 = now + 14 * DAY;
    const in30 = now + 30 * DAY;
    const subActive = S.filter((s) => s.status === 'active' && (!s.expires_at || new Date(s.expires_at).getTime() > now));
    const escRows = (escs.data || []).map((e) => ({ ...e, status: e.status || 'new', priority: e.priority || 'critical' }));
    const escOpen = escRows.filter((e) => e.status !== 'resolved');

    const overview = {
      users: {
        residents: count(U, (u) => u.role === 'resident'),
        psychologists: count(U, (u) => u.role === 'psychologist'),
        lgu: count(U, (u) => u.role === 'lgu'),
        admins: count(U, (u) => u.role === 'admin'),
        active: count(U, active),
        suspended: count(U, (u) => String(u.status).toLowerCase() === 'suspended'),
        new_7d: count(U, (u) => u.created_at >= since7),
      },
      verification: {
        pending: count(P, (p) => p.verification_status === 'pending'),
        info_requested: count(P, (p) => p.verification_status === 'info_requested'),
        approved: count(P, (p) => p.verification_status === 'approved'),
        denied: count(P, (p) => p.verification_status === 'denied'),
        not_submitted: count(P, (p) => !p.verification_status || p.verification_status === 'not_submitted'),
        credential_updates: count(P, (p) => !!p.pending_credentials),
      },
      subscriptions: {
        active: subActive.length,
        expiring_30d: count(subActive, (s) => s.expires_at && new Date(s.expires_at).getTime() <= in30),
        expired: count(S, (s) => s.status === 'expired' || (s.status === 'active' && s.expires_at && new Date(s.expires_at).getTime() <= now)),
        cancelled: count(S, (s) => s.status === 'cancelled'),
        requests_pending: count(R, (r) => r.status === 'pending'),
        payments_to_verify: count(R, (r) => r.payment_status === 'submitted' && ['pending', 'approved', 'scheduled'].includes(r.status)),
        upcoming_activation: count(R, (r) => ['approved', 'scheduled'].includes(r.status)),
        barangays: (barangays.data || []).length,
      },
      finance: {
        requests_total: R.length,
        requests_pending: count(R, (r) => r.status === 'pending'),
        requests_approved: count(R, (r) => ['approved', 'scheduled', 'activated'].includes(r.status)),
        requests_rejected: count(R, (r) => r.status === 'rejected'),
        care_credits_issued: (credits.data || []).length,
        care_credits_used: count(credits.data, (c) => c.status === 'used'),
        care_credits_available: count(credits.data, (c) => c.status === 'available'),
        payments: tally(pays.data, 'status'),
        payments_paid_total: (pays.data || []).filter((p) => p.status === 'paid').reduce((s, p) => s + Number(p.amount || 0), 0),
      },
      escalations: {
        open: escOpen.length,
        new: count(escRows, (e) => e.status === 'new'),
        critical_open: count(escOpen, (e) => e.priority === 'critical'),
        tracking_available: !escs.error && (escs.data?.length ? 'status' in escs.data[0] : null),
      },
    };

    const failedLogins24 = count(A, (a) => a.action === 'POST /auth/login' && a.outcome === 'failure' && a.created_at >= new Date(now - DAY).toISOString());
    const security = {
      monitoring: !audit.error,
      failed_logins_24h: failedLogins24,
      failed_logins_7d: count(A, (a) => a.action === 'POST /auth/login' && a.outcome === 'failure' && a.created_at >= since7),
      refused_access_7d: count(A, (a) => a.status_code === 403 && a.created_at >= since7),
      admin_actions_7d: count(A, (a) => a.actor_role === 'admin' && a.created_at >= since7),
      account_changes_7d: count(A, (a) => /\/admin\/(users|lgu-accounts)\/:id(\/status)?$/.test(a.action.split(' ')[1] || '') && a.action.startsWith('PATCH') && a.created_at >= since7),
      sensitive_reads_7d: count(A, (a) => a.action.startsWith('GET') && a.created_at >= since7),
      identity_lookups_7d: count(A, (a) => a.action.startsWith('identity_lookup') && a.created_at >= since7),
      data_exports_7d: count(A, (a) => a.action === 'GET /privacy/me/export' && a.created_at >= since7),
      unread_security_alerts: secNotes.count || 0,
      recent: A.filter((a) => a.outcome === 'failure' || a.actor_role === 'admin' || a.action.startsWith('identity_lookup') || a.status_code === 403).slice(0, 8)
        .map((a) => ({ at: a.created_at, action: a.action, role: a.actor_role || 'anonymous', outcome: a.outcome, status_code: a.status_code, resource: a.resource_type ? `${a.resource_type}${a.resource_id ? ` #${a.resource_id}` : ''}` : null })),
    };

    // Needs Your Attention: only items with something to do (count > 0) are shown by the client.
    const attention = [
      { key: 'escalations', label: 'Open emergency escalations', count: escOpen.length, severity: 'critical', link: '#escalations' },
      { key: 'verifications', label: 'Psychologists awaiting verification', count: overview.verification.pending, severity: 'high', link: '/admin/psychologists?tab=verification&status=pending' },
      { key: 'credentials', label: 'Credential updates to review', count: overview.verification.credential_updates, severity: 'medium', link: '/admin/psychologists?tab=verification&status=approved' },
      { key: 'sub_requests', label: 'Subscription requests to review', count: overview.subscriptions.requests_pending, severity: 'high', link: '/admin/subscriptions?requests=pending' },
      { key: 'sub_payments', label: 'Subscription payments to verify', count: overview.subscriptions.payments_to_verify, severity: 'high', link: '/admin/subscriptions?requests=all' },
      { key: 'expiring', label: 'Subscriptions expiring within 14 days', count: count(subActive, (s) => s.expires_at && new Date(s.expires_at).getTime() <= in14), severity: 'medium', link: '/admin/subscriptions' },
      { key: 'testimonial_safety', label: 'Testimonials held for safety review', count: held.count || 0, severity: 'critical', link: '/admin/community?tab=safety' },
      { key: 'testimonial_reports', label: 'Reported testimonial content', count: reports.count || 0, severity: 'medium', link: '/admin/community?tab=reports' },
      { key: 'data_requests', label: 'Privacy / data requests', count: dataReqs.count || 0, severity: 'medium', link: '/admin/privacy?tab=requests' },
      { key: 'security', label: 'Unread security alerts', count: security.unread_security_alerts, severity: 'high', link: '/notifications' },
    ];

    // Activity feed (no mental-health content; residents are never named here).
    const activity = [];
    for (const u of U.filter((x) => x.created_at >= since30)) {
      if (u.role === 'resident') activity.push({ at: u.created_at, type: 'registration', role: 'resident', description: `New resident registered${bName.get(u.barangay_id) ? ` in ${bName.get(u.barangay_id)}` : ''}`, status: active(u) ? 'active' : String(u.status).toLowerCase(), link: '/admin/residents' });
      if (u.role === 'psychologist') activity.push({ at: u.created_at, type: 'registration', role: 'psychologist', description: `New psychologist account: ${u.name}`, status: 'registered', link: '/admin/psychologists' });
      if (u.role === 'lgu') activity.push({ at: u.created_at, type: 'registration', role: 'lgu', description: `LGU account created for ${bName.get(u.barangay_id) || 'a barangay'}`, status: active(u) ? 'active' : String(u.status).toLowerCase(), link: '/admin/lgu-accounts' });
    }
    for (const p of P) {
      if (p.verification_submitted_at >= since30) activity.push({ at: p.verification_submitted_at, type: 'verification', role: 'psychologist', description: `${p.User?.name || 'A psychologist'} submitted credentials`, status: p.verification_status, link: '/admin/psychologists?tab=verification&status=pending' });
      if (p.verification_decided_at >= since30 && ['approved', 'denied', 'info_requested'].includes(p.verification_status)) activity.push({ at: p.verification_decided_at, type: 'verification', role: 'admin', description: `${p.User?.name || 'Psychologist'} ${p.verification_status === 'approved' ? 'was verified' : p.verification_status === 'denied' ? 'was denied' : 'was asked for more information'}`, status: p.verification_status, link: `/admin/psychologists?tab=verification&status=${p.verification_status}` });
    }
    for (const r of R) {
      const where = bName.get(r.barangay_id) || 'A barangay';
      if (r.requested_at >= since30) activity.push({ at: r.requested_at, type: 'subscription', role: 'lgu', description: `${where} requested ${r.kind === 'renewal' ? 'a renewal' : 'the'} ${r.plan_name || 'plan'}`, status: r.status, link: '/admin/subscriptions?requests=all' });
      if (r.activated_at >= since30) activity.push({ at: r.activated_at, type: 'subscription', role: 'admin', description: `${where}'s ${r.plan_name || 'plan'} was activated`, status: 'activated', link: '/admin/subscriptions' });
    }
    for (const p of (pays.data || []).filter((x) => x.status === 'paid' && x.paid_at >= since30)) {
      activity.push({ at: p.paid_at, type: 'payment', role: 'resident', description: `Session payment confirmed (₱${Number(p.amount || 0).toLocaleString('en-PH')})`, status: 'paid', link: '/admin/appointments' });
    }
    for (const e of escRows.filter((x) => x.created_at >= since30)) {
      activity.push({ at: e.created_at, type: 'escalation', role: 'psychologist', description: `Emergency escalation ESC-${String(e.escalation_id).padStart(4, '0')} raised during a session`, status: e.status, link: '#escalations' });
    }
    for (const a of A.filter((x) => x.actor_role === 'admin' && x.outcome === 'success' && /^(PATCH|POST|DELETE) \/admin\/(users|lgu-accounts)\/:id(\/status)?$/.test(x.action))) {
      activity.push({ at: a.created_at, type: 'account', role: 'admin', description: `Account ${a.action.endsWith('/status') ? 'status changed' : a.action.startsWith('DELETE') ? 'removed' : 'updated'} (user #${a.resource_id})`, status: 'done', link: '/admin/privacy?tab=audit' });
    }
    activity.sort((x, y) => String(y.at).localeCompare(String(x.at)));

    res.json({ generated_at: new Date().toISOString(), overview, attention, activity: activity.slice(0, 30), security });
  });

  // ---------------- Analytics (aggregates only) ----------------
  app.get('/admin/analytics', ...admin, async (req, res) => {
    const range = ['7d', '30d', '12m'].includes(req.query.range) ? req.query.range : '30d';
    const now = new Date();
    const monthly = range === '12m';
    const buckets = [];
    if (monthly) {
      for (let i = 11; i >= 0; i--) { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)); buckets.push(d.toISOString().slice(0, 7)); }
    } else {
      const n = range === '7d' ? 7 : 30;
      for (let i = n - 1; i >= 0; i--) buckets.push(new Date(now.getTime() - i * DAY).toISOString().slice(0, 10));
    }
    const since = monthly ? `${buckets[0]}-01` : buckets[0];
    const keyOf = (iso) => (iso ? String(iso).slice(0, monthly ? 7 : 10) : null);
    const q = (p) => p.then((r) => r).catch(() => ({ data: [] }));
    const [users, moods, bookingsNew, testimonials, saves, allBookings, subs, renewals, journals] = await Promise.all([
      q(supabase.from('User').select('role, created_at').gte('created_at', since)),
      q(supabase.from('Mood_Entry').select('user_id, entry_date').gte('entry_date', since)),
      q(supabase.from('Booking').select('created_at').gte('created_at', since)),
      q(supabase.from('Testimonial').select('created_at').gte('created_at', since)),
      q(supabase.from('Resource_Bookmark').select('created_at').gte('created_at', since)),
      q(supabase.from('Booking').select('status, completed_at, created_at, Payment(status)').gte('created_at', since)),
      q(supabase.from('Subscription').select('status, expires_at')),
      q(supabase.from('Subscription_Request').select('kind, status, requested_at').gte('requested_at', since)),
      q(supabase.from('Voice_Journal').select('created_at').gte('created_at', since)),
    ]);
    const series = buckets.map((b) => ({ key: b, residents: 0, psychologists: 0, lgu: 0, mood_checkins: 0, active_residents: 0, bookings: 0, testimonials: 0, resource_saves: 0, journals: 0 }));
    const idx = new Map(buckets.map((b, i) => [b, i]));
    const add = (iso, field) => { const i = idx.get(keyOf(iso)); if (i !== undefined) series[i][field] += 1; };
    for (const u of users.data || []) add(u.created_at, u.role === 'resident' ? 'residents' : u.role === 'psychologist' ? 'psychologists' : u.role === 'lgu' ? 'lgu' : '_');
    const activeSets = buckets.map(() => new Set());
    for (const m of moods.data || []) { add(m.entry_date, 'mood_checkins'); const i = idx.get(keyOf(m.entry_date)); if (i !== undefined) activeSets[i].add(m.user_id); }
    activeSets.forEach((s, i) => { series[i].active_residents = s.size; });
    for (const b of bookingsNew.data || []) add(b.created_at, 'bookings');
    for (const t of testimonials.data || []) add(t.created_at, 'testimonials');
    for (const s of saves.data || []) add(s.created_at, 'resource_saves');
    for (const j of journals.data || []) add(j.created_at, 'journals');
    series.forEach((s) => { delete s._; });

    const appt = { pending: 0, awaiting_payment: 0, confirmed: 0, completed: 0, cancelled: 0 };
    for (const b of allBookings.data || []) {
      if (b.completed_at) appt.completed += 1;
      else if (['cancelled', 'declined', 'reschedule_rejected'].includes(b.status)) appt.cancelled += 1;
      else if (b.status === 'pending' || b.status === 'reschedule_proposed') appt.pending += 1;
      else if (b.status === 'confirmed' && (b.Payment || []).some((p) => p.status === 'paid')) appt.confirmed += 1;
      else appt.awaiting_payment += 1;
    }
    const t = now.getTime();
    const S = subs.data || [];
    const subscription = {
      active: count(S, (s) => s.status === 'active' && (!s.expires_at || new Date(s.expires_at).getTime() > t + 30 * DAY)),
      expiring: count(S, (s) => s.status === 'active' && s.expires_at && new Date(s.expires_at).getTime() > t && new Date(s.expires_at).getTime() <= t + 30 * DAY),
      expired: count(S, (s) => s.status === 'expired' || (s.status === 'active' && s.expires_at && new Date(s.expires_at).getTime() <= t)),
      cancelled: count(S, (s) => s.status === 'cancelled'),
      renewal_requests: count(renewals.data, (r) => r.kind === 'renewal'),
      new_requests: count(renewals.data, (r) => r.kind !== 'renewal'),
    };
    res.json({ range, granularity: monthly ? 'month' : 'day', series, appointments: appt, subscriptions: subscription });
  });

  // ---------------- System health (live checks, cached 60s) ----------------
  let healthCache = null;
  const STATUS = { ok: 'operational', warn: 'needs_attention', off: 'not_configured', down: 'unavailable', unknown: 'monitoring_unavailable' };

  async function checkHttp(url, init, okCodes = [200]) {
    try {
      const r = await timed((signal) => fetch(url, { ...init, signal }));
      return { code: r.status, ok: okCodes.includes(r.status) };
    } catch (e) {
      return { code: 0, ok: false, error: e.name === 'AbortError' ? 'timed out' : 'unreachable' };
    }
  }

  async function runHealth() {
    const services = [];
    const push = (key, label, status, detail) => services.push({ key, label, status, detail });

    const t0 = Date.now();
    const { error: dbError } = await supabase.from('Barangay').select('barangay_id').limit(1);
    push('database', 'Database', dbError ? STATUS.down : STATUS.ok, dbError ? `Query failed: ${dbError.message}` : `Live query answered in ${Date.now() - t0} ms.`);

    if (!process.env.JWT_SECRET) push('auth', 'Authentication', STATUS.down, 'JWT_SECRET is missing, so nobody can sign in.');
    else {
      try {
        const tok = jwt.sign({ hc: 1 }, process.env.JWT_SECRET, { expiresIn: 10 });
        jwt.verify(tok, process.env.JWT_SECRET);
        push('auth', 'Authentication', dbError ? STATUS.warn : STATUS.ok, dbError ? 'Sign-in tokens work, but the user database is unreachable.' : 'Sign-in tokens are issued and verified correctly.');
      } catch (e) { push('auth', 'Authentication', STATUS.down, `Token check failed: ${e.message}`); }
    }

    if (!process.env.GROQ_API_KEY) push('ai', 'AI Companion', STATUS.off, 'GROQ_API_KEY is not set; the companion uses its offline replies.');
    else {
      const r = await checkHttp('https://api.groq.com/openai/v1/models', { headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` } });
      push('ai', 'AI Companion', r.ok ? STATUS.ok : r.code === 401 ? STATUS.warn : r.code === 429 ? STATUS.warn : STATUS.down,
        r.ok ? 'The AI provider accepted the API key.' : r.code === 401 ? 'The AI provider rejected the API key.' : r.code === 429 ? 'The free-tier rate limit is reached right now; replies may be slower.' : `The AI provider is ${r.error || `returning HTTP ${r.code}`}.`);
    }

    if (!(process.env.MAILJET_API_KEY && process.env.MAILJET_SECRET_KEY)) push('email', 'Email (verification & reset codes)', STATUS.off, 'Mailjet keys are not set, so verification and reset emails are not sent.');
    else {
      const auth = Buffer.from(`${process.env.MAILJET_API_KEY}:${process.env.MAILJET_SECRET_KEY}`).toString('base64');
      const r = await checkHttp('https://api.mailjet.com/v3/REST/sender?Limit=1', { headers: { Authorization: `Basic ${auth}` } });
      push('email', 'Email (verification & reset codes)', r.ok ? STATUS.ok : r.code === 401 ? STATUS.warn : STATUS.down,
        r.ok ? 'Mailjet accepted the credentials.' : r.code === 401 ? 'Mailjet rejected the credentials.' : `Mailjet is ${r.error || `returning HTTP ${r.code}`}.`);
    }

    if (!process.env.PAYMONGO_SECRET_KEY) {
      const demo = ['true', '1', 'yes'].includes(String(process.env.DEMO_PAYMENTS || '').toLowerCase());
      push('payments', 'Payments', demo ? STATUS.warn : STATUS.off, demo ? 'Demo mode: payments are simulated, no real money is collected. Remove DEMO_PAYMENTS for real users.' : 'PayMongo is not configured; residents can only use Care Credits.');
    } else {
      const auth = Buffer.from(`${process.env.PAYMONGO_SECRET_KEY}:`).toString('base64');
      // A lookup of a non-existent intent: 404 means the key was accepted.
      const r = await checkHttp('https://api.paymongo.com/v1/payment_intents/pi_openup_healthcheck', { headers: { Authorization: `Basic ${auth}` } }, [200, 404]);
      push('payments', 'Payments', r.ok ? STATUS.ok : r.code === 401 ? STATUS.warn : STATUS.down, r.ok ? 'PayMongo accepted the secret key.' : r.code === 401 ? 'PayMongo rejected the secret key.' : `PayMongo is ${r.error || `returning HTTP ${r.code}`}.`);
    }

    if (!(process.env.JAAS_APP_ID && process.env.JAAS_KEY_ID)) push('video', 'Video consultations', STATUS.off, 'Jitsi (JaaS) credentials are not set.');
    else {
      const signs = canSignJaas ? canSignJaas() : false;
      push('video', 'Video consultations', signs ? STATUS.unknown : STATUS.warn, signs
        ? 'Credentials load and session tokens sign correctly. 8x8 has no status check, so the room itself is only confirmed when a session starts.'
        : 'The JaaS private key could not sign a session token.');
    }

    const { error: stErr } = await supabase.storage.from('resources').list('', { limit: 1 });
    push('storage', 'File & resource storage', stErr ? STATUS.down : STATUS.ok, stErr ? `Storage request failed: ${stErr.message}` : 'Files can be listed from storage.');

    const { error: nErr } = await supabase.from('Notification').select('notification_id', { head: true, count: 'exact' }).limit(1);
    const live = io?.engine?.clientsCount;
    push('notifications', 'Notifications', nErr ? STATUS.down : STATUS.ok, nErr ? `Notification store failed: ${nErr.message}` : `Notification store is reachable; ${live ?? 0} live real-time connection${live === 1 ? '' : 's'}.`);

    // Care Credit ledger reconciliation (kept from the original health card).
    const { data: credits, error: creditsError } = await supabase.from('Care_Credit').select('credit_id, status');
    let ledger = { reconciled: null, total_issued: 0, orphaned_used_credits: 0 };
    if (!creditsError) {
      const used = credits.filter((c) => c.status === 'used').map((c) => c.credit_id);
      let linked = new Set();
      if (used.length) { const { data: lb } = await supabase.from('Booking').select('care_credit_id').in('care_credit_id', used); linked = new Set((lb || []).map((b) => b.care_credit_id)); }
      const orphaned = used.filter((id) => !linked.has(id)).length;
      ledger = { reconciled: orphaned === 0, total_issued: credits.length, orphaned_used_credits: orphaned };
    }

    return {
      checked_at: new Date().toISOString(),
      services,
      care_credit_ledger: ledger,
      process_uptime_seconds: Math.round(process.uptime()),
      // older fields, kept for anything still reading them
      database: dbError ? 'offline' : 'online',
      integrations_configured: { ai_companion: !!process.env.GROQ_API_KEY, payments: !!process.env.PAYMONGO_SECRET_KEY, video_sessions: !!(process.env.JAAS_APP_ID && process.env.JAAS_KEY_ID) },
    };
  }

  app.get('/admin/system-health', ...admin, async (req, res) => {
    const fresh = req.query.refresh === '1';
    if (!fresh && healthCache && Date.now() - healthCache.at < 60000) return res.json({ ...healthCache.body, cached: true });
    try {
      const body = await runHealth();
      healthCache = { at: Date.now(), body };
      res.json(body);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // ---------------- Emergency escalations ----------------
  const caseId = (id) => `ESC-${String(id).padStart(4, '0')}`;
  async function escalationRows(filter) {
    let q = supabase.from('Emergency_Escalation').select('*, Psychologist(User(name)), Booking(resident_id, schedule, User(name, barangay_id))').order('created_at', { ascending: false });
    if (filter) q = filter(q);
    return q;
  }

  // List: case identifier, psychologist, barangay, time, priority, status.
  // The resident's name is only shown in the (audit-logged) detail view.
  app.get('/admin/escalations', ...admin, async (req, res) => {
    const { data, error } = await escalationRows();
    if (error) return res.status(500).json({ error: error.message });
    const { data: brgys } = await supabase.from('Barangay').select('barangay_id, name');
    const bName = new Map((brgys || []).map((b) => [b.barangay_id, b.name]));
    res.json(data.map((e) => ({
      escalation_id: e.escalation_id,
      case_id: caseId(e.escalation_id),
      created_at: e.created_at,
      status: e.status || 'new',
      priority: e.priority || 'critical',
      tracking_available: 'status' in e,
      psychologist: e.Psychologist?.User?.name || null,
      barangay: bName.get(e.Booking?.User?.barangay_id) || null,
      session_at: e.Booking?.schedule || null,
      // kept for the older dashboard card
      Psychologist: e.Psychologist, Booking: e.Booking ? { schedule: e.Booking.schedule } : null,
    })));
  });

  app.get('/admin/escalations/:id', ...admin, async (req, res) => {
    const { data, error } = await escalationRows((q) => q.eq('escalation_id', req.params.id).limit(1));
    if (error) return res.status(500).json({ error: error.message });
    const e = data?.[0];
    if (!e) return res.status(404).json({ error: 'Escalation not found' });
    const residentId = e.Booking?.resident_id;
    const [{ data: resident }, { data: psych }, { data: riskCase }] = await Promise.all([
      residentId ? supabase.from('User').select('user_id, name, email, status, barangay_id, Barangay(name)').eq('user_id', residentId).maybeSingle() : { data: null },
      supabase.from('Psychologist').select('user_id, User(name, email)').eq('psychologist_id', e.psychologist_id).maybeSingle(),
      residentId ? supabase.from('Risk_Case').select('case_id, priority, status, opened_at, assigned_to').eq('resident_id', residentId).not('status', 'in', '(resolved,closed)').order('opened_at', { ascending: false }).limit(1).maybeSingle() : { data: null },
    ]);
    res.json({
      escalation_id: e.escalation_id,
      case_id: caseId(e.escalation_id),
      created_at: e.created_at,
      status: e.status || 'new',
      priority: e.priority || 'critical',
      tracking_available: 'status' in e,
      admin_note: e.admin_note || null,
      updated_at: e.updated_at || null,
      resolved_at: e.resolved_at || null,
      escalation_note: e.note || null, // the psychologist's safety note -- not session/counseling notes
      session: { booking_id: e.booking_id, schedule: e.Booking?.schedule || null },
      resident: resident ? { user_id: resident.user_id, name: resident.name, email: resident.email, account_status: resident.status, barangay: resident.Barangay?.name || null } : null,
      psychologist: psych ? { name: psych.User?.name || null, email: psych.User?.email || null } : null,
      barangay_case: riskCase ? { case_id: riskCase.case_id, priority: riskCase.priority, status: riskCase.status, opened_at: riskCase.opened_at, assigned: !!riskCase.assigned_to } : null,
    });
  });

  app.patch('/admin/escalations/:id', ...admin, async (req, res) => {
    const updates = {};
    if (req.body?.status !== undefined) { if (!ESC_STATUSES.includes(req.body.status)) return res.status(400).json({ error: 'Unknown status.' }); updates.status = req.body.status; }
    if (req.body?.priority !== undefined) { if (!ESC_PRIORITIES.includes(req.body.priority)) return res.status(400).json({ error: 'Unknown priority.' }); updates.priority = req.body.priority; }
    if (req.body?.admin_note !== undefined) updates.admin_note = String(req.body.admin_note || '').trim().slice(0, 2000) || null;
    if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });
    const now = new Date().toISOString();
    if (updates.status) updates.resolved_at = updates.status === 'resolved' ? now : null;
    const { data, error } = await supabase.from('Emergency_Escalation').update({ ...updates, updated_by: req.user.user_id, updated_at: now }).eq('escalation_id', req.params.id).select('escalation_id, psychologist_id, status').maybeSingle();
    if (error) return res.status(isMissingSchema(error) ? 503 : 500).json({ error: isMissingSchema(error) ? 'Escalation tracking needs the db/admin_dashboard.sql migration.' : error.message });
    if (!data) return res.status(404).json({ error: 'Escalation not found' });
    if (updates.status === 'resolved') {
      const { data: p } = await supabase.from('Psychologist').select('user_id').eq('psychologist_id', data.psychologist_id).maybeSingle();
      if (p?.user_id) await notify([{ user_id: p.user_id, type: 'system', read: false, topic: 'safety', category: 'update', title: 'Your emergency escalation was resolved', body: `An OpenUp admin marked ${caseId(data.escalation_id)} as resolved.`, link: '/psychologist/dashboard' }]);
    }
    res.json({ escalation_id: data.escalation_id, status: data.status });
  });
}

module.exports = { createAdminOverview };
