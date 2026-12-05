// Notification center (db/notification_center.sql), built on the existing
// "Notification" table. Every notification in OpenUp is created through
// sendNotifications(), which:
//   - classifies it (category: urgent | action_required | update | success | reminder,
//     topic: appointments, payments, messages, safety, ...) unless the caller set them;
//   - drops it if the user turned that topic off (mandatory topics always go through);
//   - de-duplicates by (user, dedupe_key);
//   - pushes it to the user's open tabs in real time (Socket.IO room user-<id>).
// Notifications only ever reach the user_id they were addressed to, and every
// route below only touches the signed-in user's own rows.

const CATEGORIES = ['urgent', 'action_required', 'update', 'success', 'reminder'];
// Topics a user cannot turn off: safety follow-up, security, account and privacy notices.
const MANDATORY_TOPICS = new Set(['safety', 'security', 'privacy', 'account', 'referrals', 'verification']);
const TOPIC_LABEL = {
  appointments: 'Appointment updates', payments: 'Payments and receipts', messages: 'Messages and inquiries',
  credits: 'Care Credits', reminders: 'Reminders (sessions, mood check-ins)', announcements: 'Announcements',
  subscription: 'Subscription and billing', residents: 'New resident registrations', reports: 'Report reminders',
  requests: 'Requests needing review', system: 'System health', safety: 'Safety alerts and risk cases',
  security: 'Security alerts', privacy: 'Privacy notices', account: 'Account notices', referrals: 'Barangay referrals',
  verification: 'Verification and credentials', resources: 'Article reviews', general: 'Other updates',
};
// What each role can see in Preferences (mandatory ones are shown locked).
const ROLE_TOPICS = {
  resident: ['appointments', 'payments', 'messages', 'credits', 'reminders', 'announcements', 'privacy', 'account', 'security'],
  psychologist: ['appointments', 'payments', 'messages', 'reminders', 'announcements', 'referrals', 'verification', 'resources', 'privacy', 'account', 'security'],
  lgu: ['safety', 'residents', 'credits', 'subscription', 'reports', 'announcements', 'privacy', 'account', 'security'],
  admin: ['requests', 'verification', 'subscription', 'payments', 'system', 'security', 'announcements', 'privacy'],
};

function classify(row) {
  const title = String(row.title || '');
  const text = `${title} ${row.body || ''}`;
  const link = String(row.link || '');
  // Rows stored before db/notification_center.sql (or without a topic) carry the
  // column defaults ('general' / 'update'); classify those from their content.
  const unclassified = !row.topic || (row.topic === 'general' && (!row.category || row.category === 'update') && row.priority !== 'high');
  let topic = unclassified ? null : row.topic;
  if (!topic) {
    if (/\/lgu\/risk-alerts|safety|critical|escalat|needs follow-up|high-priority case|follow-up (assigned|due)/i.test(text + link)) topic = 'safety';
    else if (/suspicious|security|password changed|sign-in/i.test(text)) topic = 'security';
    else if (/privacy/i.test(text) || link.startsWith('/privacy') || link.includes('tab=requests')) topic = link.startsWith('/admin') ? 'requests' : 'privacy';
    else if (/referral/i.test(title)) topic = 'referrals';
    else if (/credential|verif|documents|license|additional information required/i.test(title) || (link.includes('/admin/verification') || link.includes('tab=verification')) || link === '/psychologist/profile') topic = link.startsWith('/admin') ? 'requests' : 'verification';
    else if (/subscription|renewal|plan/i.test(title) || link.includes('subscription')) topic = 'subscription';
    else if (/payment|paid|receipt|refund/i.test(text)) topic = 'payments';
    else if (/care credit/i.test(text)) topic = 'credits';
    else if (/inquiry|message|replied/i.test(title) || link.includes('/messages') || link.includes('/inquiries')) topic = 'messages';
    else if (/appointment|session|reschedul|booking/i.test(text) || link.includes('appointment') || link.includes('/session') || link.includes('/schedule') || link.includes('/requests')) topic = 'appointments';
    else if (row.type === 'system' && !link) topic = 'announcements';
    else topic = 'general';
  }
  let category = unclassified && !row._explicitCategory ? null : row.category;
  if (!CATEGORIES.includes(category)) {
    if (/critical|suspicious|security alert|escalated a safety/i.test(title)) category = 'urgent';
    else if (/reminder|upcoming|due soon|expires in|nearing expiration|due today|tomorrow/i.test(title)) category = 'reminder';
    else if (/new (appointment )?request|requested|new inquiry|new message|new barangay referral|awaiting|review|needs follow-up|new credential|resubmitted|payment needed|additional information required|new privacy request|renewal request|new alert|high-priority|unresolved|updated credentials/i.test(title)) category = 'action_required';
    else if (/confirmed|accepted|approved|activated|completed|received|submitted|scheduled|successful|verified/i.test(title)) category = 'success';
    else category = 'update';
  }
  const { _explicitCategory, ...rest } = row;
  return { ...rest, topic, category, priority: (!unclassified && row.priority) || (category === 'urgent' ? 'high' : 'normal') };
}

