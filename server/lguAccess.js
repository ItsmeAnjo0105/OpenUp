// LGU role-based access control (final-defense panel recommendation).
//
// Every barangay login has role 'lgu' plus an lgu_role:
//   admin  LGU Administrator  -- everything the barangay account could do before,
//                                plus managing GAD and SK personnel
//   gad    GAD Personnel      -- aggregated community wellness statistics, reports,
//                                and gender-focused wellness programs
//   sk     SK Personnel       -- aggregated (youth/age) wellness statistics, reports,
//                                and youth-focused wellness programs
//
// Enforcement is on the server: guard() runs before every route. For GAD and SK
// it is deny-by-default -- only the read-only, aggregated endpoints in GAD_SK_ALLOWED
// (plus their own program actions) are reachable, whatever URL is typed. The role
// and status are read from the database on each request (cached a few seconds),
// so a role change or deactivation takes effect immediately, not at next login.
//
// Account hierarchy: the Super Admin creates LGU Administrators (index.js
// /admin/lgu-accounts); an LGU Administrator invites GAD and SK personnel for
// their own barangay only (routes below). Personnel are deactivated, never
// deleted, so their history stays.
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');

const LGU_ROLES = { admin: 'LGU Administrator', gad: 'GAD Personnel', sk: 'SK Personnel' };
const PERSONNEL_ROLES = ['gad', 'sk'];
// Program focus each role may create/edit. The LGU Administrator manages all.
const PROGRAM_FOCUS_FOR = { admin: ['general', 'gender', 'youth'], gad: ['gender'], sk: ['youth'] };
const INVITE_HOURS = 72;
const MIN_PASSWORD = 8;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Read-only, aggregated endpoints GAD and SK personnel may use. Nothing here
// returns resident names, journals, conversations, individual assessments or
// session notes (those live in residents, risk cases, care credits, etc.).
const GAD_SK_ALLOWED = [
  ['GET', /^\/lgu\/me\/access$/],
  ['GET', /^\/lgu\/me\/wellness-index$/],
  ['GET', /^\/lgu\/me\/monitoring$/],
  ['GET', /^\/lgu\/me\/age-analytics$/],
  ['GET', /^\/lgu\/citywide-overview$/],
  ['GET', /^\/lgu\/me\/monthly-report$/],
  ['GET', /^\/lgu\/me\/engagement$/],
  ['GET', /^\/lgu\/me\/risk-summary$/], // totals only -- never the individual alerts
  ['GET', /^\/lgu\/me\/psychologist-engagement$/],
  ['GET', /^\/lgu\/me\/export\/(wellness|monitoring|dashboard|psychologists)$/],
  ['GET', /^\/lgu\/me\/contact$/],
  ['GET', /^\/lgu\/me\/emergency-contacts$/],
  ['GET', /^\/lgu\/me\/programs$/],
  ['POST', /^\/lgu\/me\/programs$/],
  ['PATCH', /^\/lgu\/me\/programs\/\d+$/],
];
// Pages each role can open (the client hides the rest; the server blocks their data).
const PAGE_ACCESS = {
  admin: 'all',
  gad: ['/lgu/overview', '/lgu/risk-summary', '/lgu/heatmap', '/lgu/report', '/lgu/wellness-index', '/lgu/psychologists', '/lgu/programs', '/lgu/profile'],
  sk: ['/lgu/overview', '/lgu/risk-summary', '/lgu/heatmap', '/lgu/report', '/lgu/wellness-index', '/lgu/psychologists', '/lgu/programs', '/lgu/profile'],
};
const PERMISSIONS = {
  admin: [
    'Manage GAD and SK personnel accounts', 'Manage barangay wellness programs', 'View barangay reports and analytics',
    'Monitor wellness trends and risk alerts', 'Manage residents and risk cases', 'Manage Care Credits, subscription and funding',
  ],
  gad: [
    'View aggregated community wellness statistics', 'View the Risk Alerts Summary (totals only, no names)', 'View the barangay heatmap and age demographics (totals only)',
    'View and export aggregated reports', 'Organize and update gender-focused wellness programs', 'Record program participation and outcomes',
  ],
  sk: [
    'View aggregated youth and age-group wellness statistics', 'View the Risk Alerts Summary, including youth (15–30) totals', 'View the barangay heatmap (totals only)',
    'View and export aggregated reports', 'Organize and update youth-focused wellness programs', 'Record program participation and outcomes',
  ],
};
const NOT_ALLOWED = [
  'Resident names and personal records', 'Journals, AI Companion conversations and individual assessments',
  'Psychologist session notes', 'Individual risk alerts and risk cases (who is at risk)', 'Care Credits, subscription and funding', 'Managing accounts',
];

