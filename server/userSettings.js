// Personal Settings shared by every role (client/src/pages/Settings.jsx).
//
//   GET  /users/me/preferences          { language, theme }
//   PUT  /users/me/preferences          { language?, theme? }
//   GET  /users/me/account              own account summary (no password hash)
//   POST /support/reports               "Report a Problem"
//   GET  /support/reports/mine          the user's own reports and their status
//   GET  /admin/problem-reports         Super Admin inbox
//   PATCH /admin/problem-reports/:id    { status, admin_note }
//
// Only personal data and preferences live here. Platform-wide configuration
// stays in Admin > System Settings / Privacy Management.

const LANGS = ['en', 'fil', 'ceb'];
const THEMES = ['light', 'dark', 'system'];
const CATEGORIES = ['bug', 'account', 'appointment', 'payment', 'content', 'privacy', 'other'];
const STATUSES = ['open', 'in_progress', 'resolved'];
const MIGRATION = 'Settings are being updated. Please try again later.';
const missing = (e) => /language|theme|Problem_Report|schema cache|does not exist/i.test(e?.message || '');

function createUserSettings({ supabase, app, requireAuth, requireRole, sendNotifications, writeAudit }) {
  app.get('/users/me/preferences', requireAuth, async (req, res) => {
    const { data, error } = await supabase.from('User').select('language, theme').eq('user_id', req.user.user_id).maybeSingle();
    if (error) return missing(error) ? res.json({ language: 'en', theme: 'system', available: false }) : res.status(500).json({ error: error.message });
    res.json({ language: data?.language || 'en', theme: data?.theme || 'system', available: true });
  });

  app.put('/users/me/preferences', requireAuth, async (req, res) => {
    const patch = {};
    if (req.body?.language !== undefined) {
      if (!LANGS.includes(req.body.language)) return res.status(400).json({ error: 'Choose English, Filipino or Cebuano.' });
      patch.language = req.body.language;
    }
    if (req.body?.theme !== undefined) {
      if (!THEMES.includes(req.body.theme)) return res.status(400).json({ error: 'Choose Light, Dark or System default.' });
      patch.theme = req.body.theme;
    }
    if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to save.' });
    const { data, error } = await supabase.from('User').update(patch).eq('user_id', req.user.user_id).select('language, theme').maybeSingle();
    if (error) return res.status(missing(error) ? 503 : 500).json({ error: missing(error) ? MIGRATION : error.message });
    res.json(data);
  });

  app.get('/users/me/account', requireAuth, async (req, res) => {
    const { data, error } = await supabase.from('User')
      .select('user_id, name, email, role, status, created_at, auth_provider, google_uid, Barangay(name, city)')
      .eq('user_id', req.user.user_id).maybeSingle();
    if (error || !data) return res.status(404).json({ error: 'Account not found' });
    res.json({
      user_id: data.user_id, name: data.name, email: data.email, role: data.role, status: data.status,
      member_since: data.created_at,
      sign_in_method: data.auth_provider === 'google' || data.google_uid ? (data.auth_provider === 'google' ? 'google' : 'password+google') : 'password',
      barangay: data.Barangay ? [data.Barangay.name, data.Barangay.city].filter(Boolean).join(', ') : null,
    });
  });

  app.post('/support/reports', requireAuth, async (req, res) => {
    const b = req.body || {};
    const category = CATEGORIES.includes(b.category) ? b.category : null;
    const subject = String(b.subject || '').trim().slice(0, 120);
    const description = String(b.description || '').trim().slice(0, 2000);
    const page = String(b.page || '').trim().slice(0, 200) || null;
    if (!category) return res.status(400).json({ error: 'Choose what the problem is about.' });
    if (subject.length < 4) return res.status(400).json({ error: 'Add a short title (at least 4 characters).' });
    if (description.length < 10) return res.status(400).json({ error: 'Describe the problem (at least 10 characters).' });

    const { data, error } = await supabase.from('Problem_Report')
      .insert([{ user_id: req.user.user_id, reporter_role: req.user.role, category, subject, description, page }])
      .select('report_id, created_at, status').single();
    if (error) return res.status(missing(error) ? 503 : 500).json({ error: missing(error) ? MIGRATION : error.message });

    const { data: admins } = await supabase.from('User').select('user_id').eq('role', 'admin').eq('status', 'active');
    if (admins?.length) {
      sendNotifications(admins.map((a) => ({
        user_id: a.user_id, type: 'system', read: false,
        title: `Problem reported: ${subject}`,
        body: `A ${req.user.role === 'lgu' ? 'barangay staff member' : req.user.role} reported a ${category} problem. Open Settings > Help & Support to review it.`,
        link: '/settings?section=help',
      }))).catch(() => {});
    }
    res.status(201).json(data);
  });

  app.get('/support/reports/mine', requireAuth, async (req, res) => {
    const { data, error } = await supabase.from('Problem_Report')
      .select('report_id, category, subject, status, created_at, updated_at')
      .eq('user_id', req.user.user_id).order('created_at', { ascending: false }).limit(20);
    if (error) return missing(error) ? res.json([]) : res.status(500).json({ error: error.message });
    res.json(data);
  });

  app.get('/admin/problem-reports', requireAuth, requireRole('admin'), async (req, res) => {
    const status = STATUSES.includes(req.query.status) ? req.query.status : null;
    let q = supabase.from('Problem_Report')
      .select('report_id, user_id, reporter_role, category, subject, description, page, status, admin_note, created_at, updated_at, User(name, email)')
      .order('created_at', { ascending: false }).limit(100);
    if (status) q = q.eq('status', status);
    const { data, error } = await q;
    if (error) return missing(error) ? res.json([]) : res.status(500).json({ error: error.message });
    res.json(data);
  });

  app.patch('/admin/problem-reports/:id', requireAuth, requireRole('admin'), async (req, res) => {
    const id = Number(req.params.id);
    const status = req.body?.status;
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid report.' });
    if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Choose a valid status.' });
    const patch = { status, updated_at: new Date().toISOString() };
    if (req.body?.admin_note !== undefined) patch.admin_note = String(req.body.admin_note || '').trim().slice(0, 1000) || null;
    const { data, error } = await supabase.from('Problem_Report').update(patch).eq('report_id', id).select('report_id, user_id, subject, status').maybeSingle();
    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: 'Report not found.' });
    if (data.user_id && status === 'resolved') {
      sendNotifications([{ user_id: data.user_id, type: 'system', read: false, title: 'Your reported problem was resolved', body: `“${data.subject}” has been marked resolved. Thank you for letting us know.`, link: '/settings?section=help' }]).catch(() => {});
    }
    writeAudit({ actor: req.user, action: `Problem report marked ${status}`, resourceType: 'problem_report', resourceId: id });
    res.json(data);
  });
}

module.exports = { createUserSettings };