function createNotificationCenter({ supabase, app, requireAuth, requireRole, io, startScheduler = true }) {
  // Until db/notification_center.sql is run, notifications are stored without the
  // new columns. Re-checked at most every 30 seconds, so running the SQL takes
  // effect without restarting the server.
  let columnsMissing = true;
  let lastProbe = 0;
  async function ensureColumns() {
    if (!columnsMissing || Date.now() - lastProbe < 30000) return;
    lastProbe = Date.now();
    const { error } = await supabase.from('Notification').select('dedupe_key').limit(1);
    if (error) return;
    columnsMissing = false;
    backfillClassification().catch(() => {});
  }
  // Give notifications stored before the update their proper topic and category.
  async function backfillClassification() {
    const { data } = await supabase.from('Notification').select('notification_id, type, title, body, link, topic, category, priority').eq('topic', 'general').limit(2000);
    for (const n of data || []) {
      const c = classify(n);
      if (c.topic !== n.topic || c.category !== n.category || c.priority !== n.priority) {
        await supabase.from('Notification').update({ topic: c.topic, category: c.category, priority: c.priority }).eq('notification_id', n.notification_id);
      }
    }
  }
  ensureColumns();
  app.use('/notifications', (req, res, next) => { ensureColumns().finally(next); });

  // Tells all of a user's open tabs the new unread count (bell, sidebar, page stay in sync).
  const emitCount = async (userId) => {
    if (!io) return;
    io.to(`user-${userId}`).emit('notifications:changed', { unread: await unreadCount(userId) });
  };

  // The one way to create notifications.
  async function sendNotifications(input) {
    await ensureColumns();
    // A category the caller chose explicitly is kept as-is.
    const rows = (Array.isArray(input) ? input : [input]).filter((r) => r && r.user_id)
      .map((r) => classify({ type: 'system', read: false, ...r, _explicitCategory: Boolean(r.category) }));
    if (!rows.length) return { data: [], error: null };
    let deliver = rows;
    if (!columnsMissing) {
      const ids = [...new Set(rows.map((r) => r.user_id))];
      const { data: prefs } = await supabase.from('Notification_Preference').select('user_id, disabled_topics').in('user_id', ids);
      const off = new Map((prefs || []).map((p) => [p.user_id, new Set(p.disabled_topics || [])]));
      deliver = rows.filter((r) => MANDATORY_TOPICS.has(r.topic) || !off.get(r.user_id)?.has(r.topic));
    }
    if (!deliver.length) return { data: [], error: null };

    let result;
    if (columnsMissing) {
      result = await supabase.from('Notification').insert(deliver.map(({ category, topic, priority, dedupe_key, ...legacy }) => legacy)).select('*');
    } else {
      const withKey = deliver.filter((r) => r.dedupe_key);
      const plain = deliver.filter((r) => !r.dedupe_key);
      const out = [];
      let error = null;
      if (plain.length) {
        const r = await supabase.from('Notification').insert(plain).select('*');
        if (r.error) error = r.error; else out.push(...r.data);
      }
      for (const row of withKey) { // a repeated event is silently skipped
        const r = await supabase.from('Notification').insert([row]).select('*');
        if (r.error && !/duplicate|unique/i.test(r.error.message)) error = r.error;
        else if (!r.error) out.push(...r.data);
      }
      result = { data: out, error };
      if (error && /category|topic|priority|dedupe_key|archived_at|read_at|Notification_Preference/.test(error.message)) {
        columnsMissing = true;
        console.warn('[notifications] run db/notification_center.sql -- sending without categories for now');
        return sendNotifications(input);
      }
    }
    if (result.error) console.error('[notifications] could not send:', result.error.message);
    if (io) {
      for (const n of result.data || []) io.to(`user-${n.user_id}`).emit('notification:new', n);
      for (const uid of new Set((result.data || []).map((n) => n.user_id))) emitCount(uid).catch(() => {});
    }
    return { data: result.data, error: result.error };
  }

  const notifyRole = async (role, row) => {
    const { data: users } = await supabase.from('User').select('user_id').eq('role', role);
    return sendNotifications((users || []).map((u) => ({ ...row, user_id: u.user_id })));
  };

  // ---------------------------------------------------------------------------
  // Routes (always the signed-in user's own notifications)
  // ---------------------------------------------------------------------------
  const own = async (req, res) => {
    const { data } = await supabase.from('Notification').select('*').eq('notification_id', req.params.id).maybeSingle();
    if (!data || Number(data.user_id) !== Number(req.user.user_id)) { res.status(404).json({ error: 'Notification not found' }); return null; }
    return data;
  };
  const unreadCount = async (userId) => {
    let q = supabase.from('Notification').select('notification_id', { count: 'exact', head: true }).eq('user_id', userId).eq('read', false);
    if (!columnsMissing) q = q.is('archived_at', null);
    const { count, error } = await q;
    if (error && /archived_at/.test(error.message)) { columnsMissing = true; return unreadCount(userId); }
    return count || 0;
  };

  // GET /notifications -- latest 50 (not archived). Kept for older callers.
  app.get('/notifications', requireAuth, async (req, res) => {
    let q = supabase.from('Notification').select('*').eq('user_id', req.user.user_id).order('created_at', { ascending: false }).limit(50);
    if (!columnsMissing) q = q.is('archived_at', null);
    const { data, error } = await q;
    if (error) return res.status(500).json({ error: 'Could not load notifications.' });
    res.json(data.map(classify));
  });

  app.get('/notifications/unread-count', requireAuth, async (req, res) => {
    res.json({ unread: await unreadCount(req.user.user_id) });
  });

  // GET /notifications/center?status=all|unread|read|archived&category&topic&priority&q&from&to&before&limit
  app.get('/notifications/center', requireAuth, async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 30, 100);
    const status = req.query.status || 'all';
    let q = supabase.from('Notification').select('*').eq('user_id', req.user.user_id).order('created_at', { ascending: false }).limit(limit + 1);
    if (!columnsMissing) q = status === 'archived' ? q.not('archived_at', 'is', null) : q.is('archived_at', null);
    if (status === 'unread') q = q.eq('read', false);
    if (status === 'read') q = q.eq('read', true);
    if (!columnsMissing && CATEGORIES.includes(req.query.category)) q = q.eq('category', req.query.category);
    if (!columnsMissing && req.query.topic) q = q.eq('topic', String(req.query.topic));
    if (!columnsMissing && ['high', 'normal'].includes(req.query.priority)) q = q.eq('priority', req.query.priority);
    if (req.query.from) q = q.gte('created_at', new Date(`${req.query.from}T00:00:00+08:00`).toISOString());
    if (req.query.to) q = q.lte('created_at', new Date(`${req.query.to}T23:59:59+08:00`).toISOString());
    if (req.query.before) q = q.lt('created_at', String(req.query.before));
    if (req.query.q) {
      const term = String(req.query.q).replace(/[%,()]/g, ' ').trim().slice(0, 60);
      if (term) q = q.or(`title.ilike.%${term}%,body.ilike.%${term}%`);
    }
    const { data, error } = await q;
    if (error) return res.status(500).json({ error: 'Could not load notifications.' });
    res.json({
      items: data.slice(0, limit).map(classify),
      has_more: data.length > limit,
      unread: await unreadCount(req.user.user_id),
      setup_needed: columnsMissing,
    });
  });

  const mutate = (path, method, handler) => app[method](path, requireAuth, async (req, res) => {
    try { await handler(req, res); emitCount(req.user.user_id).catch(() => {}); } catch (err) {
      console.error('[notifications]', err.message);
      if (!res.headersSent) res.status(500).json({ error: 'Could not update notifications.' });
    }
  });

  mutate('/notifications/:id/read', 'post', async (req, res) => {
    if (!(await own(req, res))) return;
    await supabase.from('Notification').update(columnsMissing ? { read: true } : { read: true, read_at: new Date().toISOString() }).eq('notification_id', req.params.id);
    res.json({ read: true });
  });
  mutate('/notifications/:id/unread', 'post', async (req, res) => {
    if (!(await own(req, res))) return;
    await supabase.from('Notification').update(columnsMissing ? { read: false } : { read: false, read_at: null }).eq('notification_id', req.params.id);
    res.json({ read: false });
  });
  mutate('/notifications/read-all', 'post', async (req, res) => {
    let q = supabase.from('Notification').update(columnsMissing ? { read: true } : { read: true, read_at: new Date().toISOString() }).eq('user_id', req.user.user_id).eq('read', false);
    if (!columnsMissing) q = q.is('archived_at', null);
    await q;
    res.json({ done: true });
  });
  mutate('/notifications/:id/archive', 'post', async (req, res) => {
    if (columnsMissing) return res.status(503).json({ error: 'Archiving needs db/notification_center.sql.' });
    if (!(await own(req, res))) return;
    await supabase.from('Notification').update({ archived_at: new Date().toISOString(), read: true }).eq('notification_id', req.params.id);
    res.json({ archived: true });
  });
  mutate('/notifications/:id/unarchive', 'post', async (req, res) => {
    if (!(await own(req, res))) return;
    await supabase.from('Notification').update({ archived_at: null }).eq('notification_id', req.params.id);
    res.json({ archived: false });
  });
  mutate('/notifications/:id', 'delete', async (req, res) => {
    const n = await own(req, res);
    if (!n) return;
    // Urgent safety/security notices are kept (archive them instead).
    if (!columnsMissing && n.category === 'urgent' && !n.archived_at) return res.status(409).json({ error: 'Urgent safety and security notices can be archived, not deleted.' });
    await supabase.from('Notification').delete().eq('notification_id', req.params.id);
    res.json({ deleted: true });
  });
  // DELETE /notifications/archived -- empty the archive.
  mutate('/notifications/archived/all', 'delete', async (req, res) => {
    if (columnsMissing) return res.status(503).json({ error: 'Archiving needs db/notification_center.sql.' });
    const { data } = await supabase.from('Notification').delete().eq('user_id', req.user.user_id).not('archived_at', 'is', null).select('notification_id');
    res.json({ deleted: (data || []).length });
  });

  // Preferences
  app.get('/notifications/preferences', requireAuth, async (req, res) => {
    const topics = ROLE_TOPICS[req.user.role] || [];
    const { data, error } = await supabase.from('Notification_Preference').select('disabled_topics').eq('user_id', req.user.user_id).maybeSingle();
    if (error) return res.json({ setup_needed: true, topics: [] });
    const off = new Set(data?.disabled_topics || []);
    res.json({ topics: topics.map((t) => ({ topic: t, label: TOPIC_LABEL[t], mandatory: MANDATORY_TOPICS.has(t), enabled: MANDATORY_TOPICS.has(t) || !off.has(t) })) });
  });
  app.put('/notifications/preferences', requireAuth, async (req, res) => {
    const allowed = new Set((ROLE_TOPICS[req.user.role] || []).filter((t) => !MANDATORY_TOPICS.has(t)));
    const disabled = [...new Set((Array.isArray(req.body?.disabled_topics) ? req.body.disabled_topics : []).filter((t) => allowed.has(t)))];
    const { error } = await supabase.from('Notification_Preference').upsert([{ user_id: req.user.user_id, disabled_topics: disabled, updated_at: new Date().toISOString() }], { onConflict: 'user_id' });
    if (error) return res.status(500).json({ error: 'Could not save your preferences.' });
    res.json({ disabled_topics: disabled });
  });

  // ---------------------------------------------------------------------------
  // Events detected here: suspicious sign-ins and server errors (Super Admin)
  // ---------------------------------------------------------------------------
  const failed = new Map(); // email -> timestamps
  function recordFailedLogin(email) {
    const key = String(email || '').toLowerCase().trim();
    if (!key) return;
    const now = Date.now();
    const list = (failed.get(key) || []).filter((t) => now - t < 15 * 60000);
    list.push(now);
    failed.set(key, list);
    if (list.length === 5) {
      const hour = new Date().toISOString().slice(0, 13);
      notifyRole('admin', {
        title: 'Suspicious sign-in activity', category: 'urgent', topic: 'security',
        body: `5 failed sign-in attempts in 15 minutes for the account ${key}. Review the audit log.`,
        link: '/admin/privacy?tab=audit', dedupe_key: `failed-login:${key}:${hour}`,
      });
    }
  }
  const errorSent = new Map();
  function recordServerError(path) {
    const key = String(path).replace(/\/\d+(?=\/|$)/g, '/:id');
    const last = errorSent.get(key) || 0;
    if (Date.now() - last < 30 * 60000) return;
    errorSent.set(key, Date.now());
    notifyRole('admin', {
      title: 'Service error detected', category: 'urgent', topic: 'system',
      body: `Requests to ${key} are failing on the server. Check the server logs.`, link: null,
    });
  }

  // ---------------------------------------------------------------------------
  // Scheduled reminders (every 15 minutes). De-duplicated, so restarts are safe.
  // ---------------------------------------------------------------------------
  const TZ = 'Asia/Manila';
  const manila = () => new Date(new Date().toLocaleString('en-US', { timeZone: TZ }));
  const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: TZ });
  const when = (iso) => new Date(iso).toLocaleString('en-PH', { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short' });

  async function runReminders() {
    // Reminders rely on dedupe_key to fire once; without db/notification_center.sql
    // they would repeat every run, so they wait until the table is ready.
    const { error: probe } = await supabase.from('Notification').select('dedupe_key').limit(1);
    if (probe) { columnsMissing = true; return; }
    columnsMissing = false;
    try {
      // Upcoming sessions in the next 24 hours (confirmed and paid), for both sides.
      const now = new Date();
      const in24 = new Date(now.getTime() + 24 * 3600000);
      const { data: soon } = await supabase.from('Booking')
        .select('booking_id, schedule, resident_id, status, completed_at, Psychologist(user_id), Payment(status)')
        .eq('status', 'confirmed').is('completed_at', null)
        .gte('schedule', now.toISOString()).lte('schedule', in24.toISOString());
      const rows = [];
      for (const b of soon || []) {
        if (!(b.Payment || []).some((p) => p.status === 'paid')) continue;
        rows.push({ user_id: b.resident_id, title: 'Upcoming session reminder', body: `You have a counseling session on ${when(b.schedule)}.`, link: `/appointments?booking=${b.booking_id}`, category: 'reminder', topic: 'reminders', dedupe_key: `session-24h:${b.booking_id}` });
        if (b.Psychologist?.user_id) rows.push({ user_id: b.Psychologist.user_id, title: 'Upcoming session reminder', body: `You have a session on ${when(b.schedule)}.`, link: `/psychologist/schedule?booking=${b.booking_id}`, category: 'reminder', topic: 'reminders', dedupe_key: `session-24h:${b.booking_id}` });
      }
      if (rows.length) await sendNotifications(rows);

      const local = manila();
      const today = ymd(new Date());
      // Daily mood check-in reminder at 6 PM for residents who haven't checked in today.
      if (local.getHours() >= 18) {
        const { data: residents } = await supabase.from('User').select('user_id').eq('role', 'resident').eq('status', 'active');
        const ids = (residents || []).map((r) => r.user_id);
        if (ids.length) {
          const { data: done } = await supabase.from('Mood_Entry').select('user_id').in('user_id', ids).eq('entry_date', today);
          const doneSet = new Set((done || []).map((d) => d.user_id));
          await sendNotifications(ids.filter((id) => !doneSet.has(id)).map((id) => ({
            user_id: id, title: 'Mood check-in reminder', body: 'How are you feeling today? A quick check-in helps you see your patterns over time.',
            link: '/dashboard', category: 'reminder', topic: 'reminders', dedupe_key: `mood:${today}`,
          })));
        }
      }
      // Monthly accomplishment report reminder for barangays (from the 1st, once a month).
      const month = today.slice(0, 7);
      await notifyRole('lgu', {
        title: 'Monthly report reminder', body: 'Your barangay accomplishment report for last month is ready to review and export.',
        link: '/lgu/report', category: 'reminder', topic: 'reports', dedupe_key: `monthly-report:${month}`,
      });
      // Psychologists with no weekly availability set (weekly reminder).
      const { data: psychs } = await supabase.from('Psychologist').select('psychologist_id, user_id').eq('is_verified', true);
      const { data: slots } = await supabase.from('Psychologist_Availability').select('psychologist_id');
      const has = new Set((slots || []).map((s) => s.psychologist_id));
      const week = `${local.getFullYear()}-w${Math.ceil(((local - new Date(local.getFullYear(), 0, 1)) / 86400000 + 1) / 7)}`;
      await sendNotifications((psychs || []).filter((p) => !has.has(p.psychologist_id)).map((p) => ({
        user_id: p.user_id, title: 'Set your availability', body: 'Residents can only request times you have set as available. Add your weekly hours in your schedule.',
        link: '/psychologist/schedule', category: 'reminder', topic: 'reminders', dedupe_key: `availability:${week}`,
      })));
    } catch (err) {
      console.error('[notifications] reminders skipped:', err.message);
    }
  }
  if (startScheduler) {
    setTimeout(runReminders, 15000);
    setInterval(runReminders, 15 * 60 * 1000);
  }

  return { sendNotifications, notifyRole, recordFailedLogin, recordServerError, runReminders, classify };
}

module.exports = { createNotificationCenter, classify, MANDATORY_TOPICS };