function createLguAccess({ supabase, app, requireAuth, requireRole, writeAudit, sendEmail, frontendUrl }) {
  // Before db/panel_recommendations.sql runs there is no lgu_role column: every
  // LGU account is then treated as an Administrator (exactly the old behaviour).
  let ready = null; let readyAt = 0;
  async function rolesReady() {
    if (ready !== null && Date.now() - readyAt < 60000) return ready;
    const { error } = await supabase.from('User').select('lgu_role').limit(1);
    ready = !error; readyAt = Date.now();
    return ready;
  }

  const cache = new Map(); // user_id -> { at, row }
  async function lguProfile(userId, fresh = false) {
    const hit = cache.get(userId);
    if (!fresh && hit && Date.now() - hit.at < 5000) return hit.row;
    const cols = (await rolesReady()) ? 'user_id, role, lgu_role, status, barangay_id, name' : 'user_id, role, status, barangay_id, name';
    const { data } = await supabase.from('User').select(cols).eq('user_id', userId).maybeSingle();
    const row = data ? { ...data, lgu_role: data.role === 'lgu' ? (data.lgu_role || 'admin') : null } : null;
    cache.set(userId, { at: Date.now(), row });
    return row;
  }
  const forget = (userId) => cache.delete(Number(userId));

  // Runs before every route. Only LGU tokens are looked at.
  app.use(async (req, res, next) => {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) return next();
    let payload;
    try { payload = jwt.verify(header.slice(7), process.env.JWT_SECRET); } catch { return next(); } // requireAuth reports it
    if (payload.role !== 'lgu') return next();
    try {
      const me = await lguProfile(payload.user_id);
      if (!me) return next();
      req.lguRole = me.lgu_role;
      if (me.status === 'suspended' || me.status === 'deactivated') return res.status(401).json({ error: 'This account has been deactivated. Contact your LGU Administrator.' });
      if (me.lgu_role === 'admin') return next();
      // GAD / SK: deny by default on every LGU route and every LGU-only write elsewhere.
      const lguRoute = req.path.startsWith('/lgu/') || /^\/privacy\/me\/report-export$/.test(req.path);
      if (!lguRoute) return next();
      if (GAD_SK_ALLOWED.some(([m, re]) => m === req.method && re.test(req.path))) return next();
      writeAudit({ actor: { user_id: me.user_id, role: `lgu:${me.lgu_role}` }, action: `DENIED ${req.method} ${req.path.replace(/\/\d+(?=\/|$)/g, '/:id')}`, resourceType: 'lgu_permission', outcome: 'failure', statusCode: 403 });
      return res.status(403).json({ error: `${LGU_ROLES[me.lgu_role]} accounts cannot access this. Only aggregated reports and ${me.lgu_role === 'gad' ? 'gender' : 'youth'}-focused programs are available to you.`, code: 'LGU_ROLE_FORBIDDEN' });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  const lgu = [requireAuth, requireRole('lgu')];
  const adminOnly = async (req, res, next) => {
    const me = await lguProfile(req.user.user_id);
    if (!me || me.lgu_role !== 'admin') return res.status(403).json({ error: 'Only the LGU Administrator can manage personnel.' });
    req.lguMe = me;
    next();
  };
  const needsMigration = (res) => res.status(503).json({ error: 'Run db/panel_recommendations.sql in Supabase to enable LGU personnel roles.' });

  // ---------------------------------------------------------------------------
  // What this LGU account can do (sidebar, page guard, overview page)
  // ---------------------------------------------------------------------------
  app.get('/lgu/me/access', ...lgu, async (req, res) => {
    const me = await lguProfile(req.user.user_id, true);
    if (!me) return res.status(404).json({ error: 'Account not found' });
    const { data: brgy } = await supabase.from('Barangay').select('name, city').eq('barangay_id', me.barangay_id).maybeSingle();
    res.json({
      lgu_role: me.lgu_role, role_label: LGU_ROLES[me.lgu_role], roles_enabled: await rolesReady(),
      pages: PAGE_ACCESS[me.lgu_role], permissions: PERMISSIONS[me.lgu_role], not_allowed: me.lgu_role === 'admin' ? [] : NOT_ALLOWED,
      program_focus: PROGRAM_FOCUS_FOR[me.lgu_role], barangay: brgy ? { name: brgy.name, city: brgy.city } : null,
    });
  });

  // ---------------------------------------------------------------------------
  // Personnel management (LGU Administrator, own barangay only)
  // ---------------------------------------------------------------------------
  const personnelCols = 'user_id, name, email, lgu_role, status, created_at, activated_at, deactivated_at, invite_expires_at, created_by';
  const serialize = (u) => ({
    user_id: u.user_id, name: u.name, email: u.email, lgu_role: u.lgu_role, role_label: LGU_ROLES[u.lgu_role],
    status: u.status === 'invited' && u.invite_expires_at && new Date(u.invite_expires_at) < new Date() ? 'invite_expired' : u.status,
    created_at: u.created_at, activated_at: u.activated_at, deactivated_at: u.deactivated_at, invite_expires_at: u.invite_expires_at,
  });
  async function ownPersonnel(req, res) {
    const { data: target } = await supabase.from('User').select(personnelCols + ', role, barangay_id').eq('user_id', Number(req.params.id)).maybeSingle();
    // Same barangay, GAD/SK only -- the Administrator account itself and other barangays are out of reach.
    if (!target || target.role !== 'lgu' || target.barangay_id !== req.lguMe.barangay_id || !PERSONNEL_ROLES.includes(target.lgu_role)) {
      res.status(404).json({ error: 'Personnel account not found in your barangay.' });
      return null;
    }
    return target;
  }

  // Invitation links must open on any phone, so never point them at localhost:
  // use the site the Administrator is on (if public), else FRONTEND_URL (if
  // public), else the live site. Local and live share one database, so an
  // invitation made locally can be completed on the live site.
  const isLocal = (u) => !u || /\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:|\/|$)/i.test(u);
  function inviteBase(req) {
    const origin = req?.headers?.origin;
    if (origin && !isLocal(origin) && /^https:\/\//.test(origin)) return origin.replace(/\/$/, '');
    const configured = frontendUrl();
    if (!isLocal(configured)) return configured.replace(/\/$/, '');
    return (process.env.PUBLIC_APP_URL || 'https://open-up-ucmain.vercel.app').replace(/\/$/, '');
  }

  async function sendInvite(req, user, barangayName, inviterName) {
    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + INVITE_HOURS * 3600000).toISOString();
    await supabase.from('User').update({ invite_token_hash: crypto.createHash('sha256').update(token).digest('hex'), invite_expires_at: expires }).eq('user_id', user.user_id);
    const link = `${inviteBase(req)}/account-setup?token=${token}`;
    const mail = await sendEmail({
      to: user.email, toName: user.name,
      subject: `You're invited to OpenUp as ${LGU_ROLES[user.lgu_role]}`,
      text: `Hello ${user.name},\n\n${inviterName} added you to OpenUp as ${LGU_ROLES[user.lgu_role]} for Barangay ${barangayName}.\n\nSet your password and activate your account here (the link expires in ${INVITE_HOURS} hours):\n${link}\n\nYou will see aggregated wellness reports and ${user.lgu_role === 'gad' ? 'gender' : 'youth'}-focused programs. Private resident records are never shown to this role.\n\nIf you were not expecting this, you can ignore this email.`,
    }).catch((e) => ({ ok: false, error: e.message }));
    return { emailed: Boolean(mail?.ok), email_error: mail?.ok ? null : (mail?.error || 'The email could not be sent.'), link: mail?.ok ? null : link, expires_at: expires };
  }
  const barangayNameOf = async (id) => (await supabase.from('Barangay').select('name').eq('barangay_id', id).maybeSingle()).data?.name || `#${id}`;

  app.get('/lgu/me/personnel', ...lgu, adminOnly, async (req, res) => {
    if (!(await rolesReady())) return needsMigration(res);
    const { data, error } = await supabase.from('User').select(personnelCols).eq('role', 'lgu').eq('barangay_id', req.lguMe.barangay_id).in('lgu_role', PERSONNEL_ROLES).order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    res.json({ personnel: (data || []).map(serialize), roles: { gad: LGU_ROLES.gad, sk: LGU_ROLES.sk }, permissions: { gad: PERMISSIONS.gad, sk: PERMISSIONS.sk }, not_allowed: NOT_ALLOWED });
  });

  // POST /lgu/me/personnel { name, email, lgu_role: 'gad' | 'sk' } -> invited account + email
  app.post('/lgu/me/personnel', ...lgu, adminOnly, async (req, res) => {
    if (!(await rolesReady())) return needsMigration(res);
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const role = req.body?.lgu_role;
    if (!PERSONNEL_ROLES.includes(role)) return res.status(400).json({ error: 'Choose GAD Personnel or SK Personnel. LGU Administrator and Super Admin accounts can only be created by the Super Admin.' });
    if (name.length < 2 || name.length > 100) return res.status(400).json({ error: 'Full name must be 2–100 characters.' });
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    const { data: dupe } = await supabase.from('User').select('user_id').eq('email', email).limit(1);
    if (dupe?.length) return res.status(409).json({ error: 'An account with this email already exists.' });
    // Unusable random password until they set their own through the invitation.
    const placeholder = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
    const { data: user, error } = await supabase.from('User').insert([{
      name, email, password: placeholder, role: 'lgu', lgu_role: role, barangay_id: req.lguMe.barangay_id, status: 'invited', created_by: req.user.user_id,
    }]).select(personnelCols).single();
    if (error) return res.status(500).json({ error: error.message });
    const invite = await sendInvite(req, user, await barangayNameOf(req.lguMe.barangay_id), req.lguMe.name);
    writeAudit({ actor: req.user, action: `Created ${LGU_ROLES[role]} account (invited ${email})`, resourceType: 'lgu_personnel', resourceId: user.user_id });
    res.status(201).json({ personnel: serialize({ ...user, invite_expires_at: invite.expires_at }), invite });
  });

  // PATCH /lgu/me/personnel/:id { name?, lgu_role? }
  app.patch('/lgu/me/personnel/:id', ...lgu, adminOnly, async (req, res) => {
    if (!(await rolesReady())) return needsMigration(res);
    const target = await ownPersonnel(req, res); if (!target) return undefined;
    const patch = {};
    if (req.body?.name !== undefined) {
      const name = String(req.body.name).trim();
      if (name.length < 2 || name.length > 100) return res.status(400).json({ error: 'Full name must be 2–100 characters.' });
      patch.name = name;
    }
    if (req.body?.lgu_role !== undefined) {
      if (!PERSONNEL_ROLES.includes(req.body.lgu_role)) return res.status(400).json({ error: 'Personnel can only be GAD or SK. Only the Super Admin manages LGU Administrators.' });
      patch.lgu_role = req.body.lgu_role;
    }
    if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to update.' });
    const { data, error } = await supabase.from('User').update(patch).eq('user_id', target.user_id).select(personnelCols).single();
    if (error) return res.status(500).json({ error: error.message });
    forget(target.user_id);
    if (patch.lgu_role && patch.lgu_role !== target.lgu_role) {
      writeAudit({ actor: req.user, action: `Changed role of ${target.email} from ${LGU_ROLES[target.lgu_role]} to ${LGU_ROLES[patch.lgu_role]}`, resourceType: 'lgu_personnel', resourceId: target.user_id });
    }
    if (patch.name) writeAudit({ actor: req.user, action: `Renamed personnel ${target.email}`, resourceType: 'lgu_personnel', resourceId: target.user_id });
    res.json({ personnel: serialize(data) });
  });

  const setStatus = (status) => async (req, res) => {
    if (!(await rolesReady())) return needsMigration(res);
    const target = await ownPersonnel(req, res); if (!target) return undefined;
    // Reactivating someone who never finished the invitation sends them back to "invited".
    const next = status === 'active' && !target.activated_at ? 'invited' : status;
    const { data, error } = await supabase.from('User').update({ status: next, deactivated_at: status === 'suspended' ? new Date().toISOString() : null })
      .eq('user_id', target.user_id).select(personnelCols).single();
    if (error) return res.status(500).json({ error: error.message });
    forget(target.user_id);
    writeAudit({ actor: req.user, action: `${status === 'suspended' ? 'Deactivated' : 'Reactivated'} ${LGU_ROLES[target.lgu_role]} ${target.email}`, resourceType: 'lgu_personnel', resourceId: target.user_id });
    res.json({ personnel: serialize(data) });
  };
  app.post('/lgu/me/personnel/:id/deactivate', ...lgu, adminOnly, setStatus('suspended'));
  app.post('/lgu/me/personnel/:id/reactivate', ...lgu, adminOnly, setStatus('active'));

  app.post('/lgu/me/personnel/:id/resend-invite', ...lgu, adminOnly, async (req, res) => {
    if (!(await rolesReady())) return needsMigration(res);
    const target = await ownPersonnel(req, res); if (!target) return undefined;
    if (target.status !== 'invited') return res.status(409).json({ error: target.activated_at ? 'This account is already activated.' : 'Reactivate this account first.' });
    const invite = await sendInvite(req, target, await barangayNameOf(req.lguMe.barangay_id), req.lguMe.name);
    writeAudit({ actor: req.user, action: `Resent invitation to ${target.email}`, resourceType: 'lgu_personnel', resourceId: target.user_id });
    res.json({ invite });
  });

  // ---------------------------------------------------------------------------
  // Invitation: set a password, activate the account (no login needed)
  // ---------------------------------------------------------------------------
  async function inviteUser(token) {
    if (!/^[a-f0-9]{64}$/.test(String(token || ''))) return null;
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const { data } = await supabase.from('User').select('user_id, name, email, role, lgu_role, status, barangay_id, invite_expires_at').eq('invite_token_hash', hash).maybeSingle();
    if (!data || data.status !== 'invited') return null;
    if (!data.invite_expires_at || new Date(data.invite_expires_at) < new Date()) return { expired: true };
    return data;
  }
  app.get('/auth/invite/:token', async (req, res) => {
    const u = await inviteUser(req.params.token);
    if (!u) return res.status(404).json({ error: 'This invitation link is invalid or has already been used.' });
    if (u.expired) return res.status(410).json({ error: 'This invitation has expired. Ask your LGU Administrator to resend it.' });
    res.json({ name: u.name, email: u.email, role_label: LGU_ROLES[u.lgu_role], barangay: await barangayNameOf(u.barangay_id) });
  });
  app.post('/auth/invite/accept', async (req, res) => {
    const u = await inviteUser(req.body?.token);
    if (!u) return res.status(404).json({ error: 'This invitation link is invalid or has already been used.' });
    if (u.expired) return res.status(410).json({ error: 'This invitation has expired. Ask your LGU Administrator to resend it.' });
    const password = String(req.body?.password || '');
    if (password.length < MIN_PASSWORD) return res.status(400).json({ error: `Password must be at least ${MIN_PASSWORD} characters.` });
    const { error } = await supabase.from('User').update({
      password: await bcrypt.hash(password, 10), status: 'active', activated_at: new Date().toISOString(), invite_token_hash: null, invite_expires_at: null,
    }).eq('user_id', u.user_id).eq('status', 'invited');
    if (error) return res.status(500).json({ error: error.message });
    forget(u.user_id);
    writeAudit({ actor: { user_id: u.user_id, role: 'lgu' }, action: `Activated ${LGU_ROLES[u.lgu_role]} account from invitation`, resourceType: 'lgu_personnel', resourceId: u.user_id });
    res.json({ activated: true, email: u.email });
  });

  // ---------------------------------------------------------------------------
  // Super Admin oversight: every GAD/SK account, and deactivate/reactivate
  // ---------------------------------------------------------------------------
  app.get('/admin/lgu-personnel', requireAuth, requireRole('admin'), async (req, res) => {
    if (!(await rolesReady())) return res.json({ personnel: [], roles_enabled: false });
    const { data, error } = await supabase.from('User').select(`${personnelCols}, barangay_id, Barangay(name)`).eq('role', 'lgu').in('lgu_role', PERSONNEL_ROLES).order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    res.json({ roles_enabled: true, personnel: (data || []).map((u) => ({ ...serialize(u), barangay_id: u.barangay_id, barangay_name: u.Barangay?.name || null })) });
  });
  const adminPersonnelStatus = (action) => async (req, res) => {
    const { data: t } = await supabase.from('User').select('user_id, role, lgu_role, email, activated_at').eq('user_id', Number(req.params.id)).maybeSingle();
    if (!t || t.role !== 'lgu' || !PERSONNEL_ROLES.includes(t.lgu_role)) return res.status(404).json({ error: 'Personnel account not found.' });
    const off = action === 'deactivate';
    const status = off ? 'suspended' : (t.activated_at ? 'active' : 'invited');
    const { error } = await supabase.from('User').update({ status, deactivated_at: off ? new Date().toISOString() : null }).eq('user_id', t.user_id);
    if (error) return res.status(500).json({ error: error.message });
    forget(t.user_id);
    writeAudit({ actor: req.user, action: `Super Admin ${off ? 'deactivated' : 'reactivated'} ${LGU_ROLES[t.lgu_role]} ${t.email}`, resourceType: 'lgu_personnel', resourceId: t.user_id });
    res.json({ status });
  };
  app.post('/admin/lgu-personnel/:id/deactivate', requireAuth, requireRole('admin'), adminPersonnelStatus('deactivate'));
  app.post('/admin/lgu-personnel/:id/reactivate', requireAuth, requireRole('admin'), adminPersonnelStatus('reactivate'));

  // ---------------------------------------------------------------------------
  // Barangay wellness programs
  // ---------------------------------------------------------------------------
  const PROGRAM_STATUS = ['planned', 'ongoing', 'completed', 'cancelled'];
  const programMissing = (e) => /Wellness_Program/.test(e?.message || '');
  function programFields(b, partial) {
    const out = {};
    const has = (k) => b[k] !== undefined;
    if (!partial || has('title')) {
      const t = String(b.title || '').trim();
      if (t.length < 3 || t.length > 120) return { error: 'Program title must be 3–120 characters.' };
      out.title = t;
    }
    if (has('description')) out.description = String(b.description || '').trim().slice(0, 1000) || null;
    if (!partial || has('focus')) {
      const f = b.focus || 'general';
      if (!['general', 'gender', 'youth'].includes(f)) return { error: 'Focus must be general, gender or youth.' };
      out.focus = f;
    }
    if (has('status')) { if (!PROGRAM_STATUS.includes(b.status)) return { error: 'Unknown program status.' }; out.status = b.status; }
    for (const k of ['start_date', 'end_date']) {
      if (has(k)) { if (b[k] && !/^\d{4}-\d{2}-\d{2}$/.test(b[k])) return { error: 'Dates must look like YYYY-MM-DD.' }; out[k] = b[k] || null; }
    }
    if (out.start_date && out.end_date && out.end_date < out.start_date) return { error: 'The end date cannot be before the start date.' };
    if (has('venue')) out.venue = String(b.venue || '').trim().slice(0, 160) || null;
    for (const k of ['target_participants', 'actual_participants']) {
      if (has(k)) {
        if (b[k] === '' || b[k] === null) out[k] = null;
        else if (!Number.isInteger(Number(b[k])) || Number(b[k]) < 0 || Number(b[k]) > 1000000) return { error: 'Participant counts must be whole numbers.' };
        else out[k] = Number(b[k]);
      }
    }
    if (has('outcome_notes')) out.outcome_notes = String(b.outcome_notes || '').trim().slice(0, 2000) || null;
    return { fields: out };
  }

  app.get('/lgu/me/programs', ...lgu, async (req, res) => {
    const me = await lguProfile(req.user.user_id);
    const { data, error } = await supabase.from('Wellness_Program').select('*, creator:created_by(name)').eq('barangay_id', me.barangay_id).order('start_date', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false });
    if (error) return programMissing(error) ? res.json({ available: false, programs: [] }) : res.status(500).json({ error: error.message });
    const focus = PROGRAM_FOCUS_FOR[me.lgu_role];
    res.json({
      available: true, lgu_role: me.lgu_role, can_manage_focus: focus,
      programs: (data || []).map((p) => ({ ...p, created_by_name: p.creator?.name || null, creator: undefined, can_edit: focus.includes(p.focus) })),
    });
  });
  app.post('/lgu/me/programs', ...lgu, async (req, res) => {
    const me = await lguProfile(req.user.user_id);
    const { fields, error: invalid } = programFields(req.body || {}, false);
    if (invalid) return res.status(400).json({ error: invalid });
    if (!PROGRAM_FOCUS_FOR[me.lgu_role].includes(fields.focus)) return res.status(403).json({ error: `${LGU_ROLES[me.lgu_role]} accounts can only create ${PROGRAM_FOCUS_FOR[me.lgu_role].join(' / ')}-focused programs.` });
    const { data, error } = await supabase.from('Wellness_Program').insert([{ ...fields, barangay_id: me.barangay_id, created_by: me.user_id, updated_by: me.user_id }]).select().single();
    if (error) return res.status(programMissing(error) ? 503 : 500).json({ error: programMissing(error) ? 'Run db/panel_recommendations.sql in Supabase to enable wellness programs.' : error.message });
    writeAudit({ actor: { ...req.user, role: `lgu:${me.lgu_role}` }, action: `Created wellness program "${data.title}"`, resourceType: 'wellness_program', resourceId: data.program_id });
    res.status(201).json(data);
  });
  app.patch('/lgu/me/programs/:id', ...lgu, async (req, res) => {
    const me = await lguProfile(req.user.user_id);
    const { data: cur } = await supabase.from('Wellness_Program').select('*').eq('program_id', Number(req.params.id)).maybeSingle();
    if (!cur || cur.barangay_id !== me.barangay_id) return res.status(404).json({ error: 'Program not found in your barangay.' });
    const allowed = PROGRAM_FOCUS_FOR[me.lgu_role];
    if (!allowed.includes(cur.focus)) return res.status(403).json({ error: `${LGU_ROLES[me.lgu_role]} accounts can only update ${allowed.join(' / ')}-focused programs.` });
    const { fields, error: invalid } = programFields(req.body || {}, true);
    if (invalid) return res.status(400).json({ error: invalid });
    if (fields.focus && !allowed.includes(fields.focus)) return res.status(403).json({ error: 'You cannot move a program to a focus area outside your role.' });
    const { data, error } = await supabase.from('Wellness_Program').update({ ...fields, updated_by: me.user_id, updated_at: new Date().toISOString() }).eq('program_id', cur.program_id).select().single();
    if (error) return res.status(500).json({ error: error.message });
    writeAudit({ actor: { ...req.user, role: `lgu:${me.lgu_role}` }, action: `Updated wellness program "${data.title}" (${Object.keys(fields).join(', ')})`, resourceType: 'wellness_program', resourceId: data.program_id });
    res.json(data);
  });
  app.delete('/lgu/me/programs/:id', ...lgu, adminOnly, async (req, res) => {
    const { data, error } = await supabase.from('Wellness_Program').delete().eq('program_id', Number(req.params.id)).eq('barangay_id', req.lguMe.barangay_id).select('title');
    if (error) return res.status(500).json({ error: error.message });
    if (!data?.length) return res.status(404).json({ error: 'Program not found in your barangay.' });
    writeAudit({ actor: req.user, action: `Deleted wellness program "${data[0].title}"`, resourceType: 'wellness_program', resourceId: req.params.id });
    res.json({ deleted: true });
  });

  return { lguProfile, rolesReady, forget, LGU_ROLES };
}

module.exports = { createLguAccess, LGU_ROLES, GAD_SK_ALLOWED, PAGE_ACCESS };
