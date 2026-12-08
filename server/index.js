require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { createClient } = require('@supabase/supabase-js');
const { createServer } = require('http');
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const upload = multer({ storage: multer.memoryStorage() });

// A transient network failure reaching Supabase surfaces as a raw Node/undici
// error ("TypeError: fetch failed", ECONNRESET, etc.) -- genuinely confusing
// shown straight to a user on a login screen. Logs the real error for
// debugging, returns something a person can actually act on.
function friendlyDbError(error) {
  console.error('DB error:', error);
  const msg = (error?.message || '').toLowerCase();
  if (msg.includes('fetch failed') || msg.includes('econnreset') || msg.includes('etimedout') || msg.includes('enotfound')) {
    return 'Could not reach the server right now. Please try again in a moment.';
  }
  return error?.message || 'Something went wrong.';
}

// Prefer a plain env var holding the PEM contents directly (reliable on any host —
// no dependency on a platform's "secret file" mount actually being present at boot).
// Falls back to reading a local file for local dev, where JAAS_PRIVATE_KEY_PATH
// points at server/jaas-private-key.pk.
const privateKey = process.env.JAAS_PRIVATE_KEY
  ? process.env.JAAS_PRIVATE_KEY.replace(/\\n/g, '\n')
  : fs.readFileSync(path.resolve(__dirname, process.env.JAAS_PRIVATE_KEY_PATH), 'utf8');

const app = express();
const PORT = process.env.PORT || 5000;

const server = createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  // Heartbeat: every connected tab is pinged every 20 s; one that doesn't answer
  // within 15 s (closed laptop, lost network) is dropped, which sets it offline.
  pingInterval: 20000,
  pingTimeout: 15000,
});

// Online presence: a user is "online" while at least one of their browser tabs
// holds a signed-in socket (every page joins its user channel). Psychologists
// see this as the green dot on My Clients, for their own clients only.
// Going offline waits a few seconds so moving between pages (which reconnects
// the page's socket) doesn't flicker the dot.
const presence = new Map(); // user_id -> Set(socket.id)
const offlineTimers = new Map();
const PRESENCE_GRACE_MS = 8000;
const isOnline = (userId) => presence.has(Number(userId));
// Psychologists' presence is public to signed-in residents browsing Book
// Counseling (only online/offline, never what they're doing).
const psychIdByUser = new Map();
async function psychologistIdOfUser(userId) {
  if (psychIdByUser.has(userId)) return psychIdByUser.get(userId);
  const { data } = await supabase.from('Psychologist').select('psychologist_id').eq('user_id', userId).maybeSingle();
  const id = data?.psychologist_id || null;
  psychIdByUser.set(userId, id);
  return id;
}
async function announcePresence(user, online) {
  if (user.role === 'psychologist') {
    try {
      const pid = await psychologistIdOfUser(user.user_id);
      if (pid) io.emit('psychologist-presence', { psychologist_id: pid, online });
    } catch { /* best-effort */ }
    return;
  }
  if (user.role !== 'resident') return;
  try {
    // Only psychologists this resident is a client of (confirmed booking) hear about it.
    const { data } = await supabase.from('Booking').select('Psychologist(user_id)')
      .eq('resident_id', user.user_id).eq('status', 'confirmed');
    const psychUsers = new Set((data || []).map((b) => b.Psychologist?.user_id).filter(Boolean));
    for (const pu of psychUsers) io.to(`user-${pu}`).emit('client-presence', { user_id: user.user_id, online });
  } catch { /* presence is best-effort */ }
}
function markOnline(socket, user) {
  if (socket.data.presenceUser) return; // this socket is already counted
  socket.data.presenceUser = { user_id: Number(user.user_id), role: user.role };
  const id = Number(user.user_id);
  const returning = offlineTimers.has(id); // back within the grace period: never went offline
  clearTimeout(offlineTimers.get(id)); offlineTimers.delete(id);
  const set = presence.get(id) || new Set();
  const wasOnline = set.size > 0 || returning;
  set.add(socket.id); presence.set(id, set);
  if (!wasOnline) announcePresence(socket.data.presenceUser, true);
}
function markOffline(socket) {
  const user = socket.data.presenceUser;
  if (!user) return;
  const set = presence.get(user.user_id);
  if (!set) return;
  set.delete(socket.id);
  if (set.size > 0) return;
  clearTimeout(offlineTimers.get(user.user_id));
  offlineTimers.set(user.user_id, setTimeout(() => {
    offlineTimers.delete(user.user_id);
    if ((presence.get(user.user_id)?.size || 0) > 0) return; // came back in time
    presence.delete(user.user_id);
    announcePresence(user, false);
  }, PRESENCE_GRACE_MS));
}

// A signed-in session that expires counts as signed out: drop its sockets.
setInterval(() => {
  const now = Date.now();
  for (const s of io.of('/').sockets.values()) {
    if (s.data.tokenExp && s.data.tokenExp < now) s.disconnect(true);
  }
}, 30000).unref();

io.on('connection', (socket) => {
  console.log('A user connected');

  // Booking chat real-time delivery. The client must prove (via its JWT) that it's
  // actually one of this booking's two participants before it's allowed to join the
  // room -- otherwise anyone could guess a bookingId and eavesdrop on someone else's chat.
  socket.on('join-booking-chat', async ({ bookingId, token }) => {
    try {
      const user = jwt.verify(token, process.env.JWT_SECRET);
      const role = await getBookingParticipantRole(bookingId, user);
      if (!role) return socket.emit('chat-error', { error: 'Not authorized for this conversation' });
      socket.join(`booking-${bookingId}`);
      // Booking chat is now a window onto the pair's Resident Inquiries thread
      // (see /bookings/:id/messages), so it listens on that same room.
      const { data: pair } = await supabase
        .from('Booking').select('resident_id, psychologist_id').eq('booking_id', bookingId).single();
      if (pair) {
        socket.join(`inquiry-${pair.resident_id}-${pair.psychologist_id}`);
        (socket.data.threads ||= new Map()).set(`inquiry-${pair.resident_id}-${pair.psychologist_id}`, role);
      }
    } catch {
      socket.emit('chat-error', { error: 'Invalid session' });
    }
  });

  // Pre-booking inquiry chat real-time delivery (same proof-of-participant
  // pattern as join-booking-chat above, just keyed by the resident/psychologist
  // pair directly since there's no booking yet).
  socket.on('join-inquiry-chat', async ({ residentId, psychologistId, token }) => {
    try {
      const user = jwt.verify(token, process.env.JWT_SECRET);
      // A psychologist joining never supplies their own psychologist_id from the
      // client -- it's resolved from their verified JWT instead, so this can't
      // be spoofed into joining someone else's thread.
      let resolvedPsychologistId = psychologistId;
      if (user.role === 'psychologist') {
        resolvedPsychologistId = await getOwnPsychologistId(user.user_id);
      }
      const role = await getInquiryParticipantRole(residentId, resolvedPsychologistId, user);
      if (!role || !resolvedPsychologistId) return socket.emit('chat-error', { error: 'Not authorized for this conversation' });
      socket.join(`inquiry-${residentId}-${resolvedPsychologistId}`);
      (socket.data.threads ||= new Map()).set(`inquiry-${residentId}-${resolvedPsychologistId}`, role);
    } catch {
      socket.emit('chat-error', { error: 'Invalid session' });
    }
  });

  // Typing indicator: relayed live to the OTHER person in the conversation(s)
  // this socket has proven it belongs to (joined above). Nothing is stored.
  socket.on('inquiry-typing', ({ typing } = {}) => {
    for (const [room, role] of socket.data.threads || []) {
      socket.to(room).emit('inquiry-typing', { room, role, typing: Boolean(typing) });
    }
  });
  socket.on('disconnect', () => {
    for (const [room, role] of socket.data.threads || []) socket.to(room).emit('inquiry-typing', { room, role, typing: false });
  });

  // Lets a logged-in client receive events addressed to them specifically (e.g.
  // "your psychologist just started the call") no matter which page they're on,
  // the same way Layout mounts ReminderBanner on every resident page. Proven by
  // the same verify-the-JWT pattern as the chat rooms above -- a client can only
  // ever join its own room, never anyone else's.
  socket.on('join-user-channel', ({ token }) => {
    try {
      const user = jwt.verify(token, process.env.JWT_SECRET);
      socket.join(`user-${user.user_id}`);
      socket.data.tokenExp = user.exp ? user.exp * 1000 : null;
      markOnline(socket, user);
    } catch {
      socket.emit('chat-error', { error: 'Invalid session' });
    }
  });

  // Logging out: go offline at once (no grace period).
  socket.on('leave-user-channel', () => {
    const user = socket.data.presenceUser;
    if (!user) return;
    socket.leave("user-" + user.user_id);
    const set = presence.get(user.user_id);
    set?.delete(socket.id);
    socket.data.presenceUser = null;
    if (!set || set.size === 0) {
      clearTimeout(offlineTimers.get(user.user_id)); offlineTimers.delete(user.user_id);
      presence.delete(user.user_id);
      announcePresence(user, false);
    }
  });

  socket.on('disconnect', () => {
    markOffline(socket);
    console.log('A user disconnected');
  });
});

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);
const { TOOLS: COMPANION_TOOLS, createCompanionTools, assistantInstructions, sanitizeLinks, languageInstruction, detectLanguage } = require('./companionAssistant');
const companionTools = createCompanionTools(supabase);

app.use(cors());
app.use(express.json());

// Log every 5xx response (method, path, error message) so failures that a
// route reports with res.status(500).json({ error }) show up in the server log.
app.use((req, res, next) => {
  const json = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 500) {
      console.error(`[${res.statusCode}] ${req.method} ${req.originalUrl} -> ${body && body.error ? body.error : JSON.stringify(body)}`);
      try { notificationCenter.recordServerError(req.path); } catch { /* not ready yet */ }
    }
    return json(body);
  };
  next();
});

// Live booking-status sync for Resident Inquiries. Every route that changes a
// Booking or Payment (request, approve, decline, pay, verify, reschedule,
// cancel) is matched here, and once it has SUCCEEDED, both participants get a
// 'booking-updated' socket event on their own user channel. The inquiry badge
// itself is still derived from the real rows on the next read -- this only
// tells open pages to re-read, so it can never disagree with the database.
const BOOKING_MUTATION_ROUTES = [
  { method: 'POST', re: /^\/bookings\/?$/, kind: 'create' },
  { method: 'POST', re: /^\/bookings\/(\d+)\/(accept|decline|cancel|psychologist-cancel|propose-reschedule|reschedule-response|pay-with-credit)$/, kind: 'booking' },
  { method: 'PATCH', re: /^\/bookings\/(\d+)\/(reschedule|psychologist-reschedule)$/, kind: 'booking' },
  { method: 'POST', re: /^\/admin\/bookings\/(\d+)\/(cancel|reassign)$/, kind: 'booking' },
  { method: 'POST', re: /^\/bookings\/(\d+)\/complete$/, kind: 'booking' },
  { method: 'GET', re: /^\/payments\/(\d+)\/sync$/, kind: 'payment' },
  { method: 'POST', re: /^\/payments\/(\d+)\/demo-pay$/, kind: 'payment' },
];

async function emitBookingUpdated({ bookingId, paymentId, residentId, psychologistId }) {
  try {
    if (paymentId) {
      const { data } = await supabase.from('Payment').select('booking_id').eq('payment_id', paymentId).single();
      bookingId = data?.booking_id;
    }
    if (bookingId) {
      const { data } = await supabase.from('Booking').select('resident_id, psychologist_id').eq('booking_id', bookingId).single();
      residentId = data?.resident_id;
      psychologistId = data?.psychologist_id;
    }
    if (!residentId || !psychologistId) return;
    const { data: psych } = await supabase.from('Psychologist').select('user_id').eq('psychologist_id', psychologistId).single();
    const payload = { booking_id: bookingId ? Number(bookingId) : null, resident_id: Number(residentId) };
    io.to(`user-${residentId}`).emit('booking-updated', payload);
    if (psych?.user_id) io.to(`user-${psych.user_id}`).emit('booking-updated', payload);
  } catch {
    // best-effort notification of an already-committed change
  }
}

// A session marked completed (Booking.completed_at, see
// db/booking_completed_at.sql) is final: it can't be moved or cancelled after
// the fact by the resident, the psychologist, or an admin.
const COMPLETED_LOCKED_ROUTES = [
  { method: 'POST', re: /^\/bookings\/(\d+)\/(cancel|psychologist-cancel|propose-reschedule)$/ },
  { method: 'PATCH', re: /^\/bookings\/(\d+)\/(reschedule|psychologist-reschedule)$/ },
  { method: 'POST', re: /^\/admin\/bookings\/(\d+)\/(cancel|reassign)$/ },
];

app.use(async (req, res, next) => {
  const route = COMPLETED_LOCKED_ROUTES.find((r) => r.method === req.method && r.re.test(req.path));
  if (!route) return next();
  const { data, error } = await supabase
    .from('Booking').select('completed_at').eq('booking_id', req.path.match(route.re)[1]).maybeSingle();
  // If the column doesn't exist yet (migration not run), nothing can be completed.
  if (!error && data?.completed_at) {
    return res.status(409).json({ error: 'This session has already been completed and can no longer be changed' });
  }
  next();
});

app.use((req, res, next) => {
  const route = BOOKING_MUTATION_ROUTES.find((r) => r.method === req.method && r.re.test(req.path));
  if (!route) return next();
  const id = req.path.match(route.re)[1];
  res.on('finish', () => {
    if (res.statusCode < 200 || res.statusCode >= 300) return;
    if (route.kind === 'create') {
      emitBookingUpdated({ residentId: req.body?.resident_id, psychologistId: req.body?.psychologist_id });
    } else if (route.kind === 'payment') {
      emitBookingUpdated({ paymentId: id });
    } else {
      emitBookingUpdated({ bookingId: id });
    }
  });
  next();
});

// Verifies the JWT /auth/login already issues and attaches its payload (user_id, role,
// name) as req.user. /auth/login has signed these tokens since day one, but nothing
// ever actually checked them on subsequent requests — every route just trusted whatever
// ids were in the request body. This is the first route to actually enforce it.
function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) return res.status(401).json({ error: 'Missing or invalid Authorization header' });

  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
  if (!CONSENT_ROLES.has(req.user.role) || isConsentExemptPath(req.path)) return next();
  hasCurrentConsent(req.user.user_id, req.user.role)
    .then((ok) => {
      if (ok) return next();
      res.locals.consentBlocked = true;
      return res.status(403).json(CONSENT_REQUIRED_BODY);
    })
    .catch((err) => res.status(500).json({ error: err.message }));
}

// ---------------------------------------------------------------------------
// Privacy & Consent
// ---------------------------------------------------------------------------
// The Privacy Policy is versioned in the Privacy_Policy_Version table
// (db/privacy_enhancements.sql). The current policy is the latest PUBLISHED
// version. A consent still counts if the user accepted the current version or
// any version published after the latest one marked "requires_reconsent", so a
// minor wording fix does not make everyone agree again, but a significant
// change does. Before that table exists, the original built-in version 1.0
// (client/src/utils/privacyPolicy.js) is the policy.
const LEGACY_POLICY_VERSION = '1.0';
// The three roles that must consent before using OpenUp. The system Admin
// administers the policy itself, so it isn't gated.
const CONSENT_ROLES = new Set(['resident', 'psychologist', 'lgu']);
const CONSENT_REQUIRED_BODY = {
  error: 'Please review and accept the Privacy Policy and Consent to continue.',
  code: 'CONSENT_REQUIRED',
};
// Optional permissions a user can grant or withdraw separately, without losing
// access to OpenUp. Both are OFF until the user turns them on.
const OPTIONAL_CONSENT_KEYS = ['share_wellness', 'ai_companion'];
// Routes a user without consent can still call: reading/recording their
// consent, reading the policy, confirming who they are, and their data
// rights (a user who withdrew consent can still ask for a copy or deletion).
function isConsentExemptPath(p) {
  return p.startsWith('/consent') || p === '/auth/me' || p.startsWith('/privacy/');
}

// Each role group agrees to its own policy (db/privacy_policy_audience.sql):
// 'lgu' for Barangay Administrators, 'general' for residents and psychologists.
// Until an LGU version is published, Barangay Administrators use the general one.
const audienceFor = (role) => (role === 'lgu' ? 'lgu' : 'general');
const policyStateCache = new Map(); // audience -> { state, at }
const POLICY_CACHE_MS = 60 * 1000;
function clearPolicyCache() {
  policyStateCache.clear();
  consentCache.clear();
}

const LEGACY_POLICY_STATE = {
  managed: false,
  current: { version: LEGACY_POLICY_VERSION, title: 'OpenUp Privacy Policy', effective_date: '2026-12-01', summary_of_changes: null },
  valid: new Set([LEGACY_POLICY_VERSION]),
};

async function getPolicyState(audience = 'general') {
  const hit = policyStateCache.get(audience);
  if (hit && Date.now() - hit.at < POLICY_CACHE_MS) return hit.state;
  const { data, error } = await supabase
    .from('Privacy_Policy_Version')
    .select('*')
    .eq('status', 'published')
    .order('published_at', { ascending: false });
  if (error && !/Privacy_Policy_Version/.test(error.message)) throw error;
  let state = { ...LEGACY_POLICY_STATE, audience: 'general' };
  if (!error && data?.length) {
    const rows = (aud) => data.filter((v) => (v.audience || 'general') === aud).map(({ content, ...v }) => v);
    let list = rows(audience);
    let used = audience;
    if (!list.length && audience !== 'general') { list = rows('general'); used = 'general'; }
    if (list.length) {
      const cut = list.findIndex((v) => v.requires_reconsent);
      const stillValid = cut === -1 ? list : list.slice(0, cut + 1);
      const valid = new Set(stillValid.map((v) => v.version));
      if (cut === -1 && used === 'general') valid.add(LEGACY_POLICY_VERSION);
      state = { managed: true, current: list[0], valid, audience: used };
    }
  }
  policyStateCache.set(audience, { state, at: Date.now() });
  return state;
}

function consentIsCurrent(row, state) {
  return Boolean(row && row.status === 'accepted' && state.valid.has(row.policy_version));
}

// The user's optional permissions; null when the column doesn't exist yet
// (db/privacy_enhancements.sql not run), so callers can avoid locking features.
function optionalConsentsOf(row) {
  if (!row || !('optional_consents' in row)) return null;
  const o = row.optional_consents || {};
  return Object.fromEntries(OPTIONAL_CONSENT_KEYS.map((k) => [k, o[k] === true]));
}

// The full text of a published version (only fetched when it must be shown).
async function getPolicyContent(version) {
  const { data } = await supabase.from('Privacy_Policy_Version')
    .select('content').eq('version', version).maybeSingle();
  return data?.content || null;
}

// First start after db/privacy_enhancements.sql: publish the rewritten policy
// (server/privacy_policy_v2.md) as version 2.0. It replaces version 1.0
// significantly, so everyone is asked to review it once.
async function seedPrivacyPolicy() {
  try {
    const { count, error } = await supabase.from('Privacy_Policy_Version').select('version_id', { count: 'exact', head: true });
    if (error || count == null || count > 0) return;
    const content = fs.readFileSync(path.join(__dirname, 'privacy_policy_v2.md'), 'utf8');
    const now = new Date().toISOString();
    const { error: insertError } = await supabase.from('Privacy_Policy_Version').insert([{
      version: '2.0',
      title: 'OpenUp Privacy Policy',
      summary_of_changes: 'Rewritten in plain language. Explains in detail how mood check-ins, journals, assessments, counseling and the AI Crisis Companion are handled; adds optional permissions, Privacy Settings, data requests and an audit log.',
      content,
      effective_date: now.slice(0, 10),
      requires_reconsent: true,
      status: 'published',
      published_at: now,
    }]);
    if (insertError) console.error('[privacy] could not publish policy 2.0:', insertError.message);
    else { console.log('[privacy] published Privacy Policy 2.0'); clearPolicyCache(); }
  } catch (err) {
    console.error('[privacy] policy seed skipped:', err.message);
  }
}

// First start after db/privacy_policy_audience.sql: publish the Barangay
// Administrator Privacy & Confidentiality Agreement (server/privacy_policy_lgu.md)
// as LGU-1.0. Barangay Administrators are asked to review and agree to it once.
async function seedLguPolicy() {
  try {
    const { count, error } = await supabase.from('Privacy_Policy_Version')
      .select('version_id', { count: 'exact', head: true }).eq('audience', 'lgu');
    if (error || count == null || count > 0) return; // column missing, or already there
    const content = fs.readFileSync(path.join(__dirname, 'privacy_policy_lgu.md'), 'utf8');
    const now = new Date().toISOString();
    const { error: insertError } = await supabase.from('Privacy_Policy_Version').insert([{
      version: 'LGU-1.0',
      audience: 'lgu',
      title: 'Barangay Administrator Privacy & Confidentiality Agreement',
      summary_of_changes: 'A separate agreement for Barangay Administrators: what resident information you can and cannot see, Care Credits, reports and exports, safety alerts, the audit log, and your responsibilities.',
      content,
      effective_date: now.slice(0, 10),
      requires_reconsent: true,
      status: 'published',
      published_at: now,
    }]);
    if (insertError) console.error('[privacy] could not publish the Barangay Administrator agreement:', insertError.message);
    else { console.log('[privacy] published Barangay Administrator agreement LGU-1.0'); clearPolicyCache(); }
  } catch (err) {
    console.error('[privacy] LGU policy seed skipped:', err.message);
  }
}

// user_id -> { ok, at }. Consent is checked on every request, so cache the
// answer briefly; any consent change clears that user's entry at once.
const consentCache = new Map();
const CONSENT_CACHE_MS = 60 * 1000;
let consentTableMissingWarned = false;

async function hasCurrentConsent(userId, role) {
  const key = Number(userId);
  const hit = consentCache.get(key);
  if (hit && Date.now() - hit.at < CONSENT_CACHE_MS) return hit.ok;
  const { data, error } = await supabase
    .from('User_Consent').select('status, policy_version').eq('user_id', key).maybeSingle();
  if (error) {
    // Before db/privacy_consent.sql is run there is nothing to check against;
    // don't lock every user out of the app because of that.
    if (/User_Consent/.test(error.message)) {
      if (!consentTableMissingWarned) {
        console.warn('[consent] User_Consent table missing -- run db/privacy_consent.sql. Consent is NOT enforced until then.');
        consentTableMissingWarned = true;
      }
      return true;
    }
    throw error;
  }
  const ok = consentIsCurrent(data, await getPolicyState(audienceFor(role)));
  consentCache.set(key, { ok, at: Date.now() });
  return ok;
}

// ---------------------------------------------------------------------------
// Audit log (append-only, see db/privacy_enhancements.sql)
// ---------------------------------------------------------------------------
// Records WHO did WHAT to WHICH record and whether it worked. Never the
// content: no request bodies, messages, moods or notes are written here.
let auditTableMissingWarned = false;
function writeAudit({ actor, action, resourceType = null, resourceId = null, outcome = 'success', statusCode = null }) {
  supabase.from('Audit_Log').insert([{
    actor_user_id: actor?.user_id ?? null,
    actor_role: actor?.role ?? null,
    action: String(action).slice(0, 200),
    resource_type: resourceType,
    resource_id: resourceId == null ? null : String(resourceId),
    outcome,
    status_code: statusCode,
  }]).then(({ error }) => {
    if (error && !auditTableMissingWarned) {
      auditTableMissingWarned = true;
      console.warn('[audit] could not write audit log -- run db/privacy_enhancements.sql:', error.message);
    }
  });
}

// Read access that is sensitive enough to record even though nothing changes.
const AUDITED_READS = [
  /^\/psychologists\/me\/clients\/\d+\/wellness$/,
  /^\/privacy\/me\/export$/,
  /^\/admin\/audit-logs$/,
  /^\/admin\/data-requests$/,
  /^\/admin\/privacy\/versions$/,
  /^\/lgu\/me\/residents$/, // a Barangay Administrator opening their resident list
  /^\/admin\/barangays\/\d+\/analytics$/, // Super Admin opening a barangay's monitoring detail
  /^\/lgu\/me\/monitoring$/, // Barangay Administrator opening their monitoring page
  /^\/lgu\/me\/monthly-report$/, // LGU personnel opening the accomplishment report
  /^\/lgu\/me\/export\/[a-z-]+$/, // LGU report exports
  /^\/lgu\/me\/risk-cases\/\d+$/, // opening a risk case (shows the resident's identity)
  /^\/admin\/escalations\/\d+$/, // Super Admin opening an emergency escalation (shows the resident's identity)
  /^\/psychologists\/me\/clients\/\d+\/(profile|notes)$/, // a psychologist opening a client's profile or private notes
];
// Resident actions are mostly their own wellness entries; only their privacy
// decisions are audited. Staff actions (admin, LGU, psychologist) that change
// anything are always audited.
const RESIDENT_AUDITED = /^\/(consent|privacy)\//;

app.use((req, res, next) => {
  if (req.method === 'OPTIONS') return next();
  res.on('finish', () => {
    const p = req.path;
    const status = res.statusCode;
    const user = req.user;
    const isWrite = req.method !== 'GET' && req.method !== 'HEAD';
    let audit = false;
    if (p === '/auth/login' && status === 401) { audit = true; notificationCenter.recordFailedLogin(req.body?.email); } // failed sign-in
    else if (user && status === 403 && res.locals.consentBlocked !== true) audit = true; // refused access
    else if (user && isWrite) audit = user.role !== 'resident' || RESIDENT_AUDITED.test(`${p}/`);
    else if (user && AUDITED_READS.some((re) => re.test(p))) audit = true;
    if (!audit) return;
    const normalized = p.replace(/\/\d+(?=\/|$)/g, '/:id');
    const idMatch = p.match(/\/(\d+)(?=\/|$)/);
    writeAudit({
      actor: user,
      action: `${req.method} ${normalized}`,
      resourceType: normalized.split('/')[1] || null,
      resourceId: idMatch ? idMatch[1] : null,
      outcome: status >= 200 && status < 400 ? 'success' : 'failure',
      statusCode: status,
    });
  });
  next();
});

seedPrivacyPolicy().then(seedLguPolicy);

// LGU role-based access (LGU Administrator / GAD / SK) -- see lguAccess.js.
// Registered here, before every route, so its guard runs first.
const lguAccess = require('./lguAccess').createLguAccess({
  supabase, app, requireAuth, requireRole, writeAudit,
  sendEmail: (...a) => require('./mailer').sendEmail(...a),
  frontendUrl: () => process.env.FRONTEND_URL || 'http://localhost:5173',
});
// Queries for "the barangay's LGU account" mean its LGU Administrator.
async function onlyLguAdmins(query) {
  return (await lguAccess.rolesReady()) ? query.or('lgu_role.is.null,lgu_role.eq.admin') : query;
}

// For the older routes that take the user id from the URL/body instead of a
// token (mood check-in, bookings, insights...): look up that user's role and
// require consent the same way requireAuth does.
function requireConsentFor(getUserId) {
  return async (req, res, next) => {
    const userId = Number(getUserId(req));
    if (!userId) return next(); // the route's own validation reports the missing id
    try {
      const { data: u } = await supabase.from('User').select('role').eq('user_id', userId).maybeSingle();
      if (!u || !CONSENT_ROLES.has(u.role)) return next();
      if (await hasCurrentConsent(userId, u.role)) return next();
      return res.status(403).json(CONSENT_REQUIRED_BODY);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  };
}

// Use after requireAuth. requireRole('admin', 'psychologist') etc.
// Personal records: the caller may only read or write their OWN data. Any
// user id sent in the URL or body must match the logged-in user, and is then
// replaced with it, so changing an id can never reach someone else's records.
function ownRecordsOnly(where) {
  return (req, res, next) => {
    const supplied = where === 'params' ? req.params.userId : req.body?.user_id;
    if (supplied != null && supplied !== '' && Number(supplied) !== Number(req.user.user_id)) {
      return res.status(403).json({ error: 'You can only access your own records.' });
    }
    if (where === 'params') req.params.userId = String(req.user.user_id);
    else req.body = { ...(req.body || {}), user_id: req.user.user_id };
    next();
  };
}

function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'You do not have permission to do that' });
    }
    next();
  };
}

// Returns 'resident' or 'psychologist' if this user is one of the two participants
// on this booking, or null otherwise. Used to gate access to that booking's chat --
// only these two people can ever see that conversation.
async function getBookingParticipantRole(bookingId, user) {
  const { data: booking, error } = await supabase
    .from('Booking')
    .select('resident_id, psychologist_id')
    .eq('booking_id', bookingId)
    .single();

  if (error || !booking) return null;

  if (user.role === 'resident' && booking.resident_id === user.user_id) return 'resident';

  if (user.role === 'psychologist') {
    const { data: psychologist } = await supabase
      .from('Psychologist')
      .select('psychologist_id')
      .eq('user_id', user.user_id)
      .single();
    if (psychologist && psychologist.psychologist_id === booking.psychologist_id) return 'psychologist';
  }

  return null;
}

// Same idea as getBookingParticipantRole, but for a pre-booking Inquiry_Message
// thread, which has no booking row to look up -- the thread's identity IS the
// (resident_id, psychologist_id) pair, so this just checks the caller is one
// of those two people (never trusting a client-supplied role).
async function getInquiryParticipantRole(residentId, psychologistId, user) {
  if (user.role === 'resident' && Number(user.user_id) === Number(residentId)) return 'resident';

  if (user.role === 'psychologist') {
    const { data: psychologist } = await supabase
      .from('Psychologist')
      .select('psychologist_id')
      .eq('user_id', user.user_id)
      .single();
    if (psychologist && Number(psychologist.psychologist_id) === Number(psychologistId)) return 'psychologist';
  }

  return null;
}

app.get('/', (req, res) => {
  res.send('Server is running');
});

app.get('/test-supabase', requireAuth, requireRole('admin'), async (req, res) => {
  const response = await fetch(`${process.env.SUPABASE_URL}/rest/v1/`, {
    headers: { apikey: process.env.SUPABASE_KEY },
  });
  res.json({ connected: response.ok, status: response.status });
});

app.get('/barangays', async (req, res) => {
  const { data, error } = await supabase.from('Barangay').select('*');
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.get('/bookings/user/:userId', requireAuth, requireRole('resident'), ownRecordsOnly('params'), async (req, res) => {
  const { userId } = req.params;

  const { data, error } = await supabase
    .from('Booking')
    .select('*, Psychologist(psychologist_id, license_no, User(name)), Payment(payment_id, amount, status)')
    .eq('resident_id', userId)
    .order('schedule', { ascending: true });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// PayMongo Checkout Sessions: PayMongo hosts the actual payment page (card entry or
// GCash QR) so we never touch raw card details. Basic Auth with the secret key as
// username and an empty password, base64-encoded, is PayMongo's documented auth scheme.
async function paymongoRequest(method, path, body) {
  const auth = Buffer.from(`${process.env.PAYMONGO_SECRET_KEY}:`).toString('base64');
  const res = await fetch(`https://api.paymongo.com/v1${path}`, {
    method,
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.errors?.[0]?.detail || 'PayMongo request failed');
  return data;
}

// Verifies the caller (resident or the psychologist on the booking) actually owns
// this Payment before letting them start or check on a checkout for it.
async function getPaymentIfOwned(paymentId, user) {
  const { data: payment, error } = await supabase
    .from('Payment')
    .select('*, Booking(resident_id, psychologist_id)')
    .eq('payment_id', paymentId)
    .single();

  if (error || !payment) return null;
  if (user.role === 'resident' && payment.Booking.resident_id === user.user_id) return payment;

  if (user.role === 'psychologist') {
    const { data: psychologist } = await supabase
      .from('Psychologist')
      .select('psychologist_id')
      .eq('user_id', user.user_id)
      .single();
    if (psychologist && psychologist.psychologist_id === payment.Booking.psychologist_id) return payment;
  }

  return null;
}

// POST /payments/:id/checkout — creates a PayMongo Checkout Session for a 'pending'
// Payment and returns its checkout_url for the browser to redirect to.
app.post('/payments/:id/checkout', requireAuth, requireRole('resident'), async (req, res) => {
  const payment = await getPaymentIfOwned(req.params.id, req.user);
  if (!payment) return res.status(404).json({ error: 'Payment not found' });
  if (payment.status !== 'pending') return res.status(409).json({ error: 'This payment is not pending' });
  if (!process.env.PAYMONGO_SECRET_KEY) return res.status(503).json({ error: 'Online payment is not set up yet. Please use a Care Credit or contact the administrator.' });
  const { data: appt } = await supabase.from('Booking').select('status, payment_due_at, schedule').eq('booking_id', payment.booking_id).single();
  if (!appt || !['awaiting_payment', 'reschedule_accepted', 'confirmed'].includes(appt.status)) {
    return res.status(409).json({ error: 'This appointment is not waiting for payment' });
  }
  if (appt.payment_due_at && new Date(appt.payment_due_at) < new Date()) {
    return res.status(410).json({ error: 'The payment deadline for this appointment has passed' });
  }

  try {
    const session = await paymongoRequest('POST', '/checkout_sessions', {
      data: {
        attributes: {
          send_email_receipt: false,
          show_description: true,
          show_line_items: true,
          line_items: [
            {
              currency: 'PHP',
              amount: Math.round(Number(payment.amount) * 100), // PayMongo uses centavos
              name: `OpenUp counseling session — ${fmtDate(appt.schedule)}, ${fmtTime(appt.schedule)}`,
              quantity: 1,
            },
          ],
          payment_method_types: ['card', 'gcash', 'paymaya'],
          success_url: `${process.env.FRONTEND_URL}/payment/result?payment_id=${payment.payment_id}&status=success`,
          cancel_url: `${process.env.FRONTEND_URL}/payment/result?payment_id=${payment.payment_id}&status=cancelled`,
        },
      },
    });

    await supabase
      .from('Payment')
      .update({ paymongo_checkout_session_id: session.data.id })
      .eq('payment_id', payment.payment_id);

    res.json({ checkout_url: session.data.attributes.checkout_url });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// Demo payment mode, for presentations before PayMongo is set up. ON only when
// DEMO_PAYMENTS=true AND no PayMongo key is configured, so it can never stand in
// for a real charge. Payments made this way are recorded with payment_method
// 'demo' (never 'paymongo') and the app labels them "demo payment".
const demoPaymentsEnabled = () => process.env.DEMO_PAYMENTS === 'true' && !process.env.PAYMONGO_SECRET_KEY;
const paymentMode = () => (process.env.PAYMONGO_SECRET_KEY ? 'paymongo' : demoPaymentsEnabled() ? 'demo' : 'none');

// POST /payments/:id/demo-pay -- confirms an accepted appointment without
// charging anything. Same rules as a real payment: only the resident who owns
// it, only while it is awaiting payment and before the deadline, only once.
app.post('/payments/:id/demo-pay', requireAuth, requireRole('resident'), async (req, res) => {
  if (!demoPaymentsEnabled()) return res.status(403).json({ error: 'Demo payments are not enabled.' });
  const payment = await getPaymentIfOwned(req.params.id, req.user);
  if (!payment) return res.status(404).json({ error: 'Payment not found' });
  if (payment.status !== 'pending') return res.status(409).json({ error: 'This payment is not pending' });
  const { data: appt } = await supabase.from('Booking').select('status, payment_due_at').eq('booking_id', payment.booking_id).single();
  if (!appt || !['awaiting_payment', 'reschedule_accepted'].includes(appt.status)) {
    return res.status(409).json({ error: 'This appointment is not waiting for payment' });
  }
  if (appt.payment_due_at && new Date(appt.payment_due_at) < new Date()) {
    return res.status(410).json({ error: 'The payment deadline for this appointment has passed' });
  }
  const { data, error } = await supabase.rpc('confirm_appointment_payment', { p_payment_id: Number(payment.payment_id), p_paymongo_payment_id: null });
  if (error) return res.status(500).json({ error: error.message });
  await supabase.from('Payment').update({ payment_method: 'demo' }).eq('payment_id', payment.payment_id);
  if (data.newly_confirmed) await notifyAppointmentConfirmed(payment.booking_id);
  res.json({ status: 'paid', receipt_no: data.payment.receipt_no, booking_id: payment.booking_id, demo: true });
});

// GET /payments/:id/sync — call after the resident returns from PayMongo's checkout
// page. Looks up the real status directly from PayMongo (source of truth) rather than
// trusting the success/cancel redirect alone, which a user could reach without paying.
app.get('/payments/:id/sync', requireAuth, async (req, res) => {
  const payment = await getPaymentIfOwned(req.params.id, req.user);
  if (!payment) return res.status(404).json({ error: 'Payment not found' });

  if (payment.status !== 'pending' || !payment.paymongo_checkout_session_id) {
    return res.json({ status: payment.status, receipt_no: payment.receipt_no || null, booking_id: payment.booking_id });
  }

  try {
    const r = await syncPaymongoPayment(payment.payment_id, payment.paymongo_checkout_session_id);
    if (r.paid) return res.json({ status: 'paid', receipt_no: r.payment.receipt_no, booking_id: payment.booking_id, booking_status: r.booking.status });
    res.json({ status: payment.status, booking_id: payment.booking_id });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// Live status for the resident booking cards, from the same slot engine the
// booking calendar uses (so the tag can never promise a time that isn't free):
//   available  -- has an open slot later today
//   busy       -- in a session right now, or no open slot left today; next_slot
//                 says when they're next free
//   unavailable -- no open slot in this month or the next
// Cached for 10 s so a busy booking page doesn't recompute every request.
let bookingStatusCache = { at: 0, ids: '', value: {} };
async function bookingStatusFor(psychologistIds) {
  const idsKey = [...psychologistIds].sort((a, b) => a - b).join(',');
  if (bookingStatusCache.ids === idsKey && Date.now() - bookingStatusCache.at < 10000) return bookingStatusCache.value;
  const now = new Date();
  const today = phDateStr(now);
  const thisMonth = today.slice(0, 7);
  const [y, m] = thisMonth.split('-').map(Number);
  const nextMonth = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;

  const { data: live } = await supabase.from('Booking').select('psychologist_id')
    .in('psychologist_id', psychologistIds).eq('status', 'confirmed').is('completed_at', null)
    .lte('schedule', now.toISOString()).gt('schedule', new Date(now.getTime() - SESSION_MINUTES * 60000).toISOString());
  const inSession = new Set((live || []).map((b) => b.psychologist_id));

  const firstFree = (avail, fromDate) => {
    for (const d of Object.keys(avail).sort()) {
      if (d >= fromDate && avail[d].slots.length) return { date: d, time: avail[d].slots[0] };
    }
    return null;
  };
  const out = {};
  await Promise.all(psychologistIds.map(async (id) => {
    try {
      const cur = await computeMonthAvailability(id, thisMonth);
      const todayInfo = cur[today];
      let next = firstFree(cur, today);
      if (!next) next = firstFree(await computeMonthAvailability(id, nextMonth), `${nextMonth}-01`);
      const freeToday = Boolean(todayInfo?.slots.length);
      let state = 'unavailable';
      if (inSession.has(id)) state = 'busy';
      else if (freeToday) state = 'available';
      else if (next) state = 'busy';
      out[id] = {
        state,
        in_session: inSession.has(id),
        next_slot: next ? { date: next.date, time: next.time, end: minutesLabel(toMinutes(next.time) + SESSION_MINUTES) } : null,
        today_hours: todayInfo?.hours || [],
        // every slot a resident can still book today (free, not past, not overlapping a session)
        today_slots: todayInfo?.slots || [],
      };
    } catch { /* leave this psychologist without a tag */ }
  }));
  bookingStatusCache = { at: Date.now(), ids: idsKey, value: out };
  return out;
}
const phDateStr = (d) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });

app.get('/psychologists', async (req, res) => {
  const { data, error } = await supabase
    .from('Psychologist')
    .select('psychologist_id, user_id, license_no, is_verified, credentials, specialties, session_price, profile_photo_url, years_experience, bio, consultation_types, User(name)')
    .eq('is_verified', true)
    // session_price is set on the psychologist's own profile, not at signup --
    // a verified psychologist who hasn't set one yet isn't ready to be booked,
    // so they're left out here rather than showing up as a free (₱0) session.
    .not('session_price', 'is', null);

  if (error) return res.status(500).json({ error: error.message });

  const statuses = await bookingStatusFor(data.map((p) => p.psychologist_id)).catch(() => ({}));

  // Resolve stored storage paths to actual displayable URLs
  const withPhotoUrls = data.map(({ user_id: uid, ...p }) => ({
    ...p,
    // Online = signed in and connected right now (live presence), separate
    // from availability_status (open appointment times).
    online: isOnline(uid),
    profile_photo_url: p.profile_photo_url
      ? supabase.storage.from('psychologist-photos').getPublicUrl(p.profile_photo_url).data.publicUrl
      : null,
    availability_status: statuses[p.psychologist_id] || null,
  }));

  res.json(withPhotoUrls);
});

// Wellness Resource Hub (resources, saved resources, support directory, admin
// management) lives in resourceHub.js; same /resources and /admin/resources paths.
require('./resourceHub').createResourceHub({
  supabase, app, requireAuth, requireRole, upload, requireVerifiedPsychologist,
  notify: (rows) => sendNotifications(rows), // defined further down; called only at request time
});

// Testimonials (anonymous to other residents; real author kept for moderation)
// live in testimonials.js -- same /testimonials and /admin/testimonials paths.
require('./testimonials').createTestimonials({
  supabase, app, requireAuth, requireRole, detectCrisisRisk, writeAudit,
  notify: (rows) => sendNotifications(rows), // defined just below; called only at request time
});

// Notification center: every notification is created through sendNotifications()
// (categories, preferences, de-duplication, real-time push). See server/notifications.js.
const notificationCenter = require('./notifications').createNotificationCenter({ supabase, app, requireAuth, requireRole, io });
const sendNotifications = (rows) => notificationCenter.sendNotifications(rows);

// POST /admin/announcements — body: { title, body }. Fans out a Notification row
// (type: 'system') to every user so System Updates has a real way to get content,
// same judgment call as seeding Wellness Resources: without this the feature would
// be permanently empty.
app.post('/admin/announcements', requireAuth, requireRole('admin'), async (req, res) => {
  const { title, body } = req.body;
  if (!title || !body) return res.status(400).json({ error: 'title and body are required' });

  const { data: announcement, error: annError } = await supabase
    .from('System_Announcement')
    .insert([{ title, body, created_by: req.user.user_id }])
    .select();

  if (annError) return res.status(500).json({ error: annError.message });

  const { data: users, error: usersError } = await supabase.from('User').select('user_id');
  if (usersError) return res.status(500).json({ error: usersError.message });

  if (users.length > 0) {
    const notifRows = users.map((u) => ({ user_id: u.user_id, type: 'system', title, body, link: null, read: false, topic: 'announcements', category: 'update' }));
    const { error: notifError } = await sendNotifications(notifRows);
    if (notifError) return res.status(500).json({ error: notifError.message });
  }

  res.status(201).json(announcement[0]);
});

// GET /platform-status — public, used to decide whether to show the
// maintenance banner. Deliberately tiny and unauthenticated: every page
// needs this before anyone has logged in.
app.get('/platform-status', async (req, res) => {
  const { data, error } = await supabase.from('Platform_Setting').select('key, value');
  if (error) return res.status(500).json({ error: error.message });
  const byKey = Object.fromEntries(data.map((s) => [s.key, s.value]));
  res.json({
    maintenance_mode: byKey.maintenance_mode === 'true',
    platform_name: byKey.platform_name || 'OpenUp',
  });
});

// System Settings / "Manage Configurations" -- a generic key-value store.
app.get('/admin/settings', requireAuth, requireRole('admin'), async (req, res) => {
  const { data, error } = await supabase.from('Platform_Setting').select('*').order('key', { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.patch('/admin/settings/:key', requireAuth, requireRole('admin'), async (req, res) => {
  const { value } = req.body;
  if (value === undefined) return res.status(400).json({ error: 'value is required' });

  const { data, error } = await supabase
    .from('Platform_Setting')
    .update({ value: String(value), updated_at: new Date().toISOString() })
    .eq('key', req.params.key)
    .select();

  if (error) return res.status(500).json({ error: error.message });
  if (!data || data.length === 0) return res.status(404).json({ error: 'Setting not found' });
  res.json(data[0]);
});

// System Settings / "Backup & Maintenance" -- a real export of platform-wide
// AGGREGATE counts (never raw resident records) for the admin's own
// record-keeping. Not a substitute for Supabase's own infrastructure-level
// backups, which this app doesn't control and shouldn't claim to replace.
app.get('/admin/backup-snapshot', requireAuth, requireRole('admin'), async (req, res) => {
  const [users, bookings, payments, barangays, resources] = await Promise.all([
    supabase.from('User').select('role', { count: 'exact', head: true }),
    supabase.from('Booking').select('status', { count: 'exact', head: true }),
    supabase.from('Payment').select('amount, platform_fee, psychologist_payout, status'),
    supabase.from('Barangay').select('barangay_id', { count: 'exact', head: true }),
    supabase.from('Resource').select('resource_id', { count: 'exact', head: true }),
  ]);

  const paidPayments = (payments.data || []).filter((p) => p.status === 'paid');

  res.json({
    generated_at: new Date().toISOString(),
    total_users: users.count || 0,
    total_bookings: bookings.count || 0,
    total_barangays: barangays.count || 0,
    total_resources: resources.count || 0,
    payments_collected: paidPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0),
    platform_fees_collected: paidPayments.reduce((sum, p) => sum + Number(p.platform_fee || 0), 0),
  });
});

// GET /psychologists/me — the logged-in psychologist's own profile, regardless of
// verification status (the public /psychologists list above only shows is_verified=true,
// which is exactly the status a psychologist waiting on approval needs to see).
app.get('/psychologists/me', requireAuth, requireRole('psychologist'), async (req, res) => {
  const { data, error } = await supabase
    .from('Psychologist')
    .select('*')
    .eq('user_id', req.user.user_id)
    .single();

  if (error || !data) return res.status(404).json({ error: 'No psychologist profile found for this account' });
  const { data: account } = await supabase.from('User').select('name, email').eq('user_id', req.user.user_id).maybeSingle();
  res.json({
    ...data,
    name: account?.name || null,
    email: account?.email || null,
    profile_photo_url: data.profile_photo_url
      ? supabase.storage.from('psychologist-photos').getPublicUrl(data.profile_photo_url).data.publicUrl
      : null,
  });
});

// PATCH /psychologists/me — ordinary, self-editable profile fields. None of
// these affect verification, so a verified psychologist keeps their status.
// Regulated fields (license_no, license_expiry, credentials) go through
// PATCH /psychologists/me/credentials + a reviewed submission instead, and
// is_verified / is_available stay admin-controlled. The full name is tied to
// the PRC license, so it can only be changed before verification.
const CONSULTATION_TYPES = ['online', 'face_to_face'];
const SESSION_DURATIONS = [30, 45, 60, 90, 120];

function cleanList(value, max = 20, maxLen = 60) {
  if (!Array.isArray(value)) return null;
  return [...new Set(value.map((v) => String(v).trim()).filter(Boolean))].slice(0, max).map((v) => v.slice(0, maxLen));
}

app.patch('/psychologists/me', requireAuth, requireRole('psychologist'), async (req, res) => {
  const b = req.body || {};
  const updates = {};

  for (const key of ['specialties', 'languages', 'expertise', 'services']) {
    if (b[key] !== undefined) {
      const list = cleanList(b[key]);
      if (!list) return res.status(400).json({ error: `${key} must be a list` });
      updates[key] = list;
    }
  }
  for (const [key, max] of [['bio', 600], ['availability', 120], ['professional_title', 100], ['education', 1000], ['contact_number', 30]]) {
    if (b[key] !== undefined) {
      const v = b[key] === null ? '' : String(b[key]).trim();
      if (v.length > max) return res.status(400).json({ error: `${key.replace('_', ' ')} must be ${max} characters or fewer` });
      updates[key] = v === '' ? null : v;
    }
  }
  // Digits with optional spaces, dashes, dots, parentheses and a leading +
  // ("0917 123 4567", "+63 917-123-4567"). The old pattern had a stray range
  // ")-s" instead of "\s", so any number typed with spaces made the WHOLE
  // profile save fail.
  if (updates.contact_number && (!/^\+?[0-9()\s.-]{7,30}$/.test(updates.contact_number)
    || (updates.contact_number.match(/\d/g) || []).length < 7)) {
    return res.status(400).json({ error: 'Enter a valid contact number (digits, spaces, dashes or a leading +), e.g. 0917 123 4567.' });
  }
  if (b.consultation_types !== undefined) {
    const list = cleanList(b.consultation_types, 2);
    if (!list || list.some((t) => !CONSULTATION_TYPES.includes(t))) {
      return res.status(400).json({ error: 'consultation_types can only include online and face_to_face' });
    }
    updates.consultation_types = list;
  }
  if (b.session_duration_minutes !== undefined) {
    if (b.session_duration_minutes === '' || b.session_duration_minutes === null) updates.session_duration_minutes = null;
    else {
      const d = Number(b.session_duration_minutes);
      if (!SESSION_DURATIONS.includes(d)) return res.status(400).json({ error: `Session duration must be one of ${SESSION_DURATIONS.join(', ')} minutes` });
      updates.session_duration_minutes = d;
    }
  }
  if (b.years_experience !== undefined) {
    if (b.years_experience === '' || b.years_experience === null) updates.years_experience = null;
    else {
      const y = Number(b.years_experience);
      if (!Number.isInteger(y) || y < 0 || y > 70) return res.status(400).json({ error: 'Years of experience must be a whole number from 0 to 70' });
      updates.years_experience = y;
    }
  }
  if (b.session_price !== undefined) {
    const price = Number(b.session_price);
    if (!price || price <= 0) return res.status(400).json({ error: 'session_price must be a positive number' });
    updates.session_price = price;
  }

  let newName;
  if (b.name !== undefined) {
    newName = String(b.name).trim();
    if (newName.length < 2 || newName.length > 100) return res.status(400).json({ error: 'Full name must be 2-100 characters' });
  }

  if (Object.keys(updates).length === 0 && newName === undefined) return res.status(400).json({ error: 'Nothing to update' });

  const { data: current, error: findError } = await supabase
    .from('Psychologist').select('psychologist_id, is_verified').eq('user_id', req.user.user_id).maybeSingle();
  if (findError) return res.status(500).json({ error: findError.message });
  if (!current) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  if (newName !== undefined) {
    const { data: user } = await supabase.from('User').select('name').eq('user_id', req.user.user_id).single();
    if (user && user.name !== newName) {
      if (current.is_verified) {
        return res.status(403).json({ error: 'Your name is tied to your verified PRC license. Contact an admin to change it.' });
      }
      const { error: nameError } = await supabase.from('User').update({ name: newName }).eq('user_id', req.user.user_id);
      if (nameError) return res.status(500).json({ error: nameError.message });
    }
  }

  let row = null;
  if (Object.keys(updates).length) {
    const { data, error } = await supabase
      .from('Psychologist').update(updates).eq('user_id', req.user.user_id).select();
    if (error) {
      const msg = /professional_title|education|contact_number|expertise|services|consultation_types|session_duration/i.test(error.message)
        ? 'The profile migration has not been run yet (db/psychologist_verification.sql).' : error.message;
      return res.status(500).json({ error: msg });
    }
    row = data[0];
  } else {
    const { data } = await supabase.from('Psychologist').select('*').eq('user_id', req.user.user_id).single();
    row = data;
  }

  res.json({
    ...row,
    name: newName,
    profile_photo_url: row.profile_photo_url
      ? supabase.storage.from('psychologist-photos').getPublicUrl(row.profile_photo_url).data.publicUrl
      : null,
  });
});

const uploadPhoto = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// POST /psychologists/me/photo — multipart: photo. Replaces any existing photo
// (old file removed from storage, best-effort -- a cleanup failure shouldn't
// block the new photo from being saved). Stored in the same public
// psychologist-photos bucket the directory/booking pages already resolve
// profile_photo_url against.
app.post('/psychologists/me/photo', requireAuth, requireRole('psychologist'), uploadPhoto.single('photo'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'A photo file is required' });
  if (!req.file.mimetype.startsWith('image/')) {
    return res.status(400).json({ error: 'File must be an image' });
  }

  const { data: existing } = await supabase
    .from('Psychologist')
    .select('profile_photo_url')
    .eq('user_id', req.user.user_id)
    .single();

  const ext = (req.file.originalname.match(/\.[a-zA-Z0-9]+$/)?.[0] || '.jpg').toLowerCase();
  const filePath = `${req.user.user_id}/${Date.now()}${ext}`;

  const { error: uploadError } = await supabase.storage
    .from('psychologist-photos')
    .upload(filePath, req.file.buffer, { contentType: req.file.mimetype });
  if (uploadError) return res.status(500).json({ error: uploadError.message });

  const { data, error } = await supabase
    .from('Psychologist')
    .update({ profile_photo_url: filePath })
    .eq('user_id', req.user.user_id)
    .select();

  if (error) return res.status(500).json({ error: error.message });
  if (!data || data.length === 0) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  if (existing?.profile_photo_url) {
    try {
      await supabase.storage.from('psychologist-photos').remove([existing.profile_photo_url]);
    } catch {
      // best-effort -- the new photo is already saved either way
    }
  }

  res.json({
    ...data[0],
    profile_photo_url: supabase.storage.from('psychologist-photos').getPublicUrl(filePath).data.publicUrl,
  });
});

// DELETE /psychologists/me/photo — removes the photo and reverts to the
// initials avatar used everywhere a psychologist is shown.
app.delete('/psychologists/me/photo', requireAuth, requireRole('psychologist'), async (req, res) => {
  const { data: existing } = await supabase
    .from('Psychologist')
    .select('profile_photo_url')
    .eq('user_id', req.user.user_id)
    .single();

  const { error } = await supabase
    .from('Psychologist')
    .update({ profile_photo_url: null })
    .eq('user_id', req.user.user_id);
  if (error) return res.status(500).json({ error: error.message });

  if (existing?.profile_photo_url) {
    try {
      await supabase.storage.from('psychologist-photos').remove([existing.profile_photo_url]);
    } catch {
      // best-effort
    }
  }

  res.json({ removed: true });
});

// Weekly recurring availability windows. Distinct from Psychologist.availability
// (a free-text display string on the profile) -- this table is the real,
// structured schedule that actually drives which slots a resident can book.
async function getOwnPsychologistId(userId) {
  const { data } = await supabase.from('Psychologist').select('psychologist_id').eq('user_id', userId).single();
  return data?.psychologist_id || null;
}

async function getOwnBarangayId(userId) {
  const { data } = await supabase.from('User').select('barangay_id').eq('user_id', userId).single();
  return data?.barangay_id || null;
}

// Plan details frozen at request / activation time, so a later catalog edit
// never changes what a barangay already requested or is subscribed to.
function lguPlanSnapshot(plan) {
  return {
    plan_id: plan.plan_id, name: plan.name, description: plan.description || null,
    price: Number(plan.price), care_credits: Number(plan.care_credits), validity_months: Number(plan.validity_months),
    sessions_included: plan.sessions_included ?? null, modules: plan.modules || null, features: plan.features || [],
    suggested_for: plan.suggested_for || null, captured_at: new Date().toISOString(),
  };
}
// Columns added by db/subscription_plan_management.sql. Until it runs, writes
// retry without them so nothing else breaks.
const PLAN_MGMT_COLUMNS = /sessions_included|plan_snapshot|modules|badge_label|is_renewable|updated_at|schema cache/i;
async function withPlanColumns(run, row, optional) {
  const first = await run(row);
  if (!first.error || !PLAN_MGMT_COLUMNS.test(first.error.message)) return first;
  const slim = { ...row };
  optional.forEach((k) => delete slim[k]);
  return run(slim);
}

// Shared by both the admin "assign"/"renew" actions and the barangay's own
// "Subscribe Now" -- puts a barangay on a plan (snapshotting its terms onto the
// Subscription row so later catalog edits never rewrite what that barangay is
// shown as being on) and logs it to Subscription_History. A renewal extends from
// whichever is later: now, or the current expiry, so renewing early never wastes
// time left on the existing term.
async function applySubscriptionPlan(barangayId, planId, actorRole, { isRenewal = false } = {}) {
  const { data: plan, error: planError } = await supabase
    .from('Subscription_Plan')
    .select('*')
    .eq('plan_id', planId)
    .eq('is_active', true)
    .single();
  if (planError || !plan) throw new Error('PLAN_NOT_FOUND');

  const { data: existing } = await supabase
    .from('Subscription')
    .select('*')
    .eq('barangay_id', barangayId)
    .maybeSingle();

  const now = new Date();
  const renewBase = isRenewal && existing?.expires_at && new Date(existing.expires_at) > now
    ? new Date(existing.expires_at)
    : now;
  const expiresAt = new Date(renewBase);
  expiresAt.setMonth(expiresAt.getMonth() + plan.validity_months);

  const row = {
    barangay_id: barangayId,
    plan_id: plan.plan_id,
    plan_name: plan.name,
    plan: plan.name,
    price: plan.price,
    care_credits: plan.care_credits,
    validity_months: plan.validity_months,
    sessions_included: plan.sessions_included ?? null,
    plan_snapshot: lguPlanSnapshot(plan),
    status: 'active',
    started_at: isRenewal && existing?.started_at ? existing.started_at : now.toISOString(),
    expires_at: expiresAt.toISOString(),
    renewed_at: now.toISOString(),
  };

  const { data, error } = await withPlanColumns(
    (r) => supabase.from('Subscription').upsert([r], { onConflict: 'barangay_id' }).select(),
    row, ['sessions_included', 'plan_snapshot'],
  );
  if (error) throw error;

  await supabase.from('Subscription_History').insert([{
    barangay_id: barangayId,
    plan_id: plan.plan_id,
    plan_name: plan.name,
    action: isRenewal ? 'renewed' : (existing ? 'plan_changed' : 'subscribed'),
    status: 'active',
    price: plan.price,
    actor_role: actorRole,
  }]);

  return data[0];
}

// A barangay may not have an LGU account provisioned yet -- callers that
// notify one must handle null and simply skip, not fail the real action
// (an assessment, an escalation, a subscription change) that triggered it.
async function getLguUserIdForBarangay(barangayId) {
  if (!barangayId) return null;
  // The barangay's office account (the oldest one, if a barangay ever has two --
  // .maybeSingle() would error and silently drop the notification).
  const { data } = await onlyLguAdmins(supabase
    .from('User')
    .select('user_id')
    .eq('role', 'lgu')
    .eq('barangay_id', barangayId)
    .order('user_id', { ascending: true })
    .limit(1));
  return data?.[0]?.user_id || null;
}


app.get('/psychologists/me/availability', requireAuth, requireRole('psychologist'), async (req, res) => {
  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data, error } = await supabase
    .from('Psychologist_Availability')
    .select('*')
    .eq('psychologist_id', psychologistId)
    .order('day_of_week', { ascending: true });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.post('/psychologists/me/availability', requireAuth, requireRole('psychologist'), async (req, res) => {
  const { day_of_week, start_time, end_time } = req.body;

  if (day_of_week === undefined || day_of_week === null || !start_time || !end_time) {
    return res.status(400).json({ error: 'day_of_week, start_time, and end_time are required' });
  }
  if (day_of_week < 0 || day_of_week > 6) return res.status(400).json({ error: 'day_of_week must be 0-6' });
  const win = checkWindow(start_time, end_time);
  if (win.error) return res.status(400).json({ error: win.error });

  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data: sameDay } = await supabase.from('Psychologist_Availability').select('start_time, end_time')
    .eq('psychologist_id', psychologistId).eq('day_of_week', day_of_week);
  const clash = findOverlap(win, sameDay);
  if (clash) return res.status(409).json({ error: `This overlaps your existing hours (${clash}). Remove or change those first.` });

  const { data, error } = await supabase
    .from('Psychologist_Availability')
    .insert([{ psychologist_id: psychologistId, day_of_week, start_time: win.start, end_time: win.end }])
    .select();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data[0]);
});

app.delete('/psychologists/me/availability/:id', requireAuth, requireRole('psychologist'), async (req, res) => {
  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data: existing, error: findError } = await supabase
    .from('Psychologist_Availability')
    .select('psychologist_id')
    .eq('availability_id', req.params.id)
    .single();

  if (findError || !existing) return res.status(404).json({ error: 'Availability window not found' });
  if (existing.psychologist_id !== psychologistId) return res.status(403).json({ error: 'This is not your availability window' });

  const { error } = await supabase.from('Psychologist_Availability').delete().eq('availability_id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ deleted: true });
});

// PUT /psychologists/me/availability/weekly — body: { days: [1..5], windows: [{ start_time, end_time }] }.
// "Use these hours for weekdays": the chosen weekdays' default hours become
// exactly these windows. Date-specific hours (overrides) are untouched, so any
// single day can still be changed or closed on its own. Existing bookings stay.
app.put('/psychologists/me/availability/weekly', requireAuth, requireRole('psychologist'), async (req, res) => {
  const days = [...new Set((Array.isArray(req.body?.days) ? req.body.days : []).map(Number))];
  if (!days.length || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return res.status(400).json({ error: 'Choose at least one day of the week.' });
  const raw = Array.isArray(req.body?.windows) ? req.body.windows : [];
  if (!raw.length || raw.length > 12) return res.status(400).json({ error: 'Add between 1 and 12 time windows.' });
  const wins = [];
  for (const w of raw) {
    const win = checkWindow(w?.start_time, w?.end_time);
    if (win.error) return res.status(400).json({ error: `${w?.start_time || '?'}–${w?.end_time || '?'}: ${win.error}` });
    const clash = findOverlap(win, wins.map((x) => ({ start_time: x.start, end_time: x.end })));
    if (clash) return res.status(400).json({ error: `Two of these windows overlap (${clash}).` });
    wins.push(win);
  }
  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data: previous, error: prevError } = await supabase.from('Psychologist_Availability').select('*')
    .eq('psychologist_id', psychologistId).in('day_of_week', days);
  if (prevError) return res.status(500).json({ error: prevError.message });
  const { error: delError } = await supabase.from('Psychologist_Availability').delete()
    .eq('psychologist_id', psychologistId).in('day_of_week', days);
  if (delError) return res.status(500).json({ error: delError.message });
  const rows = days.flatMap((d) => wins.map((w) => ({ psychologist_id: psychologistId, day_of_week: d, start_time: w.start, end_time: w.end })));
  const { error: insError } = await supabase.from('Psychologist_Availability').insert(rows);
  if (insError) {
    // Put the old hours back so the weekly schedule is never left empty.
    if (previous?.length) await supabase.from('Psychologist_Availability').insert(previous.map(({ availability_id: _id, ...r }) => r));
    return res.status(500).json({ error: insError.message });
  }
  const { data, error } = await supabase.from('Psychologist_Availability').select('*')
    .eq('psychologist_id', psychologistId).order('day_of_week', { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// Date-specific overrides on top of the weekly pattern above -- a psychologist
// picks an actual calendar date (not just a weekday) to add one-off hours or
// mark a day off. Any override row for a date makes the weekly pattern for
// that date irrelevant (see db/psychologist_date_overrides.sql).
app.get('/psychologists/me/date-overrides', requireAuth, requireRole('psychologist'), async (req, res) => {
  const { month } = req.query;
  if (!month || !/^\d{4}-\d{2}$/.test(month)) {
    return res.status(400).json({ error: 'month must be in YYYY-MM format' });
  }
  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const [year, monthNum] = month.split('-').map(Number);
  const lastDay = String(new Date(Date.UTC(year, monthNum, 0)).getUTCDate()).padStart(2, '0');

  const { data, error } = await supabase
    .from('Psychologist_Date_Override')
    .select('*')
    .eq('psychologist_id', psychologistId)
    .gte('date', `${month}-01`)
    .lte('date', `${month}-${lastDay}`)
    .order('date', { ascending: true });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.post('/psychologists/me/date-overrides', requireAuth, requireRole('psychologist'), async (req, res) => {
  const { date, start_time, end_time } = req.body;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !start_time || !end_time) {
    return res.status(400).json({ error: 'date, start_time, and end_time are required' });
  }
  const win = checkWindow(start_time, end_time);
  if (win.error) return res.status(400).json({ error: win.error });

  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data: sameDate } = await supabase.from('Psychologist_Date_Override').select('start_time, end_time')
    .eq('psychologist_id', psychologistId).eq('date', date).eq('is_closed', false);
  const clash = findOverlap(win, sameDate);
  if (clash) return res.status(409).json({ error: `This overlaps hours already set for this date (${clash}). Remove or change those first.` });

  // A date marked closed can't also gain a window -- clear the closed marker first.
  await supabase
    .from('Psychologist_Date_Override')
    .delete()
    .eq('psychologist_id', psychologistId)
    .eq('date', date)
    .eq('is_closed', true);

  const { data, error } = await supabase
    .from('Psychologist_Date_Override')
    .insert([{ psychologist_id: psychologistId, date, start_time: win.start, end_time: win.end, is_closed: false }])
    .select();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data[0]);
});

app.post('/psychologists/me/date-overrides/close', requireAuth, requireRole('psychologist'), async (req, res) => {
  const { date } = req.body;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ error: 'date is required' });
  }

  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  // Closed replaces any custom windows already set for that date.
  await supabase.from('Psychologist_Date_Override').delete().eq('psychologist_id', psychologistId).eq('date', date);

  const { data, error } = await supabase
    .from('Psychologist_Date_Override')
    .insert([{ psychologist_id: psychologistId, date, is_closed: true }])
    .select();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data[0]);
});

app.delete('/psychologists/me/date-overrides/:id', requireAuth, requireRole('psychologist'), async (req, res) => {
  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data: existing, error: findError } = await supabase
    .from('Psychologist_Date_Override')
    .select('psychologist_id')
    .eq('override_id', req.params.id)
    .single();

  if (findError || !existing) return res.status(404).json({ error: 'Override not found' });
  if (existing.psychologist_id !== psychologistId) return res.status(403).json({ error: 'This is not your override' });

  const { error } = await supabase.from('Psychologist_Date_Override').delete().eq('override_id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ deleted: true });
});

// Clears every override for one date at once, i.e. "reset this date back to my weekly default".
app.delete('/psychologists/me/date-overrides', requireAuth, requireRole('psychologist'), async (req, res) => {
  const { date } = req.query;
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return res.status(400).json({ error: 'date is required' });
  }

  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { error } = await supabase
    .from('Psychologist_Date_Override')
    .delete()
    .eq('psychologist_id', psychologistId)
    .eq('date', date);

  if (error) return res.status(500).json({ error: error.message });
  res.json({ deleted: true });
});

// Availability windows are defined in Philippines local time (Asia/Manila, UTC+8)
// by convention -- the app has no users outside that timezone, and Booking.schedule
// is stored as a real UTC instant, so an explicit +08:00 offset here is what
// correctly converts one to the other in both directions.
function phLocalInstant(dateStr, hour, minute = 0) {
  return new Date(`${dateStr}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+08:00`);
}

// Availability times are "HH:MM" (the database may return "HH:MM:SS") in
// quarter-hour steps, so a psychologist can start at 1:30 PM. Every session is
// one hour (SESSION_MINUTES) and is followed by a BUFFER_MINUTES break, so
// bookable start times run every 1 h 15 min from the window's start (9:00,
// 10:15, 11:30 ...) while a full session still fits before its end.
const SESSION_MINUTES = 60;
const BUFFER_MINUTES = 15;
// DEMO scheduling (on until DEMO_SCHEDULING=false is set): lets a demo book a
// call that starts in a few minutes. Normal rules in brackets.
//   shortest availability window / bookable slot   15 min  (1 hour)
//   same-day lead time before a session starts       5 min  (30 min)
//   same-day payment time                            5 min  (30 min)
const DEMO_SCHEDULING = process.env.DEMO_SCHEDULING !== 'false';
const MIN_WINDOW_MINUTES = DEMO_SCHEDULING ? 15 : SESSION_MINUTES;
const BOOKING_LEAD_MINUTES = DEMO_SCHEDULING ? 5 : 30;
const SLOT_STEP = SESSION_MINUTES + BUFFER_MINUTES;
const toMinutes = (t) => {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(t || ''));
  if (!m) return null;
  const h = Number(m[1]); const min = Number(m[2]);
  if (h > 24 || min > 59 || (h === 24 && min !== 0)) return null;
  return h * 60 + min;
};
const minutesLabel = (mins) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
const fmt12 = (mins) => { const h = Math.floor(mins / 60) % 24; return `${h % 12 === 0 ? 12 : h % 12}:${String(mins % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
function checkWindow(start, end) {
  const s = toMinutes(start); const e = toMinutes(end);
  if (s === null || e === null) return { error: 'Times must look like HH:MM.' };
  if (s % 15 || e % 15) return { error: 'Use times on the quarter hour (:00, :15, :30 or :45).' };
  if (e - s < MIN_WINDOW_MINUTES) return { error: MIN_WINDOW_MINUTES >= 60 ? 'The end time must be at least 1 hour after the start time (sessions are 1 hour).' : `Leave at least ${MIN_WINDOW_MINUTES} minutes between the start and end time.` };
  return { s, e, start: minutesLabel(s), end: e === 1440 ? '23:59' : minutesLabel(e) };
}
function findOverlap(win, rows) {
  for (const r of rows || []) {
    const s = toMinutes(r.start_time); const e = toMinutes(r.end_time);
    if (s === null || e === null) continue;
    if (win.s < e && s < win.e) return `${fmt12(s)} – ${fmt12(e)}`;
  }
  return null;
}
function windowStarts(w) {
  const s = toMinutes(w.start_time); let e = toMinutes(w.end_time);
  if (s === null || e === null) return [];
  if (e === 1439) e = 1440; // "23:59" means midnight
  const out = [];
  for (let t = s; t + MIN_WINDOW_MINUTES <= e; t += SLOT_STEP) out.push(t);
  return out;
}

// Two sessions clash unless one ends at least BUFFER_MINUTES before the other starts.
const clashesWithBuffer = (startA, startB) => startA < startB + SESSION_MINUTES + BUFFER_MINUTES && startB < startA + SESSION_MINUTES + BUFFER_MINUTES;

// Bookable start times inside one window, given the day's taken session starts
// (minutes since midnight). Starts on the regular grid; when a held session is
// in the way, the next start is that session's end + the break, rounded up to
// the quarter hour (a 9:00 session ending 10:00 frees 10:15).
function freeStartsInWindow(w, taken) {
  const s = toMinutes(w.start_time); let e = toMinutes(w.end_time);
  if (s === null || e === null) return [];
  if (e === 1439) e = 1440;
  const out = [];
  let t = s;
  while (t + MIN_WINDOW_MINUTES <= e) {
    const blocking = taken.filter((b) => clashesWithBuffer(t, b));
    if (!blocking.length) { out.push(t); t += SLOT_STEP; continue; }
    const next = Math.max(...blocking) + SESSION_MINUTES + BUFFER_MINUTES;
    t = Math.ceil(next / 15) * 15;
  }
  return out;
}

// The scheduling rules the app shows (demo scheduling or normal).
app.get('/scheduling/config', (req, res) => res.json({
  demo: DEMO_SCHEDULING, session_minutes: SESSION_MINUTES, buffer_minutes: BUFFER_MINUTES,
  min_window_minutes: MIN_WINDOW_MINUTES, booking_lead_minutes: BOOKING_LEAD_MINUTES, same_day_payment_minutes: BOOKING_LEAD_MINUTES,
}));

// GET /psychologists/:id/availability?month=YYYY-MM — for the resident's booking
// calendar: which dates have any free slot, and exactly which hour slots are free,
// after subtracting existing (non-cancelled/declined) bookings and past times.
app.get('/psychologists/:id/availability', async (req, res) => {
  const { month } = req.query;
  if (!month || !/^\d{4}-\d{2}$/.test(month)) {
    return res.status(400).json({ error: 'month must be in YYYY-MM format' });
  }
  try {
    res.json(await computeMonthAvailability(req.params.id, month, Number(req.query.exclude_booking) || null));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Free hour slots per date for a psychologist's month (Asia/Manila), after
// removing past hours, held appointments and times proposed to residents.
// ignoreBookingId lets a booking being rescheduled not block itself.
async function computeMonthAvailability(psychologistId, month, ignoreBookingId) {
  const fail = (e) => { throw new Error(e.message); };

  const { data: windows, error: windowsError } = await supabase
    .from('Psychologist_Availability')
    .select('day_of_week, start_time, end_time')
    .eq('psychologist_id', psychologistId);

  if (windowsError) fail(windowsError);

  const [year, monthNum] = month.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
  const lastDay = String(daysInMonth).padStart(2, '0');

  const { data: overrides, error: overridesError } = await supabase
    .from('Psychologist_Date_Override')
    .select('date, is_closed, start_time, end_time')
    .eq('psychologist_id', psychologistId)
    .gte('date', `${month}-01`)
    .lte('date', `${month}-${lastDay}`);

  if (overridesError) fail(overridesError);

  const { data: bookings, error: bookingsError } = await supabase
    .from('Booking')
    .select('booking_id, schedule, status, proposed_schedule')
    .eq('psychologist_id', psychologistId)
    .not('status', 'in', '(cancelled,declined,reschedule_rejected)');

  if (bookingsError) fail(bookingsError);

  // Held sessions as Manila date -> [start minute], so each day can work out
  // its free starts around them (session + 15-minute break).
  const takenByDate = {};
  const addTaken = (iso) => {
    const local = new Date(new Date(iso).getTime() + 8 * 3600 * 1000);
    const key = local.toISOString().slice(0, 10);
    (takenByDate[key] ||= []).push(local.getUTCHours() * 60 + local.getUTCMinutes());
  };
  for (const b of bookings) {
    if (ignoreBookingId && b.booking_id === ignoreBookingId) continue;
    addTaken(b.schedule);
    if (b.status === 'reschedule_proposed' && b.proposed_schedule) addTaken(b.proposed_schedule);
  }
  // A session late the previous evening can run past midnight into this day.
  const takenFor = (dateStr) => {
    const prev = new Date(`${dateStr}T00:00:00Z`); prev.setUTCDate(prev.getUTCDate() - 1);
    const prevKey = prev.toISOString().slice(0, 10);
    return [...(takenByDate[dateStr] || []), ...(takenByDate[prevKey] || []).map((m) => m - 1440)];
  };

  const windowsByDay = {};
  for (const w of windows) {
    (windowsByDay[w.day_of_week] ||= []).push(w);
  }

  const overridesByDate = {};
  for (const o of overrides) {
    (overridesByDate[o.date] ||= []).push(o);
  }

  const now = new Date();
  const result = {};

  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${month}-${String(day).padStart(2, '0')}`;
    const dateOverrides = overridesByDate[dateStr];

    // A date with any override row ignores the weekly pattern entirely --
    // either it's a day off (is_closed), or its own custom window list.
    let dayWindows;
    if (dateOverrides) {
      dayWindows = dateOverrides[0].is_closed ? [] : dateOverrides;
    } else {
      const dow = phLocalInstant(dateStr, 12).getUTCDay(); // midday sidesteps any offset edge case
      dayWindows = windowsByDay[dow] || [];
    }

    const slotSet = new Set();
    const allSlotSet = new Set();
    const taken = takenFor(dateStr);
    // Back-to-back or overlapping windows (9-10 + 10-11) are one block, so the
    // break applies across them too: 9:00, then 10:15 if it still fits.
    const blocks = dayWindows
      .map((w) => ({ s: toMinutes(w.start_time), e: toMinutes(w.end_time) }))
      .filter((w) => w.s !== null && w.e !== null)
      .map((w) => ({ s: w.s, e: w.e === 1439 ? 1440 : w.e }))
      .sort((a, b) => a.s - b.s)
      .reduce((acc, w) => { const last = acc[acc.length - 1]; if (last && w.s <= last.e) last.e = Math.max(last.e, w.e); else acc.push({ ...w }); return acc; }, [])
      .map((w) => ({ start_time: minutesLabel(w.s), end_time: w.e === 1440 ? '23:59' : minutesLabel(w.e) }));
    for (const w of blocks) {
      // the regular grid (shown as taken when held or past) ...
      for (const mins of windowStarts(w)) allSlotSet.add(minutesLabel(mins));
      // ... held sessions themselves ...
      const ws = toMinutes(w.start_time); const we = toMinutes(w.end_time);
      for (const t of taken) if (t >= ws && t < we) allSlotSet.add(minutesLabel(t));
      // ... and the times that are really free around them.
      for (const mins of freeStartsInWindow(w, taken)) {
        const label = minutesLabel(mins);
        allSlotSet.add(label);
        // Same-day times need enough time left for payment before they start.
        if (phLocalInstant(dateStr, Math.floor(mins / 60), mins % 60).getTime() >= now.getTime() + BOOKING_LEAD_MINUTES * 60000) slotSet.add(label);
      }
    }

    const slots = [...slotSet].sort();
    const allSlots = [...allSlotSet].sort();
    const hours = dayWindows
      .map((w) => ({ s: toMinutes(w.start_time), e: toMinutes(w.end_time) }))
      .filter((w) => w.s !== null && w.e !== null)
      .map((w) => ({ s: w.s, e: w.e === 1439 ? 1440 : w.e }))
      .sort((a, b) => a.s - b.s)
      // back-to-back windows read as one block: 9-10 + 10-11 -> 9:00-11:00
      .reduce((acc, w) => { const last = acc[acc.length - 1]; if (last && w.s <= last.e) last.e = Math.max(last.e, w.e); else acc.push({ ...w }); return acc; }, [])
      .map((w) => ({ start: minutesLabel(w.s), end: minutesLabel(w.e) }));
    // all_slots is every hour in the window whether or not it's actually
    // bookable, so the resident calendar can show taken/past hours in red
    // instead of just omitting them -- slots (the free subset) is unchanged
    // for anything already relying on it.
    result[dateStr] = { available: slots.length > 0, slots, all_slots: allSlots, hours, customized: !!dateOverrides };
  }

  return result;
}

// A resident only counts as this psychologist's client once they've actually
// had a booking together that wasn't cancelled/declined -- matches the same
// "qualifying booking" filter used for slot-taken checks above.
async function getClientResidentIds(psychologistId) {
  // "Client" means the psychologist has actually accepted a request from them --
  // a still-pending request (or one that was cancelled/declined) doesn't count yet.
  const { data, error } = await supabase
    .from('Booking')
    .select('resident_id')
    .eq('psychologist_id', psychologistId)
    .eq('status', 'confirmed');
  if (error) return { error };
  return { ids: [...new Set((data || []).map((b) => b.resident_id))] };
}

// My Clients workspace (client list, profile, timeline, private progress notes,
// follow-ups) lives in clientWorkspace.js -- same /psychologists/me/clients path.
require('./clientWorkspace').createClientWorkspace({
  supabase, app, requireAuth, requireRole, getOwnPsychologistId, optionalConsentsOf, isOnline,
  sendNotifications: (rows) => sendNotifications(rows), // defined further down; called at request time
  phDate: (d) => engYmd(d),
});

// GET /psychologists/me/clients/:residentId/wellness — mood + wellness-check
// history for one client, gated on that resident actually being this
// psychologist's client (see getClientResidentIds above).
app.get('/psychologists/me/clients/:residentId/wellness', requireAuth, requireRole('psychologist'), async (req, res) => {
  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const residentId = Number(req.params.residentId);
  const { ids: residentIds, error: idsError } = await getClientResidentIds(psychologistId);
  if (idsError) return res.status(500).json({ error: idsError.message });
  if (!residentIds.includes(residentId)) {
    return res.status(403).json({ error: 'This resident is not one of your clients' });
  }

  // Mood check-ins and assessment results are shown only if the resident turned
  // on "Share my wellness data with my psychologists" in Privacy Settings.
  const { data: residentConsent } = await supabase.from('User_Consent').select('*').eq('user_id', residentId).maybeSingle();
  const sharing = optionalConsentsOf(residentConsent);
  const wellnessShared = sharing === null ? true : sharing.share_wellness;

  const { data: moodEntries, error: moodError } = await supabase
    .from('Mood_Entry')
    .select('mood_level, mood_label, entry_date')
    .eq('user_id', residentId)
    .order('entry_date', { ascending: false })
    .limit(30);
  if (moodError) return res.status(500).json({ error: moodError.message });

  const { data: assessments, error: assessmentError } = await supabase
    .from('Assessment_Result')
    .select('*')
    .eq('user_id', residentId)
    .order('created_at', { ascending: false })
    .limit(20);
  if (assessmentError) return res.status(500).json({ error: assessmentError.message });

  // Session history: this client's bookings specifically with this
  // psychologist -- the "View Session History" half of Client Management.
  const { data: sessions, error: sessionsError } = await supabase
    .from('Booking')
    .select('booking_id, schedule, status')
    .eq('resident_id', residentId)
    .eq('psychologist_id', psychologistId)
    .order('schedule', { ascending: false });
  if (sessionsError) return res.status(500).json({ error: sessionsError.message });

  const { data: residentUser, error: residentError } = await supabase
    .from('User')
    .select('user_id, name')
    .eq('user_id', residentId)
    .single();
  if (residentError || !residentUser) return res.status(404).json({ error: 'Resident not found' });

  const now = new Date();
  const hasUpcoming = sessions.some(
    (s) => new Date(s.schedule) >= now && s.status !== 'cancelled' && s.status !== 'declined'
  );

  res.json({
    client: {
      user_id: residentUser.user_id,
      name: residentUser.name,
      total_sessions: sessions.length,
      last_session: sessions[0]?.schedule || null,
      is_active: hasUpcoming,
    },
    wellness_shared: wellnessShared,
    mood_entries: wellnessShared ? moodEntries : [],
    assessments: wellnessShared ? assessments : [],
    sessions,
  });
});

// ---------------------------------------------------------------------------
// Psychologist credentials & license verification (Psychologist > Profile and
// Admin > Verification). See db/psychologist_verification.sql.
//
// Psychologist.is_verified stays the single gate every verified-only feature
// checks. verification_status is the state of the LATEST credential
// submission. Regulated credentials (license number / expiry / credentials and
// every credential document) only ever change through a submission an admin
// reviews:
//   - edits go to pending_credentials, uploads start as 'draft' documents;
//   - "Submit for verification" snapshots them into
//     Psychologist_Credential_Submission and moves the status to pending;
//   - for an ALREADY verified psychologist the approved values stay live (and
//     is_verified stays true) until an admin approves the update -- denying it
//     keeps the old approval unless the admin explicitly revokes it.
// Every admin decision needs confirm:true, is conditional on the current
// status (so double-clicks / two admins can't race), is logged, and notifies
// the psychologist through the existing Notification table.
// ---------------------------------------------------------------------------
const VERIFICATION_STATUSES = ['not_submitted', 'pending', 'info_requested', 'approved', 'denied'];
const DOCUMENT_TYPES = ['prc_id_front', 'prc_id_back', 'certificate_of_registration', 'diploma', 'certificate', 'other'];
const PRC_ID_TYPES = ['prc_id_front', 'prc_license']; // prc_license = legacy uploads
const MIN_REASON_LENGTH = 10;
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const MAX_ACTIVE_DOCUMENTS = 20;
const LICENSE_NO_RE = /^[A-Za-z0-9-]{4,20}$/;

const uploadDocument = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1 } });

// Type is decided by the file's actual bytes, not by the client-supplied
// mimetype or extension (both trivially spoofed), and the extension must agree.
function sniffDocumentType(buffer, originalName) {
  const ext = (String(originalName).match(/\.([a-zA-Z0-9]+)$/)?.[1] || '').toLowerCase();
  if (!buffer || buffer.length < 8) return null;
  if (buffer.slice(0, 5).toString('latin1') === '%PDF-') return ext === 'pdf' ? { mime: 'application/pdf', ext: 'pdf' } : null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return ['jpg', 'jpeg'].includes(ext) ? { mime: 'image/jpeg', ext: 'jpg' } : null;
  if (buffer.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return ext === 'png' ? { mime: 'image/png', ext: 'png' } : null;
  return null;
}

// multer's own errors (file too large, etc.) as JSON instead of an HTML 500.
function handleDocumentUpload(req, res, next) {
  uploadDocument.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Files must be 10 MB or smaller.' });
    return res.status(400).json({ error: err.message || 'Upload failed.' });
  });
}

function verificationMigrationError(error) {
  return /verification_status|pending_credentials|professional_title|Psychologist_Document|Psychologist_Verification_Event|Psychologist_Credential_Submission|license_expiry/i.test(error?.message || '')
    ? 'The verification migration has not been run yet (db/psychologist_verification.sql).'
    : error?.message;
}

// Back-compat for rows read before the migration ran: derive from is_verified.
function verificationStatusOf(p) {
  if (p.verification_status) return p.verification_status;
  return p.is_verified ? 'approved' : 'pending';
}

async function logVerificationEvent(psychologistId, action, note, actorUserId) {
  const { error } = await supabase.from('Psychologist_Verification_Event').insert([{
    psychologist_id: psychologistId,
    action,
    note: note || null,
    actor_user_id: actorUserId || null,
  }]);
  if (error) console.error('[verification] could not log event:', error.message);
}

async function notifyUser(userId, title, body, link) {
  const { error } = await sendNotifications([{
    user_id: userId, type: 'system', title, body, link: link || null, read: false,
  }]);
  if (error) console.error('[verification] could not notify:', error.message);
}

async function notifyAdmins(title, body) {
  const { data: admins } = await supabase.from('User').select('user_id').eq('role', 'admin');
  if (!admins?.length) return;
  const { error } = await sendNotifications(admins.map((a) => ({
    user_id: a.user_id, type: 'system', title, body, link: '/admin/psychologists?tab=verification&status=pending', read: false,
  })));
  if (error) console.error('[verification] could not notify admins:', error.message);
}

async function signDocuments(documents) {
  return Promise.all((documents || []).map(async (d) => {
    const { data } = await supabase.storage.from('psychologist-documents').createSignedUrl(d.file_path, 600);
    return {
      document_id: d.document_id,
      doc_type: d.doc_type,
      file_name: d.file_name,
      mime_type: d.mime_type,
      size_bytes: d.size_bytes,
      uploaded_at: d.uploaded_at,
      status: d.status || 'submitted',
      replaces_document_id: d.replaces_document_id || null,
      submission_id: d.submission_id || null,
      url: data?.signedUrl || null,
    };
  }));
}

function photoUrlOf(path) {
  return path ? supabase.storage.from('psychologist-photos').getPublicUrl(path).data.publicUrl : null;
}

function approvedCredentialsOf(p) {
  return { license_no: p.license_no || null, license_expiry: p.license_expiry || null, credentials: p.credentials || null };
}

// What the psychologist is currently proposing (pending edits over approved values).
function effectiveCredentialsOf(p) {
  return { ...approvedCredentialsOf(p), ...(p.pending_credentials || {}) };
}

function sameCredentials(a, b) {
  return (a.license_no || null) === (b.license_no || null)
    && (a.license_expiry || null) === (b.license_expiry || null)
    && (a.credentials || null) === (b.credentials || null);
}

// "Active" documents = the current set (not replaced, not rejected).
function activeDocuments(docs) {
  return (docs || []).filter((d) => !['superseded', 'rejected'].includes(d.status));
}

function submissionRequirements(p, docs) {
  const eff = effectiveCredentialsOf(p);
  const active = activeDocuments(docs);
  const missing = [];
  if (!eff.license_no) missing.push('PRC license number');
  if (!active.some((d) => PRC_ID_TYPES.includes(d.doc_type))) missing.push('PRC ID (front)');
  return missing;
}

function hasUnsubmittedChanges(p, docs) {
  return (docs || []).some((d) => d.status === 'draft')
    || (p.pending_credentials && !sameCredentials(effectiveCredentialsOf(p), approvedCredentialsOf(p)));
}

// "Under review" = an admin has an open pending submission to look at.
// Applications that predate submissions (status pending, no rows) are NOT
// locked, so those psychologists can still add documents and submit.
async function isUnderReview(p) {
  if (verificationStatusOf(p) !== 'pending') return false;
  const { count } = await supabase
    .from('Psychologist_Credential_Submission')
    .select('submission_id', { count: 'exact', head: true })
    .eq('psychologist_id', p.psychologist_id)
    .eq('status', 'pending');
  return (count || 0) > 0;
}

async function loadOwnPsychologist(userId) {
  return supabase.from('Psychologist').select('*').eq('user_id', userId).maybeSingle();
}

// GET /admin/psychologists?status=not_submitted|pending|info_requested|approved|denied|verified|all
// (default: pending). 'verified' is kept as an alias of is_verified for existing callers.
app.get('/admin/psychologists', requireAuth, requireRole('admin'), async (req, res) => {
  const status = req.query.status || 'pending';

  const runQuery = (withVerification) => {
    let query = supabase
      .from('Psychologist')
      .select(withVerification
        ? 'psychologist_id, user_id, license_no, credentials, professional_title, specialties, session_price, is_verified, is_available, profile_photo_url, verification_status, verification_note, verification_decided_at, verification_submitted_at, pending_credentials, User(name, email, status, created_at), Psychologist_Document(document_id, status)'
        : 'psychologist_id, user_id, license_no, credentials, specialties, session_price, is_verified, is_available, profile_photo_url, User(name, email, status, created_at)');

    if (status === 'verified') query = query.eq('is_verified', true);
    else if (!withVerification) {
      if (status === 'pending') query = query.eq('is_verified', false);
      if (status === 'approved') query = query.eq('is_verified', true);
    } else if (VERIFICATION_STATUSES.includes(status)) {
      query = query.eq('verification_status', status);
    }
    return query;
  };

  let { data, error } = await runQuery(true);
  // Before the migration runs, keep the original behaviour working.
  if (error && verificationMigrationError(error) !== error.message) {
    ({ data, error } = await runQuery(false));
  }
  if (error) return res.status(500).json({ error: error.message });

  res.json((data || []).map((p) => {
    const st = verificationStatusOf(p);
    return {
      ...p,
      verification_status: st,
      is_update: Boolean(p.is_verified && (st === 'pending' || st === 'info_requested')),
      profile_photo_url: photoUrlOf(p.profile_photo_url),
      document_count: activeDocuments(p.Psychologist_Document).length,
      pending_credentials: undefined,
      Psychologist_Document: undefined,
    };
  }).sort((a, b) => new Date(b.verification_submitted_at || b.User?.created_at || 0) - new Date(a.verification_submitted_at || a.User?.created_at || 0)));
});

// GET /admin/psychologists/:id/application — everything the psychologist
// actually submitted (no derived or placeholder values), the approved vs newly
// submitted credentials side by side, every document as a 10-minute signed
// URL, and the full submission + decision history.
app.get('/admin/psychologists/:id/application', requireAuth, requireRole('admin'), async (req, res) => {
  const { data: p, error } = await supabase
    .from('Psychologist')
    .select('*, User(user_id, name, email, status, created_at, Barangay(name, city))')
    .eq('psychologist_id', req.params.id)
    .maybeSingle();
  if (error) return res.status(500).json({ error: verificationMigrationError(error) });
  if (!p) return res.status(404).json({ error: 'Psychologist not found' });

  const [docsRes, eventsRes, subsRes] = await Promise.all([
    supabase.from('Psychologist_Document').select('*').eq('psychologist_id', p.psychologist_id).order('uploaded_at', { ascending: false }),
    supabase.from('Psychologist_Verification_Event').select('*').eq('psychologist_id', p.psychologist_id).order('created_at', { ascending: false }),
    supabase.from('Psychologist_Credential_Submission').select('*').eq('psychologist_id', p.psychologist_id).order('submitted_at', { ascending: false }),
  ]);
  for (const r of [docsRes, eventsRes, subsRes]) {
    if (r.error) return res.status(500).json({ error: verificationMigrationError(r.error) });
  }

  // Actor ids are plain columns (no FK), so resolve names in one lookup.
  const actorIds = [...new Set([
    p.verification_decided_by,
    ...(eventsRes.data || []).map((e) => e.actor_user_id),
    ...(subsRes.data || []).map((s) => s.decided_by),
  ].filter(Boolean))];
  const actorNames = {};
  if (actorIds.length) {
    const { data: actors } = await supabase.from('User').select('user_id, name').in('user_id', actorIds);
    (actors || []).forEach((a) => { actorNames[a.user_id] = a.name; });
  }

  const status = verificationStatusOf(p);
  const latest = (subsRes.data || [])[0] || null;
  const documents = await signDocuments(docsRes.data);

  res.json({
    psychologist_id: p.psychologist_id,
    personal: {
      name: p.User?.name || null,
      email: p.User?.email || null,
      contact_number: p.contact_number || null,
      barangay: p.User?.Barangay ? [p.User.Barangay.name, p.User.Barangay.city].filter(Boolean).join(', ') : null,
      profile_photo_url: photoUrlOf(p.profile_photo_url),
      account_status: p.User?.status || null,
      registered_at: p.User?.created_at || null,
    },
    professional: {
      license_no: p.license_no,
      license_expiry: p.license_expiry || null,
      credentials: p.credentials,
      professional_title: p.professional_title || null,
      specialties: p.specialties || [],
      expertise: p.expertise || [],
      years_experience: p.years_experience ?? null,
      languages: p.languages || [],
      education: p.education || null,
      bio: p.bio || null,
      consultation_types: p.consultation_types || [],
      session_duration_minutes: p.session_duration_minutes ?? null,
      services: p.services || [],
      session_price: p.session_price ?? null,
    },
    verification: {
      status,
      is_verified: p.is_verified,
      is_update: Boolean(p.is_verified && (status === 'pending' || status === 'info_requested')),
      note: p.verification_note || null,
      decided_at: p.verification_decided_at || null,
      decided_by_name: actorNames[p.verification_decided_by] || null,
      submitted_at: p.verification_submitted_at || latest?.submitted_at || null,
      previous_status: latest?.previous?.status || null,
      response: latest?.response || p.info_response || null,
    },
    // Approved values (live) vs what the latest open submission proposes.
    comparison: latest && ['pending', 'info_requested'].includes(latest.status) ? {
      kind: latest.kind,
      approved: latest.previous?.approved || approvedCredentialsOf(p),
      submitted: { license_no: latest.license_no, license_expiry: latest.license_expiry, credentials: latest.credentials },
      approved_document_ids: latest.previous?.document_ids || [],
      submitted_document_ids: latest.document_ids || [],
    } : null,
    documents,
    submissions: (subsRes.data || []).map((s) => ({
      submission_id: s.submission_id,
      kind: s.kind,
      status: s.status,
      license_no: s.license_no,
      license_expiry: s.license_expiry,
      credentials: s.credentials,
      response: s.response,
      decision_note: s.decision_note,
      submitted_at: s.submitted_at,
      decided_at: s.decided_at,
      decided_by_name: actorNames[s.decided_by] || null,
      document_count: (s.document_ids || []).length,
    })),
    history: (eventsRes.data || []).map((e) => ({
      event_id: e.event_id,
      action: e.action,
      note: e.note,
      actor_name: actorNames[e.actor_user_id] || null,
      created_at: e.created_at,
    })),
  });
});

// Shared start of every admin decision: confirmation, current row, status
// guard, and the latest open submission (absent for applications that predate
// the submission table -- those are still decidable).
async function loadDecisionContext(req, res, fromStatuses) {
  if (req.body?.confirm !== true) {
    res.status(400).json({ error: 'This decision must be explicitly confirmed.' });
    return null;
  }
  const { data: p, error } = await supabase.from('Psychologist').select('*').eq('psychologist_id', req.params.id).maybeSingle();
  if (error) { res.status(500).json({ error: verificationMigrationError(error) }); return null; }
  if (!p) { res.status(404).json({ error: 'Psychologist not found' }); return null; }
  const status = verificationStatusOf(p);
  if (!fromStatuses.includes(status)) {
    res.status(409).json({ error: `This application is ${status.replace('_', ' ')}, so it can't be changed that way.` });
    return null;
  }
  const { data: subs, error: subError } = await supabase
    .from('Psychologist_Credential_Submission')
    .select('*')
    .eq('psychologist_id', p.psychologist_id)
    .in('status', ['pending', 'info_requested'])
    .order('submitted_at', { ascending: false })
    .limit(1);
  if (subError) { res.status(500).json({ error: verificationMigrationError(subError) }); return null; }
  return { p, status, submission: subs?.[0] || null };
}

// Conditional on the status we read, so a concurrent decision can't be overwritten.
async function updatePsychologistIfStatus(p, status, updates) {
  const { data, error } = await supabase
    .from('Psychologist')
    .update(updates)
    .eq('psychologist_id', p.psychologist_id)
    .eq('verification_status', status)
    .select('psychologist_id, verification_status, verification_note, verification_decided_at, is_verified');
  if (error) return { error: verificationMigrationError(error) };
  if (!data || data.length === 0) return { conflict: true };
  return { row: data[0] };
}

async function closeSubmission(submission, status, note, adminId) {
  if (!submission) return;
  await supabase.from('Psychologist_Credential_Submission')
    .update({ status, decision_note: note || null, decided_at: new Date().toISOString(), decided_by: adminId })
    .eq('submission_id', submission.submission_id);
}

// POST /admin/psychologists/:id/verify — body: { confirm: true }. Approves a
// PENDING submission (never one still waiting on requested info): applies the
// submitted credentials, marks its documents verified (and the ones they
// replace superseded), and sets is_verified.
app.post('/admin/psychologists/:id/verify', requireAuth, requireRole('admin'), async (req, res) => {
  const ctx = await loadDecisionContext(req, res, ['pending']);
  if (!ctx) return;
  const { p, status, submission } = ctx;
  const wasVerified = Boolean(p.is_verified);
  const now = new Date().toISOString();

  const updates = {
    verification_status: 'approved',
    verification_note: null,
    verification_decided_at: now,
    verification_decided_by: req.user.user_id,
    pending_credentials: null,
    is_verified: true,
  };
  if (!wasVerified) updates.is_available = true;
  if (submission) {
    updates.license_no = submission.license_no || p.license_no;
    updates.license_expiry = submission.license_expiry || null;
    updates.credentials = submission.credentials || p.credentials;
  }

  const result = await updatePsychologistIfStatus(p, status, updates);
  if (result.error) return res.status(500).json({ error: result.error });
  if (result.conflict) return res.status(409).json({ error: 'This application changed while you were reviewing it. Reload and try again.' });

  if (submission) {
    await closeSubmission(submission, 'approved', null, req.user.user_id);
    const ids = submission.document_ids || [];
    if (ids.length) {
      const { data: approvedDocs } = await supabase.from('Psychologist_Document')
        .update({ status: 'verified' }).in('document_id', ids).in('status', ['submitted', 'draft'])
        .select('replaces_document_id');
      const replaced = (approvedDocs || []).map((d) => d.replaces_document_id).filter(Boolean);
      if (replaced.length) {
        await supabase.from('Psychologist_Document').update({ status: 'superseded' }).in('document_id', replaced);
      }
    }
  }

  await logVerificationEvent(p.psychologist_id, wasVerified ? 'update_approved' : 'approved', null, req.user.user_id);
  await notifyUser(p.user_id,
    wasVerified ? 'Credential update approved' : 'Verification approved',
    wasVerified
      ? 'Your updated professional credentials have been reviewed and approved.'
      : 'Your professional credentials have been approved. Your profile is now verified and visible to residents.',
    '/psychologist/profile');
  res.json(result.row);
});

// POST /admin/psychologists/:id/reject — body: { confirm: true, reason, revoke? }.
// Denies the open submission with a required reason. For an already verified
// psychologist this only rejects the UPDATE (previous approval stays) unless
// revoke:true, which also removes verified status. Never-verified psychologists
// stay unverified. The account can still log in to read the decision.
app.post('/admin/psychologists/:id/reject', requireAuth, requireRole('admin'), async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < MIN_REASON_LENGTH) {
    return res.status(400).json({ error: `A reason for denial is required (at least ${MIN_REASON_LENGTH} characters).` });
  }
  const ctx = await loadDecisionContext(req, res, ['pending', 'info_requested']);
  if (!ctx) return;
  const { p, status, submission } = ctx;
  const keepApproval = Boolean(p.is_verified) && req.body.revoke !== true;
  const now = new Date().toISOString();

  const updates = {
    verification_note: reason,
    verification_decided_at: now,
    verification_decided_by: req.user.user_id,
    pending_credentials: null,
  };
  if (keepApproval) {
    updates.verification_status = 'approved';
  } else {
    updates.verification_status = 'denied';
    updates.is_verified = false;
    updates.is_available = false;
  }

  const result = await updatePsychologistIfStatus(p, status, updates);
  if (result.error) return res.status(500).json({ error: result.error });
  if (result.conflict) return res.status(409).json({ error: 'This application changed while you were reviewing it. Reload and try again.' });

  await closeSubmission(submission, 'denied', reason, req.user.user_id);
  if (submission?.document_ids?.length) {
    // Only the new (unapproved) documents are rejected; previously verified
    // ones stay verified when the old approval is kept.
    await supabase.from('Psychologist_Document')
      .update({ status: 'rejected' }).in('document_id', submission.document_ids).in('status', ['submitted', 'draft']);
  }

  let action = 'denied';
  let title = 'Verification denied';
  let body = `Your professional credentials were not approved. Reason: ${reason}`;
  if (keepApproval) {
    action = 'update_denied';
    title = 'Credential update not approved';
    body = `Your credential update was not approved, so your previously verified credentials remain in effect. Reason: ${reason}`;
  } else if (p.is_verified) {
    action = 'verification_revoked';
    title = 'Verification revoked';
    body = `Your verified status has been removed after reviewing your updated credentials. Reason: ${reason}`;
  }
  await logVerificationEvent(p.psychologist_id, action, reason, req.user.user_id);
  await notifyUser(p.user_id, title, body, '/psychologist/profile');
  res.json(result.row);
});

// POST /admin/psychologists/:id/request-info — body: { confirm: true, note }.
// Sends a pending submission back for missing / corrected information. Verified
// status (if any) is unchanged; it returns to pending once they resubmit.
app.post('/admin/psychologists/:id/request-info', requireAuth, requireRole('admin'), async (req, res) => {
  const note = String(req.body?.note || '').trim();
  if (note.length < MIN_REASON_LENGTH) {
    return res.status(400).json({ error: `Describe the missing information (at least ${MIN_REASON_LENGTH} characters).` });
  }
  const ctx = await loadDecisionContext(req, res, ['pending']);
  if (!ctx) return;
  const { p, status, submission } = ctx;

  const result = await updatePsychologistIfStatus(p, status, {
    verification_status: 'info_requested',
    verification_note: note,
    verification_decided_at: new Date().toISOString(),
    verification_decided_by: req.user.user_id,
  });
  if (result.error) return res.status(500).json({ error: result.error });
  if (result.conflict) return res.status(409).json({ error: 'This application changed while you were reviewing it. Reload and try again.' });

  await closeSubmission(submission, 'info_requested', note, req.user.user_id);
  await logVerificationEvent(p.psychologist_id, 'info_requested', note, req.user.user_id);
  await notifyUser(p.user_id, 'Additional information required',
    `An admin needs more information to verify your credentials: ${note}`, '/psychologist/profile');
  res.json(result.row);
});

// GET /admin/psychologists/:id/documents/:documentId/url — fresh signed URL
// (the ones in the application payload expire after 10 minutes).
app.get('/admin/psychologists/:id/documents/:documentId/url', requireAuth, requireRole('admin'), async (req, res) => {
  const { data: doc, error } = await supabase
    .from('Psychologist_Document')
    .select('file_path')
    .eq('document_id', req.params.documentId)
    .eq('psychologist_id', req.params.id)
    .maybeSingle();
  if (error) return res.status(500).json({ error: verificationMigrationError(error) });
  if (!doc) return res.status(404).json({ error: 'Document not found' });
  const { data, error: signError } = await supabase.storage.from('psychologist-documents').createSignedUrl(doc.file_path, 600);
  if (signError) return res.status(500).json({ error: signError.message });
  res.json({ url: data.signedUrl });
});

// GET /psychologists/me/verification — the psychologist's own credentials:
// approved vs pending values, documents (with their review status), what's
// still missing, the admin's latest message and the submission history.
// Admin identities are not exposed.
app.get('/psychologists/me/verification', requireAuth, requireRole('psychologist'), async (req, res) => {
  const { data: p, error } = await loadOwnPsychologist(req.user.user_id);
  if (error) return res.status(500).json({ error: verificationMigrationError(error) });
  if (!p) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const [docsRes, eventsRes, subsRes] = await Promise.all([
    supabase.from('Psychologist_Document').select('*').eq('psychologist_id', p.psychologist_id).order('uploaded_at', { ascending: false }),
    supabase.from('Psychologist_Verification_Event').select('action, note, created_at').eq('psychologist_id', p.psychologist_id).order('created_at', { ascending: false }),
    supabase.from('Psychologist_Credential_Submission').select('submission_id, kind, status, decision_note, response, submitted_at, decided_at').eq('psychologist_id', p.psychologist_id).order('submitted_at', { ascending: false }),
  ]);
  for (const r of [docsRes, eventsRes, subsRes]) {
    if (r.error) return res.status(500).json({ error: verificationMigrationError(r.error) });
  }

  const status = verificationStatusOf(p);
  const missing = submissionRequirements(p, docsRes.data);
  const unsubmitted = hasUnsubmittedChanges(p, docsRes.data);
  // A verified psychologist only needs to submit when something changed; an
  // unverified one can submit (or resubmit) whenever the requirements are met.
  const underReview = status === 'pending' && (subsRes.data || []).some((s) => s.status === 'pending');
  const canSubmit = missing.length === 0 && !underReview
    && (p.is_verified ? unsubmitted || status === 'info_requested' : true);

  res.json({
    status,
    is_verified: p.is_verified,
    note: p.verification_note || null,
    decided_at: p.verification_decided_at || null,
    submitted_at: p.verification_submitted_at || null,
    approved: approvedCredentialsOf(p),
    pending_credentials: p.pending_credentials || null,
    effective: effectiveCredentialsOf(p),
    documents: await signDocuments(docsRes.data),
    missing_requirements: missing,
    has_unsubmitted_changes: unsubmitted,
    can_submit: canSubmit,
    under_review: underReview,
    submissions: subsRes.data || [],
    history: eventsRes.data || [],
  });
});

// PATCH /psychologists/me/credentials — body: { license_no?, license_expiry?, credentials? }.
// Regulated fields never change the approved record directly: they're held in
// pending_credentials until submitted (and, for a verified psychologist, until
// an admin approves them).
app.patch('/psychologists/me/credentials', requireAuth, requireRole('psychologist'), async (req, res) => {
  const { data: p, error } = await loadOwnPsychologist(req.user.user_id);
  if (error) return res.status(500).json({ error: verificationMigrationError(error) });
  if (!p) return res.status(404).json({ error: 'No psychologist profile found for this account' });
  if (await isUnderReview(p)) {
    return res.status(409).json({ error: 'Your credentials are under review. You can change them after the admin responds.' });
  }

  const next = effectiveCredentialsOf(p);
  if (req.body.license_no !== undefined) {
    const v = String(req.body.license_no).trim();
    if (!LICENSE_NO_RE.test(v)) return res.status(400).json({ error: 'Enter a valid PRC license number (4-20 letters, digits or dashes).' });
    next.license_no = v;
  }
  if (req.body.license_expiry !== undefined) {
    const v = req.body.license_expiry ? String(req.body.license_expiry) : null;
    if (v && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)))) {
      return res.status(400).json({ error: 'Enter a valid license expiry date.' });
    }
    next.license_expiry = v;
  }
  if (req.body.credentials !== undefined) {
    const v = String(req.body.credentials).trim();
    if (!v || v.length > 150) return res.status(400).json({ error: 'Credentials are required (up to 150 characters).' });
    next.credentials = v;
  }

  const pending = sameCredentials(next, approvedCredentialsOf(p)) ? null : next;
  const { error: updateError } = await supabase
    .from('Psychologist').update({ pending_credentials: pending }).eq('psychologist_id', p.psychologist_id);
  if (updateError) return res.status(500).json({ error: verificationMigrationError(updateError) });

  if (pending) {
    await logVerificationEvent(p.psychologist_id, 'credentials_changed',
      `License ${pending.license_no || '—'}${pending.license_expiry ? `, expires ${pending.license_expiry}` : ''}; ${pending.credentials || ''}`,
      req.user.user_id);
  }
  res.json({ approved: approvedCredentialsOf(p), pending_credentials: pending, effective: next });
});

// POST /psychologists/me/documents — multipart: file, doc_type, replaces_document_id?.
// PDF / JPG / PNG up to 10 MB, checked by content. New uploads are drafts --
// never verified until an admin approves the submission they're part of.
app.post('/psychologists/me/documents', requireAuth, requireRole('psychologist'), handleDocumentUpload, async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'A file is required' });
  const sniffed = sniffDocumentType(req.file.buffer, req.file.originalname);
  if (!sniffed) return res.status(400).json({ error: 'Upload a PDF, JPG, JPEG or PNG file (the file contents must match its extension).' });
  if (!DOCUMENT_TYPES.includes(req.body.doc_type)) return res.status(400).json({ error: 'Choose a document type.' });
  const docType = req.body.doc_type;

  const { data: p, error: findError } = await loadOwnPsychologist(req.user.user_id);
  if (findError) return res.status(500).json({ error: verificationMigrationError(findError) });
  if (!p) return res.status(404).json({ error: 'No psychologist profile found for this account' });
  if (await isUnderReview(p)) {
    return res.status(409).json({ error: 'Your documents are under review. You can add or replace documents after the admin responds.' });
  }

  const { data: existing, error: docsError } = await supabase
    .from('Psychologist_Document').select('document_id, status, file_path, replaces_document_id').eq('psychologist_id', p.psychologist_id);
  if (docsError) return res.status(500).json({ error: verificationMigrationError(docsError) });
  if (activeDocuments(existing).length >= MAX_ACTIVE_DOCUMENTS) {
    return res.status(400).json({ error: `You can keep up to ${MAX_ACTIVE_DOCUMENTS} documents. Remove a draft first.` });
  }

  let replaces = null;
  if (req.body.replaces_document_id) {
    replaces = (existing || []).find((d) => String(d.document_id) === String(req.body.replaces_document_id));
    if (!replaces) return res.status(404).json({ error: 'The document you are replacing was not found.' });
    if (replaces.status === 'superseded') return res.status(409).json({ error: 'That document was already replaced.' });
  }

  const filePath = `${p.psychologist_id}/${Date.now()}-${docType}.${sniffed.ext}`;
  const { error: uploadError } = await supabase.storage
    .from('psychologist-documents')
    .upload(filePath, req.file.buffer, { contentType: sniffed.mime });
  if (uploadError) return res.status(500).json({ error: uploadError.message });

  // Replacing a draft simply swaps it out; replacing a submitted/verified/
  // rejected document keeps the original until an admin approves the new one.
  let replacesId = null;
  if (replaces?.status === 'draft') replacesId = replaces.replaces_document_id || null; // inherit what the draft was replacing
  else if (replaces && replaces.status !== 'rejected') replacesId = replaces.document_id;

  const { data, error } = await supabase
    .from('Psychologist_Document')
    .insert([{
      psychologist_id: p.psychologist_id,
      doc_type: docType,
      file_path: filePath,
      file_name: req.file.originalname.replace(/[^\w.\- ()]/g, '_').slice(0, 200),
      mime_type: sniffed.mime,
      size_bytes: req.file.size,
      status: 'draft',
      replaces_document_id: replacesId,
    }])
    .select();
  if (error) {
    await supabase.storage.from('psychologist-documents').remove([filePath]).catch(() => {});
    return res.status(500).json({ error: verificationMigrationError(error) });
  }

  if (replaces?.status === 'draft') {
    await supabase.from('Psychologist_Document').delete().eq('document_id', replaces.document_id);
    await supabase.storage.from('psychologist-documents').remove([replaces.file_path]).catch(() => {});
  }

  await logVerificationEvent(p.psychologist_id, 'document_uploaded', `${docType}: ${data[0].file_name}`, req.user.user_id);
  const [signed] = await signDocuments(data);
  res.status(201).json(signed);
});

// DELETE /psychologists/me/documents/:id — only drafts (never-submitted
// uploads) can be removed; anything an admin has seen is kept for the record
// and can only be replaced.
app.delete('/psychologists/me/documents/:id', requireAuth, requireRole('psychologist'), async (req, res) => {
  const { data: p, error: findError } = await loadOwnPsychologist(req.user.user_id);
  if (findError) return res.status(500).json({ error: verificationMigrationError(findError) });
  if (!p) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data: doc, error } = await supabase
    .from('Psychologist_Document').select('document_id, status, file_path, file_name')
    .eq('document_id', req.params.id).eq('psychologist_id', p.psychologist_id).maybeSingle();
  if (error) return res.status(500).json({ error: verificationMigrationError(error) });
  if (!doc) return res.status(404).json({ error: 'Document not found' });
  if (doc.status !== 'draft') {
    return res.status(409).json({ error: 'Submitted documents are kept on record. Upload a replacement instead.' });
  }

  const { error: delError } = await supabase.from('Psychologist_Document').delete().eq('document_id', doc.document_id);
  if (delError) return res.status(500).json({ error: delError.message });
  await supabase.storage.from('psychologist-documents').remove([doc.file_path]).catch(() => {});
  await logVerificationEvent(p.psychologist_id, 'document_removed', doc.file_name, req.user.user_id);
  res.json({ removed: true });
});

// POST /psychologists/me/verification/submit — body: { confirm: true, response? }.
// Snapshots the current credentials + documents into a new submission and
// moves the status to pending. Never approves anything by itself.
app.post('/psychologists/me/verification/submit', requireAuth, requireRole('psychologist'), async (req, res) => {
  if (req.body?.confirm !== true) return res.status(400).json({ error: 'Please confirm the submission.' });
  const response = req.body.response ? String(req.body.response).trim().slice(0, 1000) : null;

  const { data: p, error } = await loadOwnPsychologist(req.user.user_id);
  if (error) return res.status(500).json({ error: verificationMigrationError(error) });
  if (!p) return res.status(404).json({ error: 'No psychologist profile found for this account' });
  const status = verificationStatusOf(p);
  if (await isUnderReview(p)) return res.status(409).json({ error: 'Your credentials are already awaiting review.' });

  const { data: docs, error: docsError } = await supabase
    .from('Psychologist_Document').select('*').eq('psychologist_id', p.psychologist_id);
  if (docsError) return res.status(500).json({ error: verificationMigrationError(docsError) });

  const missing = submissionRequirements(p, docs);
  if (missing.length) return res.status(400).json({ error: `Before submitting, add: ${missing.join(', ')}.` });
  if (p.is_verified && status !== 'info_requested' && !hasUnsubmittedChanges(p, docs)) {
    return res.status(400).json({ error: 'There are no new credentials or documents to submit.' });
  }

  const { count: priorCount } = await supabase
    .from('Psychologist_Credential_Submission').select('submission_id', { count: 'exact', head: true }).eq('psychologist_id', p.psychologist_id);
  const kind = p.is_verified ? 'update' : (priorCount > 0 || status === 'info_requested' || status === 'denied' ? 'resubmission' : 'initial');

  const eff = effectiveCredentialsOf(p);
  const active = activeDocuments(docs);
  const verifiedIds = (docs || []).filter((d) => d.status === 'verified').map((d) => d.document_id);
  const now = new Date().toISOString();

  const { data: sub, error: subError } = await supabase
    .from('Psychologist_Credential_Submission')
    .insert([{
      psychologist_id: p.psychologist_id,
      kind,
      license_no: eff.license_no,
      license_expiry: eff.license_expiry,
      credentials: eff.credentials,
      document_ids: active.map((d) => d.document_id),
      previous: { status, approved: approvedCredentialsOf(p), document_ids: verifiedIds },
      response,
    }])
    .select()
    .single();
  if (subError) return res.status(500).json({ error: verificationMigrationError(subError) });

  const updates = {
    verification_status: 'pending',
    verification_submitted_at: now,
    info_response: response,
    info_responded_at: response ? now : null,
  };
  // Nothing approved to protect yet: the submitted values become the record
  // the admin reviews. A verified psychologist keeps their approved values.
  if (!p.is_verified) {
    updates.license_no = eff.license_no;
    updates.license_expiry = eff.license_expiry;
    updates.credentials = eff.credentials;
    updates.pending_credentials = null;
  }
  const { data: updated, error: updError } = await supabase
    .from('Psychologist').update(updates)
    .eq('psychologist_id', p.psychologist_id).eq('verification_status', status)
    .select('verification_status');
  if (updError || !updated?.length) {
    await supabase.from('Psychologist_Credential_Submission').delete().eq('submission_id', sub.submission_id);
    return res.status(updError ? 500 : 409).json({ error: updError ? verificationMigrationError(updError) : 'Your status changed. Reload and try again.' });
  }

  // Close any earlier open submission and attach the documents to this one.
  await supabase.from('Psychologist_Credential_Submission')
    .update({ status: 'superseded' })
    .eq('psychologist_id', p.psychologist_id).neq('submission_id', sub.submission_id).eq('status', 'pending');
  const draftIds = active.filter((d) => d.status === 'draft' || d.status === 'submitted').map((d) => d.document_id);
  if (draftIds.length) {
    await supabase.from('Psychologist_Document')
      .update({ status: 'submitted', submission_id: sub.submission_id }).in('document_id', draftIds);
  }

  const name = req.user.name || 'A psychologist';
  if (kind === 'update') {
    await logVerificationEvent(p.psychologist_id, 'update_submitted', response, req.user.user_id);
    await notifyUser(p.user_id, 'Updated credentials awaiting review',
      'Your updated credentials were submitted. Your current verified status stays active while an admin reviews them.', '/psychologist/profile');
    await notifyAdmins('Verified psychologist updated credentials', `${name} submitted updated license information or documents for review.`);
  } else if (kind === 'resubmission') {
    await logVerificationEvent(p.psychologist_id, status === 'info_requested' ? 'info_submitted' : 'resubmitted', response, req.user.user_id);
    await notifyUser(p.user_id, 'Documents submitted', 'Your documents were resubmitted and are awaiting admin review.', '/psychologist/profile');
    await notifyAdmins('Corrected documents resubmitted', `${name} resubmitted their credentials and is back in Pending Review.`);
  } else {
    await logVerificationEvent(p.psychologist_id, 'submitted', response, req.user.user_id);
    await notifyUser(p.user_id, 'Documents submitted', 'Your professional credentials were submitted and are awaiting admin review.', '/psychologist/profile');
    await notifyAdmins('New credential submission', `${name} submitted professional credentials for verification.`);
  }

  res.status(201).json({ status: 'pending', submission_id: sub.submission_id, kind });
});

// Use after requireAuth + requireRole('psychologist'): blocks verified-only
// actions for not-submitted / pending / info-requested / denied accounts.
async function requireVerifiedPsychologist(req, res, next) {
  const { data } = await supabase
    .from('Psychologist')
    .select('is_verified')
    .eq('user_id', req.user.user_id)
    .maybeSingle();
  if (!data?.is_verified) {
    return res.status(403).json({ error: 'Your license must be verified by an admin before you can do this.' });
  }
  next();
}

// GET /admin/users?search=&role=&status= — the account roster behind Manage
// Users: search by name/email, filter by role/status. Password is never selected.
app.get('/admin/users', requireAuth, requireRole('admin'), async (req, res) => {
  const { search, role, status } = req.query;

  let query = supabase
    .from('User')
    .select('user_id, name, email, role, barangay_id, status, created_at')
    .order('created_at', { ascending: false });

  if (role) query = query.eq('role', role);
  if (status) query = query.eq('status', status);
  if (search) query = query.or(`name.ilike.%${search}%,email.ilike.%${search}%`);

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// PATCH /admin/users/:id/status — general activate/suspend, distinct from the
// psychologist-application-only status change above. An admin can't act on
// their own account through this route (avoids accidentally locking themselves out).
app.patch('/admin/users/:id/status', requireAuth, requireRole('admin'), async (req, res) => {
  const { status } = req.body;
  if (!['active', 'suspended'].includes(status)) {
    return res.status(400).json({ error: "status must be 'active' or 'suspended'" });
  }
  if (Number(req.params.id) === req.user.user_id) {
    return res.status(400).json({ error: 'You cannot change the status of your own account' });
  }

  const { data, error } = await supabase
    .from('User')
    .update({ status })
    .eq('user_id', req.params.id)
    .select('user_id, name, email, role, status');

  if (error) return res.status(500).json({ error: error.message });
  if (!data || data.length === 0) return res.status(404).json({ error: 'User not found' });
  res.json(data[0]);
});

// PATCH /admin/users/:id/profile — lets an admin correct a name or reassign a
// barangay from the Manage Users/Residents/Psychologists tables' Edit action.
// Separate from /status above so the two concerns (who can log in vs. what
// their record says) stay independent edits.
app.patch('/admin/users/:id/profile', requireAuth, requireRole('admin'), async (req, res) => {
  const { name, barangay_id } = req.body;
  const updates = {};
  if (name !== undefined) {
    if (!name.trim()) return res.status(400).json({ error: 'Name cannot be empty' });
    updates.name = name.trim();
  }
  if (barangay_id !== undefined) updates.barangay_id = barangay_id;
  if (Object.keys(updates).length === 0) return res.status(400).json({ error: 'Nothing to update' });

  const { data, error } = await supabase
    .from('User')
    .update(updates)
    .eq('user_id', req.params.id)
    .select('user_id, name, email, role, barangay_id, status, created_at');

  if (error) return res.status(500).json({ error: error.message });
  if (!data || data.length === 0) return res.status(404).json({ error: 'User not found' });
  res.json(data[0]);
});

// DELETE /admin/users/:id — permanent hard delete via delete_user_account (see
// db/delete_user_account.sql): wipes every row referencing this account, in one
// transaction. Voice journal audio files are removed from storage first
// (best-effort -- the DB delete already succeeded either way, so a storage
// cleanup failure shouldn't block the response).
app.delete('/admin/users/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const targetId = Number(req.params.id);
  if (targetId === req.user.user_id) {
    return res.status(400).json({ error: 'You cannot delete your own account' });
  }

  const { data: journalEntries } = await supabase
    .from('Voice_Journal')
    .select('audio_path')
    .eq('user_id', targetId);

  if (journalEntries && journalEntries.length > 0) {
    const paths = journalEntries.map((j) => j.audio_path).filter(Boolean);
    if (paths.length > 0) {
      try {
        await supabase.storage.from('voice-journal-audio').remove(paths);
      } catch {
        // best-effort cleanup -- the account delete proceeds regardless
      }
    }
  }

  const { data, error } = await supabase.rpc('delete_user_account', { p_user_id: targetId });

  if (error) {
    if (error.message?.includes('not found')) return res.status(404).json({ error: 'User not found' });
    return res.status(500).json({ error: error.message });
  }

  res.json({ deleted: true, ...data[0] });
});

// PATCH /admin/lgu-accounts/:id/status — body: { status: 'active' | 'deactivated' }.
// Deactivating sets User.status = 'suspended' -- the value /auth/login and
// /auth/me already refuse -- so the barangay office is signed out and can't log
// back in, while its data (residents, credits, subscription) is kept intact.
app.patch('/admin/lgu-accounts/:id/status', requireAuth, requireRole('admin'), async (req, res) => {
  const { status } = req.body;
  if (!['active', 'deactivated'].includes(status)) {
    return res.status(400).json({ error: "status must be 'active' or 'deactivated'" });
  }
  const { data: target, error: targetError } = await supabase
    .from('User').select('user_id, role, status').eq('user_id', req.params.id).maybeSingle();
  if (targetError) return res.status(500).json({ error: targetError.message });
  if (!target) return res.status(404).json({ error: 'LGU account not found' });
  if (target.role !== 'lgu') return res.status(400).json({ error: 'This account is not an LGU account' });

  const next = status === 'deactivated' ? 'suspended' : 'active';
  if (target.status === next) {
    return res.status(409).json({ error: `This account is already ${status === 'deactivated' ? 'deactivated' : 'active'}` });
  }
  const { data, error } = await supabase
    .from('User').update({ status: next }).eq('user_id', req.params.id)
    .select('user_id, name, email, barangay_id, status');
  if (error) return res.status(500).json({ error: error.message });
  res.json(data[0]);
});

// GET /admin/lgu-accounts — every barangay's LGU login, if it has one. Suspend/
// reactivate/delete reuse the generic /admin/users/:id routes above -- they
// already work for any role.
app.get('/admin/lgu-accounts', requireAuth, requireRole('admin'), async (req, res) => {
  const q = async (cols) => onlyLguAdmins(supabase.from('User').select(`user_id, name, email, barangay_id, status, created_at, Barangay(${cols})`)
    .eq('role', 'lgu').order('created_at', { ascending: false }));
  let { data, error } = await q('name, city, contact_number');
  if (error && /contact_number/.test(error.message)) ({ data, error } = await q('name, city')); // before db/items_11_15.sql

  if (error) return res.status(500).json({ error: error.message });
  res.json(data.map((u) => ({ ...u, contact_number: u.Barangay?.contact_number || null })));
});

// POST /admin/lgu-accounts — provisions a barangay's LGU login. One LGU account
// per barangay: an admin creates it, hands the credentials to that barangay's
// office, and they log in as themselves from then on (mirrors real municipal
// accounts -- no public self-signup for this role).
const LGU_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LGU_MIN_PASSWORD = 8;

// The barangay's official contact number (db/items_11_15.sql: Barangay.contact_number).
// Philippine mobile (09XX XXX XXXX / +63 9XX XXX XXXX) or landline with area
// code (e.g. (032) 123 4567). Stored as typed digits with the leading 0 or +63.
function cleanPhPhone(value) {
  const raw = String(value || '').trim();
  if (!raw) return { error: 'Enter the barangay\'s official contact number.' };
  if (!/^[0-9+()\-\s]+$/.test(raw)) return { error: 'Use only numbers, spaces, dashes, brackets and +.' };
  let d = raw.replace(/[^0-9+]/g, '');
  if (d.startsWith('+63')) d = `0${d.slice(3)}`;
  else if (d.startsWith('63') && d.length === 12) d = `0${d.slice(2)}`;
  if (/^09\d{9}$/.test(d)) return { value: d };                 // mobile
  if (/^0[2-8]\d{7,8}$/.test(d)) return { value: d };           // landline with area code
  return { error: 'Enter a valid Philippine number, e.g. 0917 123 4567 or (032) 123 4567.' };
}
async function setBarangayContact(barangayId, contactNumber) {
  const { error } = await supabase.from('Barangay').update({ contact_number: contactNumber }).eq('barangay_id', barangayId);
  if (error && /contact_number/.test(error.message)) return { error: 'The contact number needs the db/items_11_15.sql migration. Please run it in Supabase.', status: 503 };
  if (error) return { error: error.message, status: 500 };
  return {};
}

app.post('/admin/lgu-accounts', requireAuth, requireRole('admin'), async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const { password, barangay_id } = req.body;
  const name = String(req.body.name || '').trim();
  if (!name || !email || !password || !barangay_id) {
    return res.status(400).json({ error: 'Contact name, email, password, and barangay are required' });
  }
  if (name.length < 2 || name.length > 100) return res.status(400).json({ error: 'Contact name must be 2–100 characters' });
  // Optional: phone numbers now live in each barangay's Emergency Contacts.
  const phone = req.body.contact_number ? cleanPhPhone(req.body.contact_number) : null;
  if (phone?.error) return res.status(400).json({ error: phone.error });
  if (!LGU_EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address' });
  if (String(password).length < LGU_MIN_PASSWORD) {
    return res.status(400).json({ error: `Password must be at least ${LGU_MIN_PASSWORD} characters` });
  }

  const { data: barangay, error: barangayError } = await supabase
    .from('Barangay')
    .select('barangay_id, name')
    .eq('barangay_id', barangay_id)
    .single();
  if (barangayError || !barangay) return res.status(404).json({ error: 'Barangay not found' });

  const { data: existingForBarangay } = await onlyLguAdmins(supabase
    .from('User')
    .select('user_id')
    .eq('role', 'lgu')
    .eq('barangay_id', barangay_id)
    .limit(1));
  if (existingForBarangay && existingForBarangay.length > 0) {
    return res.status(409).json({ error: 'This barangay already has an LGU Administrator account' });
  }

  const { data: existingEmail } = await supabase.from('User').select('user_id').eq('email', email).limit(1);
  if (existingEmail && existingEmail.length > 0) {
    return res.status(409).json({ error: 'An account with this email already exists' });
  }

  // Save the barangay's contact number first, so a missing migration stops here
  // (before any account is created).
  if (phone) {
    const contactSaved = await setBarangayContact(barangay_id, phone.value);
    if (contactSaved.error) return res.status(contactSaved.status).json({ error: contactSaved.error });
  }

  const hashedPassword = await bcrypt.hash(password, 10);
  const { data, error } = await supabase
    .from('User')
    .insert([{ name, email, password: hashedPassword, role: 'lgu', barangay_id, status: 'active', ...((await lguAccess.rolesReady()) ? { lgu_role: 'admin', created_by: req.user.user_id, activated_at: new Date().toISOString() } : {}) }])
    .select('user_id, name, email, barangay_id, status');

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json({ ...data[0], contact_number: phone?.value || null });
});

// The LGU's own barangay contact number (shown on its profile).
app.get('/lgu/me/contact', requireAuth, requireRole('lgu'), async (req, res) => {
  const { data: me } = await supabase.from('User').select('barangay_id').eq('user_id', req.user.user_id).single();
  const { data, error } = await supabase.from('Barangay').select('contact_number').eq('barangay_id', me?.barangay_id).maybeSingle();
  if (error) return res.json({ contact_number: null, available: false });
  return res.json({ contact_number: data?.contact_number || null, available: true });
});
app.patch('/lgu/me/contact', requireAuth, requireRole('lgu'), async (req, res) => {
  const phone = cleanPhPhone(req.body?.contact_number);
  if (phone.error) return res.status(400).json({ error: phone.error });
  const { data: me } = await supabase.from('User').select('barangay_id').eq('user_id', req.user.user_id).single();
  if (!me?.barangay_id) return res.status(404).json({ error: 'No barangay on this account' });
  const r = await setBarangayContact(me.barangay_id, phone.value);
  if (r.error) return res.status(r.status).json({ error: r.error });
  return res.json({ contact_number: phone.value });
});

// PATCH /admin/lgu-accounts/:id — body: { name?, email?, password? }. Contact
// name, login email and an optional password reset; the account stays tied to
// whichever barangay it was created for.
app.patch('/admin/lgu-accounts/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const name = req.body.name === undefined ? undefined : String(req.body.name).trim();
  const email = req.body.email === undefined ? undefined : String(req.body.email).trim().toLowerCase();
  const { password } = req.body;
  if (name === '') return res.status(400).json({ error: 'Contact name cannot be empty' });
  if (email !== undefined && !LGU_EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address' });
  if (password && String(password).length < LGU_MIN_PASSWORD) {
    return res.status(400).json({ error: `Password must be at least ${LGU_MIN_PASSWORD} characters` });
  }
  const phone = req.body.contact_number === undefined ? null : cleanPhPhone(req.body.contact_number);
  if (phone?.error) return res.status(400).json({ error: phone.error });
  if (!name && !email && !password && !phone) return res.status(400).json({ error: 'Nothing to update' });

  const { data: target, error: targetError } = await supabase
    .from('User')
    .select('user_id, role, barangay_id')
    .eq('user_id', req.params.id)
    .single();
  if (targetError || !target) return res.status(404).json({ error: 'LGU account not found' });
  if (target.role !== 'lgu') return res.status(400).json({ error: 'This account is not an LGU account' });

  if (email) {
    const { data: existingEmail } = await supabase
      .from('User')
      .select('user_id')
      .eq('email', email)
      .neq('user_id', req.params.id)
      .limit(1);
    if (existingEmail && existingEmail.length > 0) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }
  }

  if (phone) {
    const r = await setBarangayContact(target.barangay_id, phone.value);
    if (r.error) return res.status(r.status).json({ error: r.error });
  }
  const updates = {};
  if (name) updates.name = name;
  if (email) updates.email = email;
  if (password) updates.password = await bcrypt.hash(String(password), 10);
  if (!Object.keys(updates).length) return res.json({ user_id: target.user_id, barangay_id: target.barangay_id, contact_number: phone.value });

  const { data, error } = await supabase
    .from('User')
    .update(updates)
    .eq('user_id', req.params.id)
    .select('user_id, name, email, barangay_id, status');

  if (error) return res.status(500).json({ error: error.message });
  res.json({ ...data[0], ...(phone ? { contact_number: phone.value } : {}) });
});

// Shared by the LGU's own dashboard and the citywide overview. "Risk" here is
// a plain, honestly-computed ratio -- NOT a clinical or AI-driven score --
// based on whether each resident's MOST RECENT Assessment_Result flagged a
// safety concern. A resident with no assessment at all is simply excluded,
// never counted as either flagged or clear.
async function getLatestSafetyFlagByResident() {
  const { data: assessments, error } = await supabase
    .from('Assessment_Result')
    .select('user_id, created_at, safety_flag')
    .order('created_at', { ascending: false });
  if (error) throw error;

  const latestByUser = new Map();
  for (const a of assessments) {
    if (!latestByUser.has(a.user_id)) latestByUser.set(a.user_id, a.safety_flag);
  }
  return latestByUser;
}

// "Flag High-Risk Cases": a human judgment call an LGU office makes (see
// db/lgu_risk_flags.sql), separate from the automatic safety_flag above. A
// resident counts as high-risk if EITHER signal is present -- their own
// check-in flagged a concern, or their barangay flagged them directly.
async function getActiveManualFlagsByResident() {
  const { data, error } = await supabase
    .from('LGU_Risk_Flag')
    .select('resident_id, reason, created_at, flagged_by')
    .eq('status', 'active')
    .order('created_at', { ascending: false });
  if (error) throw error;

  const byResident = new Map();
  for (const f of data) {
    if (!byResident.has(f.resident_id)) byResident.set(f.resident_id, f);
  }
  return byResident;
}

// Same idea for mood: each resident's most recent Mood_Entry within the last
// 30 days, used for the wellness index and "who's actively checking in."
async function getRecentMoodByResident() {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 30);

  const { data: moods, error } = await supabase
    .from('Mood_Entry')
    .select('user_id, entry_date, mood_level')
    .gte('entry_date', cutoff.toISOString().slice(0, 10))
    .order('entry_date', { ascending: false });
  if (error) throw error;

  const latestByUser = new Map();
  for (const m of moods) {
    if (!latestByUser.has(m.user_id)) latestByUser.set(m.user_id, m.mood_level);
  }
  return latestByUser;
}

// Generalized version of the above for an arbitrary [start, end) window, so
// the monthly report can compare "this period" against "the period before
// it" using the same latest-entry-per-resident logic.
async function getMoodInWindowByResident(start, end) {
  const { data: moods, error } = await supabase
    .from('Mood_Entry')
    .select('user_id, entry_date, mood_level')
    .gte('entry_date', start.toISOString().slice(0, 10))
    .lt('entry_date', end.toISOString().slice(0, 10))
    .order('entry_date', { ascending: false });
  if (error) throw error;

  const latestByUser = new Map();
  for (const m of moods) {
    if (!latestByUser.has(m.user_id)) latestByUser.set(m.user_id, m.mood_level);
  }
  return latestByUser;
}

// Small-group safeguard: a percentage over one or two people would reveal
// how those individuals feel, so fewer than MIN_GROUP_SIZE contributors shows
// "not enough data" (null) instead.
const MIN_GROUP_SIZE = 3;
function wellnessIndexFrom(residentIds, moodByResident) {
  const values = residentIds.map((id) => moodByResident.get(id)).filter((v) => v !== undefined);
  return values.length >= MIN_GROUP_SIZE ? Math.round((values.filter((v) => v >= 3).length / values.length) * 100) : null;
}

// 0 flagged -> Low. Otherwise the flagged share of residents buckets into
// Mild/Moderate/High/Critical. A barangay with no residents at all gets its
// own "No data" band rather than being misread as "Low" (safe).
function riskBandFor(flaggedCount, residentCount) {
  if (residentCount === 0) return 'no_data';
  if (flaggedCount === 0) return 'low';
  const ratio = flaggedCount / residentCount;
  if (ratio <= 0.1) return 'mild';
  if (ratio <= 0.25) return 'moderate';
  if (ratio <= 0.5) return 'high';
  return 'critical';
}

// GET /lgu/me/dashboard — the logged-in LGU account's own barangay at a glance:
// residents, sessions, care credits, budget, flagged residents, a wellness
// index, and weekly engagement. Always scoped to their own barangay_id
// (looked up server-side, never taken from a query param), unlike the Admin
// accomplishment report which can see every barangay.
app.get('/lgu/me/dashboard', requireAuth, requireRole('lgu'), async (req, res) => {
  const { data: me, error: meError } = await supabase
    .from('User')
    .select('barangay_id')
    .eq('user_id', req.user.user_id)
    .single();
  if (meError || !me) return res.status(404).json({ error: 'Account not found' });

  const { data: barangay, error: barangayError } = await supabase
    .from('Barangay')
    .select('barangay_id, name, city')
    .eq('barangay_id', me.barangay_id)
    .single();
  if (barangayError || !barangay) return res.status(404).json({ error: 'Barangay not found' });

  const { data: residents, error: residentsError } = await supabase
    .from('User')
    .select('user_id')
    .eq('role', 'resident')
    .eq('barangay_id', me.barangay_id);
  if (residentsError) return res.status(500).json({ error: residentsError.message });
  const residentIds = residents.map((r) => r.user_id);

  const { data: allBookings, error: bookingsError } = await supabase
    .from('Booking')
    .select('care_credit_id, created_at, status, User(barangay_id)');
  if (bookingsError) return res.status(500).json({ error: bookingsError.message });
  const bookings = allBookings.filter((b) => b.User?.barangay_id === me.barangay_id);

  const { data: credits, error: creditsError } = await supabase
    .from('Care_Credit')
    .select('credit_id, amount, status')
    .eq('barangay_id', me.barangay_id);
  if (creditsError) return res.status(500).json({ error: creditsError.message });

  const { data: budget } = await supabase
    .from('Budget')
    .select('total_funded, total_spent')
    .eq('barangay_id', me.barangay_id)
    .maybeSingle();

  const { data: subscription } = await supabase
    .from('Subscription')
    .select('status, plan, renewed_at')
    .eq('barangay_id', me.barangay_id)
    .maybeSingle();

  let safetyFlagByResident, moodByResident, manualFlagByResident;
  try {
    [safetyFlagByResident, moodByResident, manualFlagByResident] = await Promise.all([
      getLatestSafetyFlagByResident(),
      getRecentMoodByResident(),
      getActiveManualFlagsByResident(),
    ]);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }

  const highRiskCount = residentIds.filter(
    (id) => safetyFlagByResident.get(id) === true || manualFlagByResident.has(id)
  ).length;

  const moodValues = residentIds.map((id) => moodByResident.get(id)).filter((v) => v !== undefined);
  const wellnessIndex = moodValues.length > 0
    ? Math.round((moodValues.filter((v) => v >= 3).length / moodValues.length) * 100)
    : null;

  // "Used this month" is approximated from the Booking that consumed the
  // credit (the status flip to 'used' happens on accept, which has no
  // separate timestamp of its own) -- the booking's created_at is the
  // closest real signal available.
  const now = new Date();
  const usedCreditIds = new Set(credits.filter((c) => c.status === 'used').map((c) => c.credit_id));
  const usedThisMonthCreditIds = new Set(
    bookings
      .filter((b) => b.care_credit_id && usedCreditIds.has(b.care_credit_id))
      .filter((b) => {
        const d = new Date(b.created_at);
        return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
      })
      .map((b) => b.care_credit_id)
  );
  const creditsUsedThisMonth = credits
    .filter((c) => usedThisMonthCreditIds.has(c.credit_id))
    .reduce((sum, c) => sum + Number(c.amount), 0);

  // Weekly active residents + weekly wellness index, last 8 weeks: distinct
  // residents who logged a mood entry that week, and what share of them
  // logged "Okay" or better -- the same formula as the current wellness
  // index above, just bucketed by week instead of a single 30-day window.
  const { data: weeklyMoods, error: weeklyMoodsError } = await supabase
    .from('Mood_Entry')
    .select('user_id, entry_date, mood_level')
    .in('user_id', residentIds.length ? residentIds : [0]);
  if (weeklyMoodsError) return res.status(500).json({ error: weeklyMoodsError.message });

  const weeks = [];
  for (let i = 7; i >= 0; i--) {
    const start = new Date();
    start.setDate(start.getDate() - start.getDay() - i * 7);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    weeks.push({ start, end, label: start.toLocaleDateString('en-PH', { month: 'short' }), residents: new Map() });
  }
  for (const m of weeklyMoods) {
    const d = new Date(m.entry_date);
    const week = weeks.find((w) => d >= w.start && d < w.end);
    // Last entry seen per resident per week wins (closest to "current" for that week).
    if (week) week.residents.set(m.user_id, m.mood_level);
  }

  const budgetFunded = budget ? Number(budget.total_funded) : 0;
  const budgetSpent = budget ? Number(budget.total_spent) : 0;

  res.json({
    barangay,
    resident_count: residentIds.length,
    session_count: bookings.length,
    confirmed_session_count: bookings.filter((b) => b.status === 'confirmed').length,
    high_risk_count: highRiskCount,
    wellness_index: wellnessIndex,
    care_credits_issued: credits.reduce((sum, c) => sum + Number(c.amount), 0),
    care_credits_used: credits.filter((c) => c.status === 'used').reduce((sum, c) => sum + Number(c.amount), 0),
    care_credits_used_this_month: creditsUsedThisMonth,
    budget_funded: budgetFunded,
    budget_spent: budgetSpent,
    budget_remaining: budgetFunded - budgetSpent,
    subscription_status: subscription?.status || 'inactive',
    weekly_engagement: weeks.map((w) => ({ label: w.label, active_residents: w.residents.size })),
    wellness_trend: weeks.map((w) => {
      const levels = [...w.residents.values()];
      return {
        label: w.label,
        index: levels.length > 0 ? Math.round((levels.filter((v) => v >= 3).length / levels.length) * 100) : null,
      };
    }),
  });
});

// GET /lgu/me/engagement?view=weekly|monthly|yearly&year=YYYY -- how many
// DIFFERENT residents of this barangay logged at least one mood check-in in
// each period (several check-ins by one resident count once). Counts only:
// no names, no moods. Dates are Philippine time; weeks run Monday-Sunday.
//   weekly   the last 12 weeks          summary: this week vs last week
//   monthly  the last 12 months         summary: this month vs last month
//   yearly   Jan-Dec of the chosen year summary: that year (to date) vs the same dates a year before
const ENGAGEMENT_TZ = 'Asia/Manila';
const engYmd = (d) => d.toLocaleDateString('en-CA', { timeZone: ENGAGEMENT_TZ });
const engAddDays = (s, n) => engYmd(new Date(new Date(`${s}T12:00:00+08:00`).getTime() + n * 86400000));
const engMonthEnd = (y, m) => engYmd(new Date(Date.UTC(y, m + 1, 0, 4))); // m is 0-based
const engFmt = (s, opts) => new Date(`${s}T12:00:00+08:00`).toLocaleDateString('en-PH', { timeZone: ENGAGEMENT_TZ, ...opts });

app.get('/lgu/me/engagement', requireAuth, requireRole('lgu'), async (req, res) => {
  const barangayId = await getOwnBarangayId(req.user.user_id);
  if (!barangayId) return res.status(404).json({ error: 'Account not found' });

  const view = ['weekly', 'monthly', 'yearly'].includes(req.query.view) ? req.query.view : 'weekly';
  const today = engYmd(new Date());
  const thisYear = Number(today.slice(0, 4));
  const thisMonth = Number(today.slice(5, 7)) - 1;

  // Buckets (inclusive start/end dates) for the chart.
  const buckets = [];
  let year = thisYear;
  if (view === 'weekly') {
    const monday = engAddDays(today, -((new Date(`${today}T12:00:00+08:00`).getUTCDay() + 6) % 7));
    for (let i = 11; i >= 0; i -= 1) {
      const start = engAddDays(monday, -7 * i);
      buckets.push({ start, end: engAddDays(start, 6) });
    }
  } else if (view === 'monthly') {
    for (let i = 11; i >= 0; i -= 1) {
      const d = new Date(Date.UTC(thisYear, thisMonth - i, 1));
      const y = d.getUTCFullYear();
      const m = d.getUTCMonth();
      buckets.push({ start: `${y}-${String(m + 1).padStart(2, '0')}-01`, end: engMonthEnd(y, m) });
    }
  } else {
    year = Number(req.query.year) || thisYear;
    if (year > thisYear || year < 2000) return res.status(400).json({ error: 'Choose a year up to this year.' });
    for (let m = 0; m < 12; m += 1) buckets.push({ start: `${year}-${String(m + 1).padStart(2, '0')}-01`, end: engMonthEnd(year, m) });
  }

  // Summary periods: the current one (to date) and the one before it.
  let current;
  let previous;
  if (view === 'weekly') {
    current = { start: buckets[11].start, end: today };
    previous = { start: buckets[10].start, end: buckets[10].end };
  } else if (view === 'monthly') {
    current = { start: buckets[11].start, end: today };
    previous = { start: buckets[10].start, end: buckets[10].end };
  } else {
    const end = year === thisYear ? today : `${year}-12-31`;
    current = { start: `${year}-01-01`, end };
    previous = { start: `${year - 1}-01-01`, end: `${year - 1}${end.slice(4)}` };
  }

  const { data: residents, error: residentsError } = await supabase
    .from('User').select('user_id').eq('role', 'resident').eq('barangay_id', barangayId);
  if (residentsError) return res.status(500).json({ error: 'Could not load engagement data.' });
  const residentIds = residents.map((r) => r.user_id);

  // Only user_id + date are read; paged so large barangays aren't cut off at 1,000 rows.
  const from = [buckets[0].start, previous.start].sort()[0];
  const to = [buckets[buckets.length - 1].end, current.end].sort().pop();
  const entries = [];
  if (residentIds.length) {
    for (let page = 0; page < 50; page += 1) {
      const { data, error } = await supabase.from('Mood_Entry')
        .select('user_id, entry_date')
        .in('user_id', residentIds).gte('entry_date', from).lte('entry_date', to)
        .order('entry_date', { ascending: true })
        .range(page * 1000, page * 1000 + 999);
      if (error) return res.status(500).json({ error: 'Could not load engagement data.' });
      entries.push(...data);
      if (data.length < 1000) break;
    }
  }
  const uniqueIn = (start, end) => new Set(entries.filter((e) => e.entry_date >= start && e.entry_date <= end).map((e) => e.user_id)).size;

  // Years that have any check-ins, for the yearly picker.
  let firstYear = thisYear;
  if (residentIds.length) {
    const { data: first } = await supabase.from('Mood_Entry').select('entry_date')
      .in('user_id', residentIds).order('entry_date', { ascending: true }).limit(1);
    if (first?.[0]) firstYear = Number(first[0].entry_date.slice(0, 4));
  }

  const series = buckets.map((b, i) => {
    const future = b.start > today;
    let label;
    let rangeLabel;
    if (view === 'weekly') {
      // Month name only where it changes ("Oct 6, 13, 20, 27, Nov 3 ...").
      const prevMonth = i > 0 ? buckets[i - 1].start.slice(5, 7) : null;
      label = prevMonth === b.start.slice(5, 7) ? engFmt(b.start, { day: 'numeric' }) : engFmt(b.start, { month: 'short', day: 'numeric' });
      rangeLabel = `${engFmt(b.start, { month: 'short', day: 'numeric' })} – ${engFmt(b.end, { month: 'short', day: 'numeric', year: 'numeric' })}${b.end > today ? ' (so far)' : ''}`;
    } else {
      const month = engFmt(b.start, { month: 'short' });
      // Monthly view: show the year on the first bar and on each January.
      label = view === 'monthly' && (i === 0 || b.start.slice(5, 7) === '01') ? `${month} '${b.start.slice(2, 4)}` : month;
      rangeLabel = `${engFmt(b.start, { month: 'long', year: 'numeric' })}${b.start <= today && b.end > today ? ' (so far)' : ''}`;
    }
    return {
      label,
      range_label: rangeLabel,
      start: b.start,
      end: b.end,
      active_residents: future ? null : uniqueIn(b.start, b.end),
      future,
    };
  });

  const cur = uniqueIn(current.start, current.end);
  const prev = uniqueIn(previous.start, previous.end);
  res.json({
    view,
    year,
    available_years: Array.from({ length: thisYear - firstYear + 1 }, (_, i) => thisYear - i),
    resident_count: residentIds.length,
    series,
    summary: {
      current: cur,
      previous: prev,
      change_pct: prev > 0 ? Math.round(((cur - prev) / prev) * 100) : null,
      current_range: `${engFmt(current.start, { month: 'short', day: 'numeric' })} – ${engFmt(current.end, { month: 'short', day: 'numeric', year: 'numeric' })}`,
      previous_range: `${engFmt(previous.start, { month: 'short', day: 'numeric' })} – ${engFmt(previous.end, { month: 'short', day: 'numeric', year: 'numeric' })}`,
    },
  });
});

// GET /lgu/me/wellness-index -- detailed, aggregate-only breakdown behind the
// Community Wellness Index for the LGU's own barangay. Never returns
// individual residents' moods: only counts and percentages.
//
// Index = of residents who checked in during the window, the share whose MOST
// RECENT check-in was mood level 3 ("Okay") or better (same formula as the
// dashboard's wellness_index).
const WELLNESS_WINDOW_DAYS = 30;
const WELLNESS_TREND_WEEKS = 12;
// Below this many residents in a group, percentages swing wildly and could
// hint at individuals -- the page labels such figures as a small sample.
const WELLNESS_SMALL_SAMPLE = 5;
const MOOD_LEVEL_GROUPS = [
  { level: 5, label: 'Great', examples: 'Calm, Happy, Energetic, Grateful' },
  { level: 4, label: 'Good', examples: 'Good, Excited' },
  { level: 3, label: 'Okay', examples: 'Okay, Confused, Tired' },
  { level: 2, label: 'Struggling', examples: 'Down, Anxious, Overwhelmed, Irritated' },
  { level: 1, label: 'Low', examples: 'Sad, Depressed, Feeling guilty, Very self-critical' },
];

function wellnessIndexOf(levels) {
  return levels.length > 0 ? Math.round((levels.filter((v) => v >= 3).length / levels.length) * 100) : null;
}

// Local calendar date as YYYY-MM-DD (Mood_Entry.entry_date is a plain date).
function localDateOnly(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

app.get('/lgu/me/wellness-index', requireAuth, requireRole('lgu'), async (req, res) => {
  const barangayId = await getOwnBarangayId(req.user.user_id);
  if (!barangayId) return res.status(404).json({ error: 'Account not found' });

  const { data: barangay } = await supabase
    .from('Barangay').select('barangay_id, name, city').eq('barangay_id', barangayId).maybeSingle();

  const { data: residents, error: residentsError } = await supabase
    .from('User').select('user_id').eq('role', 'resident').eq('barangay_id', barangayId);
  if (residentsError) return res.status(500).json({ error: residentsError.message });
  const residentIds = residents.map((r) => r.user_id);

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  // Last 30 days including today.
  const windowStart = new Date(today);
  windowStart.setDate(windowStart.getDate() - (WELLNESS_WINDOW_DAYS - 1));
  const previousStart = new Date(windowStart);
  previousStart.setDate(previousStart.getDate() - WELLNESS_WINDOW_DAYS);
  // Weeks run Monday-Sunday; the last one is the current (partial) week.
  const currentWeekStart = new Date(today);
  currentWeekStart.setDate(currentWeekStart.getDate() - ((currentWeekStart.getDay() + 6) % 7));
  const trendStart = new Date(currentWeekStart);
  trendStart.setDate(trendStart.getDate() - (WELLNESS_TREND_WEEKS - 1) * 7);
  const fetchFrom = trendStart < previousStart ? trendStart : previousStart;

  let entries = [];
  if (residentIds.length > 0) {
    const query = (cols) => supabase
      .from('Mood_Entry')
      .select(cols)
      .in('user_id', residentIds)
      .gte('entry_date', localDateOnly(fetchFrom))
      .order('entry_date', { ascending: true });
    let { data, error } = await query('user_id, entry_date, mood_level, tags');
    // Tolerate db/mood_entry_tags.sql not having been run.
    if (error && error.message.includes('tags')) ({ data, error } = await query('user_id, entry_date, mood_level'));
    if (error) return res.status(500).json({ error: error.message });
    entries = data || [];
  }

  // Latest entry per resident inside [start, end), compared as YYYY-MM-DD.
  const latestIn = (start, end) => {
    const s = localDateOnly(start), e = localDateOnly(end);
    const latest = new Map();
    for (const m of entries) {
      if (m.entry_date >= s && m.entry_date < e) latest.set(m.user_id, m.mood_level); // ascending -> last wins
    }
    return latest;
  };

  const current = latestIn(windowStart, tomorrow);
  const previous = latestIn(previousStart, windowStart);
  const currentLevels = [...current.values()];
  const index = wellnessIndexOf(currentLevels);
  const previousIndex = wellnessIndexOf([...previous.values()]);

  const distribution = MOOD_LEVEL_GROUPS.map((g) => ({
    ...g,
    residents: currentLevels.filter((v) => v === g.level).length,
  }));

  // What residents said was affecting them when they checked in Struggling/Low
  // (level 1-2) during the window -- distinct residents per factor.
  const windowStartStr = localDateOnly(windowStart);
  const factorResidents = new Map();
  const lowResidents = new Set();
  const lowResidentsWithFactors = new Set();
  for (const m of entries) {
    if (m.entry_date < windowStartStr || m.mood_level > 2) continue;
    lowResidents.add(m.user_id);
    if (!Array.isArray(m.tags) || m.tags.length === 0) continue;
    lowResidentsWithFactors.add(m.user_id);
    for (const t of m.tags) {
      if (!factorResidents.has(t)) factorResidents.set(t, new Set());
      factorResidents.get(t).add(m.user_id);
    }
  }
  const factors = [...factorResidents.entries()]
    .map(([factor, set]) => ({ factor, residents: set.size }))
    .sort((a, b) => b.residents - a.residents || a.factor.localeCompare(b.factor));

  const weekly = [];
  for (let i = 0; i < WELLNESS_TREND_WEEKS; i++) {
    const start = new Date(trendStart);
    start.setDate(start.getDate() + i * 7);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    const levels = [...latestIn(start, end).values()];
    const last = new Date(end);
    last.setDate(last.getDate() - 1);
    weekly.push({
      week_start: localDateOnly(start),
      week_end: localDateOnly(last),
      is_current: i === WELLNESS_TREND_WEEKS - 1,
      checked_in: levels.length,
      okay_or_better: levels.filter((v) => v >= 3).length,
      index: wellnessIndexOf(levels),
    });
  }

  const okayOrBetter = currentLevels.filter((v) => v >= 3).length;

  res.json({
    barangay,
    window_days: WELLNESS_WINDOW_DAYS,
    window_start: windowStartStr,
    window_end: localDateOnly(today),
    small_sample_threshold: WELLNESS_SMALL_SAMPLE,
    resident_count: residentIds.length,
    checked_in_count: currentLevels.length,
    participation_rate: residentIds.length > 0 ? Math.round((currentLevels.length / residentIds.length) * 100) : null,
    check_ins: entries.filter((m) => m.entry_date >= windowStartStr).length,
    okay_or_better_count: okayOrBetter,
    below_okay_count: currentLevels.length - okayOrBetter,
    index,
    previous_index: previousIndex,
    previous_checked_in_count: previous.size,
    delta: index != null && previousIndex != null ? index - previousIndex : null,
    distribution,
    low_mood_residents: lowResidents.size,
    low_mood_residents_with_factors: lowResidentsWithFactors.size,
    factors,
    weekly,
  });
});

// GET /lgu/me/care-credits — the logged-in LGU's own barangay's Care Credit
// ledger (who received what, and whether it's been used), plus summary
// totals -- backs both the OpenUp Care Credits and Resource Allocation pages.
app.get('/lgu/me/care-credits', requireAuth, requireRole('lgu'), async (req, res) => {
  const { data: me, error: meError } = await supabase
    .from('User')
    .select('barangay_id')
    .eq('user_id', req.user.user_id)
    .single();
  if (meError || !me) return res.status(404).json({ error: 'Account not found' });

  const { data: credits, error: creditsError } = await supabase
    .from('Care_Credit')
    .select('credit_id, resident_id, amount, status, created_at, User!Care_Credit_resident_id_fkey(name)')
    .eq('barangay_id', me.barangay_id)
    .order('created_at', { ascending: false });
  if (creditsError) return res.status(500).json({ error: creditsError.message });

  res.json(credits.map((c) => ({
    credit_id: c.credit_id,
    resident_id: c.resident_id,
    resident_name: c.User?.name || `Resident #${c.resident_id}`,
    amount: Number(c.amount),
    status: c.status,
    created_at: c.created_at,
  })));
});

// GET /lgu/me/monthly-report?month=YYYY-MM (defaults to the current month) --
// the narrative "Auto-Generated Accomplishment Report": real counts for the
// selected calendar month, not a static all-time snapshot. Every figure here
// is directly queryable; there's deliberately no "AI Companion interactions"
// line, since /crisis-companion/chat never persists a row anywhere -- nothing
// backs that number honestly. Crisis escalations ARE real: a Crisis
// Companion / Voice Journal escalation creates a Booking with
// session_type = 'crisis' (see escalateCrisis()), so that's counted instead.
app.get('/lgu/me/monthly-report', requireAuth, requireRole('lgu'), async (req, res) => {
  const { data: me, error: meError } = await supabase
    .from('User')
    .select('barangay_id')
    .eq('user_id', req.user.user_id)
    .single();
  if (meError || !me) return res.status(404).json({ error: 'Account not found' });

  const { data: barangay, error: barangayError } = await supabase
    .from('Barangay')
    .select('barangay_id, name, city')
    .eq('barangay_id', me.barangay_id)
    .single();
  if (barangayError || !barangay) return res.status(404).json({ error: 'Barangay not found' });

  // Either ?from=YYYY-MM-DD&to=YYYY-MM-DD (Philippine dates, inclusive; used by
  // Export Report) or the original ?month=YYYY-MM. The comparison period is the
  // same length immediately before.
  const ymd = /^\d{4}-\d{2}-\d{2}$/;
  let periodStart, periodEnd, previousPeriodStart, periodLabel;
  if (req.query.from || req.query.to) {
    const { from, to } = req.query;
    if (!ymd.test(from || '') || !ymd.test(to || '')) return res.status(400).json({ error: 'Dates must look like YYYY-MM-DD.' });
    if (from > to) return res.status(400).json({ error: 'The end date cannot be earlier than the start date.' });
    periodStart = new Date(`${from}T00:00:00+08:00`);
    periodEnd = new Date(new Date(`${to}T00:00:00+08:00`).getTime() + 86400000);
    if (Number.isNaN(periodStart.getTime()) || Number.isNaN(periodEnd.getTime())) return res.status(400).json({ error: 'Invalid date.' });
    previousPeriodStart = new Date(periodStart.getTime() - (periodEnd - periodStart));
    const fmt = (d, o) => new Date(`${d}T12:00:00+08:00`).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', ...o });
    periodLabel = from === to ? fmt(from, { month: 'long', day: 'numeric', year: 'numeric' })
      : `${fmt(from, { month: 'short', day: 'numeric', year: 'numeric' })} – ${fmt(to, { month: 'short', day: 'numeric', year: 'numeric' })}`;
  } else {
    const monthParam = req.query.month; // 'YYYY-MM'
    periodStart = monthParam ? new Date(`${monthParam}-01T00:00:00Z`) : new Date();
    periodStart.setDate(1);
    periodStart.setHours(0, 0, 0, 0);
    if (Number.isNaN(periodStart.getTime())) return res.status(400).json({ error: 'Invalid month' });
    periodEnd = new Date(periodStart);
    periodEnd.setMonth(periodEnd.getMonth() + 1);
    previousPeriodStart = new Date(periodStart);
    previousPeriodStart.setMonth(previousPeriodStart.getMonth() - 1);
    periodLabel = periodStart.toLocaleDateString('en-PH', { month: 'long', year: 'numeric' });
  }

  const { data: residents, error: residentsError } = await supabase
    .from('User')
    .select('user_id')
    .eq('role', 'resident')
    .eq('barangay_id', me.barangay_id);
  if (residentsError) return res.status(500).json({ error: residentsError.message });
  const residentIds = residents.map((r) => r.user_id);

  const { data: allBookings, error: bookingsError } = await supabase
    .from('Booking')
    .select('status, session_type, schedule, User(barangay_id)');
  if (bookingsError) return res.status(500).json({ error: bookingsError.message });
  const periodBookings = allBookings.filter((b) => {
    if (b.User?.barangay_id !== me.barangay_id) return false;
    const d = new Date(b.schedule);
    return d >= periodStart && d < periodEnd;
  });

  const { data: periodCredits, error: creditsError } = await supabase
    .from('Care_Credit')
    .select('amount, created_at')
    .eq('barangay_id', me.barangay_id)
    .gte('created_at', periodStart.toISOString())
    .lt('created_at', periodEnd.toISOString());
  if (creditsError) return res.status(500).json({ error: creditsError.message });

  let currentMoodByResident, previousMoodByResident;
  try {
    [currentMoodByResident, previousMoodByResident] = await Promise.all([
      getMoodInWindowByResident(periodStart, periodEnd),
      getMoodInWindowByResident(previousPeriodStart, periodStart),
    ]);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }

  const wellnessIndex = wellnessIndexFrom(residentIds, currentMoodByResident);
  const wellnessIndexPrevious = wellnessIndexFrom(residentIds, previousMoodByResident);

  res.json({
    barangay,
    period_label: periodLabel,
    resident_count: residentIds.length,
    sessions_requested: periodBookings.length,
    sessions_confirmed: periodBookings.filter((b) => b.status === 'confirmed').length,
    crisis_escalations: periodBookings.filter((b) => b.session_type === 'crisis').length,
    wellness_index: wellnessIndex,
    wellness_index_previous: wellnessIndexPrevious,
    wellness_index_delta: wellnessIndex != null && wellnessIndexPrevious != null ? wellnessIndex - wellnessIndexPrevious : null,
    care_credits_distributed: periodCredits.reduce((sum, c) => sum + Number(c.amount), 0),
  });
});

// GET /lgu/me/ai-effectiveness — real data behind the AI Effectiveness
// Tracker, scoped to this barangay's own residents:
//   - Detection: Voice Journal's risk_flag + the AI Crisis Companion's
//     AI_Detection_Log, combined. Labeled "detection rate", not "accuracy" --
//     there's no human-confirmed ground truth anywhere in this app to measure
//     true accuracy against, so claiming one would be fabricated.
//   - Escalation outcomes: real Booking rows with session_type = 'crisis'
//     (matched immediately), by status, plus Crisis_Requests rows (queued --
//     nobody was available) -- see escalateCrisis().
//   - Ratings: real AI_Rating rows residents submitted themselves.
app.get('/lgu/me/ai-effectiveness', requireAuth, requireRole('lgu'), async (req, res) => {
  const { data: me, error: meError } = await supabase
    .from('User')
    .select('barangay_id')
    .eq('user_id', req.user.user_id)
    .single();
  if (meError || !me) return res.status(404).json({ error: 'Account not found' });

  const { data: residents, error: residentsError } = await supabase
    .from('User')
    .select('user_id')
    .eq('role', 'resident')
    .eq('barangay_id', me.barangay_id);
  if (residentsError) return res.status(500).json({ error: residentsError.message });
  const residentIds = residents.map((r) => r.user_id);
  const idFilter = residentIds.length ? residentIds : [0];

  const [journalRes, chatLogRes, ratingRes, bookingRes, queueRes] = await Promise.all([
    supabase.from('Voice_Journal').select('risk_flag').in('user_id', idFilter),
    supabase.from('AI_Detection_Log').select('crisis_detected').in('user_id', idFilter),
    supabase.from('AI_Rating').select('rating').in('user_id', idFilter),
    supabase.from('Booking').select('status').in('resident_id', idFilter).eq('session_type', 'crisis'),
    supabase.from('Crisis_Requests').select('status').in('user_id', idFilter),
  ]);
  for (const r of [journalRes, chatLogRes, ratingRes, bookingRes, queueRes]) {
    if (r.error) return res.status(500).json({ error: r.error.message });
  }

  const journalEntries = journalRes.data;
  const chatTurns = chatLogRes.data;
  const ratings = ratingRes.data;
  const crisisBookings = bookingRes.data;
  const queuedRequests = queueRes.data;

  const journalFlagged = journalEntries.filter((j) => j.risk_flag).length;
  const chatFlagged = chatTurns.filter((c) => c.crisis_detected).length;
  const totalChecked = journalEntries.length + chatTurns.length;
  const totalFlagged = journalFlagged + chatFlagged;

  const ratingCount = ratings.length;
  const ratingAverage = ratingCount > 0
    ? Math.round((ratings.reduce((sum, r) => sum + r.rating, 0) / ratingCount) * 10) / 10
    : null;
  const ratingDistribution = [1, 2, 3, 4, 5].map((star) => ({
    star,
    count: ratings.filter((r) => r.rating === star).length,
  }));

  res.json({
    detection: {
      voice_journal: { total: journalEntries.length, flagged: journalFlagged },
      companion_chat: { total: chatTurns.length, flagged: chatFlagged },
      total_checked: totalChecked,
      total_flagged: totalFlagged,
      flag_rate: totalChecked > 0 ? Math.round((totalFlagged / totalChecked) * 100) : null,
    },
    escalations: {
      matched: crisisBookings.length,
      matched_by_status: {
        confirmed: crisisBookings.filter((b) => b.status === 'confirmed').length,
        pending: crisisBookings.filter((b) => b.status === 'pending').length,
        cancelled: crisisBookings.filter((b) => b.status === 'cancelled').length,
        declined: crisisBookings.filter((b) => b.status === 'declined').length,
      },
      queued: queuedRequests.length,
      total: crisisBookings.length + queuedRequests.length,
    },
    ratings: {
      count: ratingCount,
      average: ratingAverage,
      distribution: ratingDistribution,
    },
  });
});

// Resource Allocation, Psychologist Directory engagement and Data Governance
// for barangay accounts live in lguInsights.js.
require('./lguInsights').createLguInsights({
  supabase, app, requireAuth, requireRole, getOwnBarangayId, optionalConsentsOf,
  getPolicyState: (a) => getPolicyState(a), consentIsCurrent: (r, st) => consentIsCurrent(r, st),
});

// GET /lgu/me/residents — the logged-in LGU's own barangay residents, with
// their latest check-in date and flag status. Real names are shown here
// (unlike the psychologist-facing anonymization) since this IS the local
// government responsible for these specific named residents.
app.get('/lgu/me/residents', requireAuth, requireRole('lgu'), async (req, res) => {
  const { data: me, error: meError } = await supabase
    .from('User')
    .select('barangay_id')
    .eq('user_id', req.user.user_id)
    .single();
  if (meError || !me) return res.status(404).json({ error: 'Account not found' });

  const { data: residents, error: residentsError } = await supabase
    .from('User')
    .select('user_id, name, email, status, created_at')
    .eq('role', 'resident')
    .eq('barangay_id', me.barangay_id)
    .order('name', { ascending: true });
  if (residentsError) return res.status(500).json({ error: residentsError.message });

  let safetyFlagByResident, moodByResident, manualFlagByResident;
  try {
    [safetyFlagByResident, moodByResident, manualFlagByResident] = await Promise.all([
      getLatestSafetyFlagByResident(),
      getRecentMoodByResident(),
      getActiveManualFlagsByResident(),
    ]);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }

  const residentIds = residents.map((r) => r.user_id);
  const { data: lastMoodDates, error: moodDatesError } = await supabase
    .from('Mood_Entry')
    .select('user_id, entry_date')
    .in('user_id', residentIds.length ? residentIds : [0])
    .order('entry_date', { ascending: false });
  if (moodDatesError) return res.status(500).json({ error: moodDatesError.message });
  const lastCheckInByUser = new Map();
  for (const m of lastMoodDates) {
    if (!lastCheckInByUser.has(m.user_id)) lastCheckInByUser.set(m.user_id, m.entry_date);
  }

  let openCases = new Map();
  try { openCases = await risk.openCasesByResident(me.barangay_id); } catch { /* case tables not set up yet */ }

  res.json(residents.map((r) => {
    const manualFlag = manualFlagByResident.get(r.user_id);
    const autoFlagged = safetyFlagByResident.get(r.user_id) === true;
    const kase = openCases.get(r.user_id);
    return {
      resident_ref: risk.refId(r.user_id),
      case_id: kase?.case_id || null,
      case_priority: kase?.priority || null,
      case_status: kase?.status || null,
      case_status_label: kase ? risk.STATUS_LABEL[kase.status] : null,
      assigned_to: kase?.assigned_to || null,
      user_id: r.user_id,
      name: r.name,
      email: r.email,
      status: r.status,
      created_at: r.created_at,
      last_check_in: lastCheckInByUser.get(r.user_id) || null,
      recent_mood_level: moodByResident.get(r.user_id) ?? null,
      auto_flagged: autoFlagged,
      manually_flagged: !!manualFlag,
      manual_flag_reason: manualFlag?.reason || null,
      flagged: autoFlagged || !!manualFlag,
    };
  }));
});

// POST /lgu/me/residents/:residentId/flag — "Flag High-Risk Cases": a manual
// flag the LGU raises itself (a field report, a home visit), independent of
// the resident's own check-in. body: { reason } optional. Upserts: raising a
// flag on an already-actively-flagged resident just updates the reason.
app.post('/lgu/me/residents/:residentId/flag', requireAuth, requireRole('lgu'), async (req, res) => {
  const { reason } = req.body;
  const residentId = Number(req.params.residentId);

  const { data: me, error: meError } = await supabase
    .from('User')
    .select('barangay_id')
    .eq('user_id', req.user.user_id)
    .single();
  if (meError || !me) return res.status(404).json({ error: 'Account not found' });

  const { data: resident, error: residentError } = await supabase
    .from('User')
    .select('user_id, barangay_id')
    .eq('user_id', residentId)
    .eq('role', 'resident')
    .single();
  if (residentError || !resident) return res.status(404).json({ error: 'Resident not found' });
  if (resident.barangay_id !== me.barangay_id) {
    return res.status(403).json({ error: 'This resident is not registered under your barangay' });
  }

  const { data: existing } = await supabase
    .from('LGU_Risk_Flag')
    .select('flag_id')
    .eq('resident_id', residentId)
    .eq('status', 'active')
    .maybeSingle();

  if (existing) {
    const { data, error } = await supabase
      .from('LGU_Risk_Flag')
      .update({ reason: reason || null })
      .eq('flag_id', existing.flag_id)
      .select();
    if (error) return res.status(500).json({ error: error.message });
    return res.json(data[0]);
  }

  const { data, error } = await supabase
    .from('LGU_Risk_Flag')
    .insert([{ resident_id: residentId, barangay_id: me.barangay_id, flagged_by: req.user.user_id, reason: reason || null }])
    .select();
  if (error) return res.status(500).json({ error: error.message });
  risk.raiseForResident(residentId);
  res.status(201).json(data[0]);
});

// DELETE /lgu/me/residents/:residentId/flag — resolves the active manual
// flag (if any). The automatic safety_flag signal, if present, is untouched
// -- this only clears the LGU's own manual judgment call.
app.delete('/lgu/me/residents/:residentId/flag', requireAuth, requireRole('lgu'), async (req, res) => {
  const residentId = Number(req.params.residentId);

  const { data: me, error: meError } = await supabase
    .from('User')
    .select('barangay_id')
    .eq('user_id', req.user.user_id)
    .single();
  if (meError || !me) return res.status(404).json({ error: 'Account not found' });

  const { data: existing, error: existingError } = await supabase
    .from('LGU_Risk_Flag')
    .select('flag_id, barangay_id')
    .eq('resident_id', residentId)
    .eq('status', 'active')
    .maybeSingle();
  if (existingError) return res.status(500).json({ error: existingError.message });
  if (!existing) return res.status(404).json({ error: 'No active flag for this resident' });
  if (existing.barangay_id !== me.barangay_id) {
    return res.status(403).json({ error: 'This resident is not registered under your barangay' });
  }

  const { error } = await supabase
    .from('LGU_Risk_Flag')
    .update({ status: 'resolved', resolved_at: new Date().toISOString() })
    .eq('flag_id', existing.flag_id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ resolved: true });
});

// POST /lgu/me/care-credits/issue — like /care-credits/allocate, but for the
// LGU role: always scoped to the caller's own barangay, never a barangay_id
// from the request body. body: { resident_id } to fund just one (must belong
// to this barangay), or {} / { all: true } to fund every resident here.
app.post('/lgu/me/care-credits/issue', requireAuth, requireRole('lgu'), async (req, res) => {
  const { resident_id, amount } = req.body;

  const numericAmount = Number(amount);
  if (!amount || Number.isNaN(numericAmount) || numericAmount <= 0) {
    return res.status(400).json({ error: 'amount must be a positive number' });
  }

  const { data: me, error: meError } = await supabase
    .from('User')
    .select('barangay_id')
    .eq('user_id', req.user.user_id)
    .single();
  if (meError || !me) return res.status(404).json({ error: 'Account not found' });

  const handleAllocationError = (error, res) => {
    if (error.message === 'RESIDENT_NOT_FOUND') return res.status(404).json({ error: 'Resident not found' });
    if (error.message === 'SUBSCRIPTION_INACTIVE') return res.status(400).json({ error: "Your barangay's subscription is not active" });
    if (error.message === 'NO_BUDGET_FOR_BARANGAY') return res.status(400).json({ error: 'Your barangay has no funded budget yet' });
    if (error.message === 'INSUFFICIENT_BUDGET') return res.status(400).json({ error: 'Insufficient remaining budget' });
    return res.status(500).json({ error: error.message });
  };

  if (numericAmount > 100000 || Math.round(numericAmount * 100) !== numericAmount * 100) {
    return res.status(400).json({ error: 'Enter an amount up to ₱100,000 with at most 2 decimals' });
  }
  // A reference for this issuance, saved on every credit it creates, plus who issued it.
  const reference = `CC-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const startedAt = new Date(Date.now() - 2000).toISOString();
  const tagCredits = async (filter) => {
    let q = supabase.from('Care_Credit').update({ issued_by: req.user.user_id, reference }).eq('barangay_id', me.barangay_id).is('reference', null).gte('created_at', startedAt).eq('amount', numericAmount);
    q = filter(q);
    const { error } = await q;
    if (error && !/issued_by|reference/.test(error.message)) console.warn('[credits] tag failed:', error.message);
  };
  const audit = () => writeAudit({ actor: req.user, action: `Issued Care Credits (₱${numericAmount.toLocaleString()} each, ref ${reference})`, resourceType: 'care_credit', resourceId: resident_id ? Number(resident_id) : null });

  if (resident_id) {
    const { data: resident, error: residentError } = await supabase
      .from('User')
      .select('user_id, barangay_id, status, name')
      .eq('user_id', resident_id)
      .eq('role', 'resident')
      .single();
    if (residentError || !resident) return res.status(404).json({ error: 'Resident not found' });
    if (resident.barangay_id !== me.barangay_id) {
      return res.status(403).json({ error: 'This resident is not registered under your barangay' });
    }
    if (resident.status && String(resident.status).toLowerCase() !== 'active') {
      return res.status(409).json({ error: `${resident.name}'s account is ${resident.status}, so Care Credits can't be issued to it.` });
    }

    const { data, error } = await supabase.rpc('allocate_care_credit_single', {
      p_resident_id: resident_id,
      p_amount: numericAmount,
    });
    if (error) return handleAllocationError(error, res);
    await tagCredits((q) => q.eq('resident_id', Number(resident_id)));
    audit();
    sendNotifications({
      user_id: Number(resident_id), title: 'Care Credit received',
      body: `Your barangay gave you a ₱${numericAmount.toLocaleString()} Care Credit. You can use it to pay for a counseling session.`,
      link: '/booking', topic: 'credits', category: 'success',
    });
    return res.status(201).json({ credits_issued: 1, total_amount: numericAmount, credits: [data], reference, issued_by: req.user.name || null, issued_at: new Date().toISOString() });
  }

  const { data, error } = await supabase.rpc('allocate_care_credits_bulk', {
    p_barangay_id: me.barangay_id,
    p_amount: numericAmount,
  });
  if (error) return handleAllocationError(error, res);
  await tagCredits((q) => q);
  audit();
  if (data && typeof data === 'object') { data.reference = reference; data.issued_by = req.user.name || null; }
  const issued = Array.isArray(data?.credits) ? data.credits : [];
  if (issued.length) {
    sendNotifications(issued.filter((c) => c.resident_id).map((c) => ({
      user_id: c.resident_id, title: 'Care Credit received',
      body: `Your barangay gave you a ₱${Number(c.amount || numericAmount).toLocaleString()} Care Credit. You can use it to pay for a counseling session.`,
      link: '/booking', topic: 'credits', category: 'success',
    })));
  }
  res.status(201).json(data);
});

const HEATMAP_RANGE_DAYS = { week: 7, month: 30, quarter: 90 };

// Small-group safeguard for city-wide monitoring: a barangay needs at least
// this many MONITORED residents before its level is rated or its flag counts
// are shown, so a level like "1 of 1 flagged" can never point at one person.
const MIN_MONITORED = 5;

// Reads every row of a query in pages of 1,000 (Supabase's per-request cap).
async function fetchAllRows(build) {
  const rows = [];
  for (let page = 0; page < 100; page += 1) {
    const { data, error } = await build().range(page * 1000, page * 1000 + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return rows;
}

// Shared by the LGU citywide overview and the Admin heatmap. For each
// barangay, over the selected window (and the same-length window before it):
//   registered  residents registered in the barangay
//   monitored   residents who took part in wellness monitoring in the window:
//               logged a mood check-in or took an assessment (plus anyone the
//               barangay has manually flagged -- an ongoing status)
//   flagged     monitored residents whose assessment raised a safety flag in
//               the window, or who are manually flagged
//   active      residents who logged at least one mood check-in in the window
// The level is flagged / monitored. With fewer than MIN_MONITORED monitored
// residents the level is "limited" (too few to rate) and flag counts are
// withheld -- except for the caller's own barangay (exceptBarangayId), whose
// administrator already sees its flagged residents in Manage Residents.
const { barangayLocation } = require('./barangayGeo');
async function computeCitywideOverview(rangeDays, { exceptBarangayId = null } = {}) {
  const { data: barangays, error: barangaysError } = await supabase
    .from('Barangay').select('barangay_id, name, city').order('name');
  if (barangaysError) throw barangaysError;
  const { data: residents, error: residentsError } = await supabase
    .from('User').select('user_id, barangay_id').eq('role', 'resident');
  if (residentsError) throw residentsError;

  const now = Date.now();
  const windowStart = new Date(now - rangeDays * 86400000);
  const prevStart = new Date(now - 2 * rangeDays * 86400000);
  const day = (d) => d.toISOString().slice(0, 10);

  const [assessments, moods] = await Promise.all([
    fetchAllRows(() => supabase.from('Assessment_Result').select('user_id, created_at, safety_flag')
      .gte('created_at', prevStart.toISOString()).order('created_at')),
    fetchAllRows(() => supabase.from('Mood_Entry').select('user_id, entry_date')
      .gte('entry_date', day(prevStart)).order('entry_date')),
  ]);
  const manualFlagByResident = await getActiveManualFlagsByResident();

  const inCur = (iso) => new Date(iso) >= windowStart;
  const cur = { monitored: new Set(), flagged: new Set(), active: new Set(), flagEvents: new Map() };
  const prev = { monitored: new Set(), flagged: new Set(), active: new Set() };
  for (const a of assessments) {
    const bucket = inCur(a.created_at) ? cur : prev;
    bucket.monitored.add(a.user_id);
    if (a.safety_flag) {
      bucket.flagged.add(a.user_id);
      if (bucket === cur) cur.flagEvents.set(a.user_id, (cur.flagEvents.get(a.user_id) || 0) + 1);
    }
  }
  for (const m of moods) {
    const bucket = m.entry_date >= day(windowStart) ? cur : prev;
    bucket.monitored.add(m.user_id);
    bucket.active.add(m.user_id);
  }

  const residentsByBarangay = new Map();
  for (const r of residents) {
    if (!residentsByBarangay.has(r.barangay_id)) residentsByBarangay.set(r.barangay_id, []);
    residentsByBarangay.get(r.barangay_id).push(r.user_id);
  }

  return barangays.map((b) => {
    const ids = residentsByBarangay.get(b.barangay_id) || [];
    const monitored = ids.filter((id) => cur.monitored.has(id) || manualFlagByResident.has(id));
    const flagged = ids.filter((id) => cur.flagged.has(id) || manualFlagByResident.has(id));
    const active = ids.filter((id) => cur.active.has(id)).length;
    const prevMonitored = ids.filter((id) => prev.monitored.has(id)).length;
    const prevFlagged = ids.filter((id) => prev.flagged.has(id)).length; // assessment flags only (manual flags have no date)
    const curAssessFlagged = ids.filter((id) => cur.flagged.has(id)).length;
    const own = exceptBarangayId != null && Number(b.barangay_id) === Number(exceptBarangayId);
    const limited = monitored.length > 0 && monitored.length < MIN_MONITORED;
    const hide = limited && !own;
    let band = monitored.length === 0 ? 'no_data' : riskBandFor(flagged.length, monitored.length);
    if (limited && !own) band = 'limited';
    const rate = (f, m) => (m >= MIN_MONITORED ? Math.round((f / m) * 100) : null);
    return {
      barangay_id: b.barangay_id,
      name: b.name,
      city: b.city,
      ...barangayLocation(b.name), // map pin (geography only)
      resident_count: ids.length,
      monitored_count: monitored.length,
      active_count: active,
      high_risk_count: hide ? null : flagged.length,
      recent_flag_count: hide ? null : monitored.reduce((sum, id) => sum + (cur.flagEvents.get(id) || 0), 0),
      flagged_rate: hide ? null : rate(flagged.length, monitored.length),
      // Change in the share of monitored residents with an assessment safety
      // flag, vs the previous window (both windows need enough residents).
      previous_flagged_rate: rate(prevFlagged, prevMonitored),
      current_assessment_flag_rate: rate(curAssessFlagged, monitored.length),
      engagement_rate: ids.length >= MIN_MONITORED ? Math.round((active / ids.length) * 100) : null,
      suppressed: hide,
      risk_band: band,
      min_group_size: MIN_MONITORED,
    };
  });
}

// Aggregated wellness-monitoring analytics for ONE barangay over a window
// (week / month / quarter) and the same-length window before it. Used by the
// Barangay Administrator for their own barangay (GET /lgu/me/monitoring) and
// by the Super Admin for any barangay (GET /admin/barangays/:id/analytics).
// Counts and percentages only -- never names, entries, conversations,
// assessment answers or notes. Counts of PEOPLE below MIN_MONITORED are
// reported as "Fewer than 5", and percentages need at least MIN_MONITORED
// residents behind them.
//   registered  residents registered in the barangay
//   monitored   residents who logged a mood check-in or took an assessment in
//               the window, plus anyone the barangay manually flagged
//   active      residents who logged at least one mood check-in
//   flagged     monitored residents with an assessment safety flag in the
//               window, or manually flagged by the barangay
async function computeBarangayAnalytics(barangayId, rangeKey) {
  const rangeDays = HEATMAP_RANGE_DAYS[rangeKey];
  const { data: barangay } = await supabase.from('Barangay').select('barangay_id, name, city').eq('barangay_id', barangayId).maybeSingle();
  if (!barangay) return null;
  const { data: residents, error: rErr } = await supabase.from('User').select('user_id').eq('role', 'resident').eq('barangay_id', barangayId);
  if (rErr) throw rErr;
  const ids = residents.map((r) => r.user_id);
  const idFilter = ids.length ? ids : [0];

  const TZ = 'Asia/Manila';
  const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: TZ });
  const addDays = (s, n) => ymd(new Date(new Date(`${s}T12:00:00+08:00`).getTime() + n * 86400000));
  const fmt = (s, o) => new Date(`${s}T12:00:00+08:00`).toLocaleDateString('en-PH', { timeZone: TZ, ...o });
  const iso = (s) => new Date(`${s}T00:00:00+08:00`).toISOString();
  const today = ymd(new Date());
  const curStart = addDays(today, -(rangeDays - 1));
  const prevStart = addDays(curStart, -rangeDays);
  const prevEnd = addDays(curStart, -1);
  const monday = addDays(today, -((new Date(`${today}T12:00:00+08:00`).getUTCDay() + 6) % 7));
  const firstWeek = addDays(monday, -7 * 11);
  const sixMonthsAgo = (() => { const d = new Date(`${today.slice(0, 7)}-01T12:00:00+08:00`); d.setUTCMonth(d.getUTCMonth() - 5); return ymd(d); })();
  const earliest = [firstWeek, sixMonthsAgo, prevStart].sort()[0];

  const [moods, assessments, journals, chatChecks, crisisBookings, crisisQueue, escalations] = await Promise.all([
    fetchAllRows(() => supabase.from('Mood_Entry').select('user_id, entry_date, mood_level, mood_label').in('user_id', idFilter).gte('entry_date', earliest).order('entry_date')),
    fetchAllRows(() => supabase.from('Assessment_Result').select('user_id, created_at, overall_band, safety_flag').in('user_id', idFilter).gte('created_at', iso(prevStart)).order('created_at')),
    fetchAllRows(() => supabase.from('Voice_Journal').select('user_id, created_at, risk_flag').in('user_id', idFilter).gte('created_at', iso(prevStart)).order('created_at')),
    fetchAllRows(() => supabase.from('AI_Detection_Log').select('user_id, crisis_detected, created_at').in('user_id', idFilter).gte('created_at', iso(prevStart)).order('created_at')),
    fetchAllRows(() => supabase.from('Booking').select('resident_id, status, schedule').in('resident_id', idFilter).eq('session_type', 'crisis').gte('schedule', iso(prevStart)).order('schedule')),
    fetchAllRows(() => supabase.from('Crisis_Requests').select('user_id, status, created_at').in('user_id', idFilter).gte('created_at', iso(prevStart)).order('created_at')),
    fetchAllRows(() => supabase.from('Emergency_Escalation').select('created_at, Booking!inner(resident_id)').in('Booking.resident_id', idFilter).gte('created_at', iso(prevStart)).order('created_at')).catch(() => []),
  ]);
  const manualAll = await getActiveManualFlagsByResident();
  const manual = new Set(ids.filter((id) => manualAll.has(id)));

  const people = (n) => (n > 0 && n < MIN_MONITORED ? { value: null, label: `Fewer than ${MIN_MONITORED}` } : { value: n, label: String(n) });
  const pct = (part, whole) => (whole >= MIN_MONITORED ? Math.round((part / whole) * 100) : null);
  const uniq = (rows, key = 'user_id') => new Set(rows.map((r) => r[key])).size;
  const inDay = (d, a, b) => d >= a && d <= b;
  const inIso = (t, a, b) => inDay(ymd(new Date(t)), a, b);

  // Everything for one window [a, b].
  const windowStats = (a, b) => {
    const wm = moods.filter((m) => inDay(m.entry_date, a, b));
    const wa = assessments.filter((x) => inIso(x.created_at, a, b));
    const wj = journals.filter((x) => inIso(x.created_at, a, b));
    const wc = chatChecks.filter((x) => inIso(x.created_at, a, b));
    const wb = crisisBookings.filter((x) => inIso(x.schedule, a, b));
    const wq = crisisQueue.filter((x) => inIso(x.created_at, a, b));
    const we = escalations.filter((x) => inIso(x.created_at, a, b));
    const monitoredSet = new Set([...wm.map((m) => m.user_id), ...wa.map((x) => x.user_id), ...manual]);
    const assessFlagged = new Set(wa.filter((x) => x.safety_flag).map((x) => x.user_id));
    const flaggedSet = new Set([...assessFlagged, ...manual]);
    const assessed = uniq(wa);
    const latest = new Map();
    for (const m of wm) latest.set(m.user_id, Number(m.mood_level));
    const levels = [...latest.values()];
    return {
      active: uniq(wm),
      monitored: monitoredSet.size,
      flagged: flaggedSet.size,
      check_ins: wm.length,
      assessments: wa.length,
      assessed,
      assessment_flagged: assessFlagged.size,
      elevated: uniq(wa.filter((x) => x.overall_band === 'elevated')),
      wellness_index: levels.length >= MIN_MONITORED ? Math.round((levels.filter((v) => v >= 3).length / levels.length) * 100) : null,
      journal_entries: wj.length,
      journal_flagged: wj.filter((j) => j.risk_flag).length,
      companion_flagged: wc.filter((c) => c.crisis_detected).length,
      crisis_sessions: wb.length,
      crisis_queue: wq.length,
      escalations: we.length,
      crisis_people: new Set([...wb.map((x) => x.resident_id), ...wq.map((x) => x.user_id)]).size,
      moods: wm,
    };
  };
  const cur = windowStats(curStart, today);
  const prev = windowStats(prevStart, prevEnd);

  // Monitoring level: flagged / monitored. No monitored residents = no data
  // (which is NOT the same as no distress).
  let level = cur.monitored === 0 ? 'no_data' : riskBandFor(cur.flagged, cur.monitored);
  const limitedSample = cur.monitored > 0 && cur.monitored < MIN_MONITORED;

  const weekly = [];
  for (let i = 0; i < 12; i += 1) {
    const start = addDays(firstWeek, 7 * i);
    const end = addDays(start, 6);
    const rows = moods.filter((m) => inDay(m.entry_date, start, end));
    const latest = new Map();
    for (const m of rows) latest.set(m.user_id, Number(m.mood_level));
    const levels = [...latest.values()];
    const prevMonth = i > 0 ? addDays(firstWeek, 7 * (i - 1)).slice(5, 7) : null;
    weekly.push({
      label: prevMonth === start.slice(5, 7) ? fmt(start, { day: 'numeric' }) : fmt(start, { month: 'short', day: 'numeric' }),
      range_label: `${fmt(start, { month: 'short', day: 'numeric' })} – ${fmt(end, { month: 'short', day: 'numeric', year: 'numeric' })}${end > today ? ' (so far)' : ''}`,
      active_residents: latest.size,
      check_ins: rows.length,
      wellness_index: levels.length >= MIN_MONITORED ? Math.round((levels.filter((v) => v >= 3).length / levels.length) * 100) : null,
    });
  }
  const monthly = [];
  for (let i = 0; i < 6; i += 1) {
    const d = new Date(`${sixMonthsAgo}T12:00:00+08:00`);
    d.setUTCMonth(d.getUTCMonth() + i);
    const month = ymd(d).slice(0, 7);
    const rows = moods.filter((m) => m.entry_date.slice(0, 7) === month);
    monthly.push({
      label: fmt(`${month}-01`, { month: 'short' }),
      range_label: `${fmt(`${month}-01`, { month: 'long', year: 'numeric' })}${month === today.slice(0, 7) ? ' (so far)' : ''}`,
      active_residents: uniq(rows),
      check_ins: rows.length,
    });
  }

  const moodCounts = {};
  for (const m of cur.moods) moodCounts[m.mood_label || 'Unlabeled'] = (moodCounts[m.mood_label || 'Unlabeled'] || 0) + 1;
  const moodDistribution = cur.active >= MIN_MONITORED
    ? Object.entries(moodCounts).sort((a, b) => b[1] - a[1]).map(([mood, count]) => ({ mood, share: Math.round((count / cur.check_ins) * 100) }))
    : null;

  const side = (s) => ({
    active_residents: s.active,
    monitored_residents: s.monitored,
    mood_check_ins: s.check_ins,
    assessments_taken: s.assessments,
    flagged_residents: people(s.flagged),
    flagged_rate: pct(s.flagged, s.monitored),
    assessment_flag_rate: pct(s.assessment_flagged, s.assessed),
    elevated_band_rate: pct(s.elevated, s.assessed),
    engagement_rate: ids.length >= MIN_MONITORED ? Math.round((s.active / ids.length) * 100) : null,
    wellness_index: s.wellness_index,
  });

  return {
    barangay,
    range: rangeKey,
    period: { from: fmt(curStart, { month: 'short', day: 'numeric' }), to: fmt(today, { month: 'short', day: 'numeric', year: 'numeric' }), days: rangeDays },
    previous_period: { from: fmt(prevStart, { month: 'short', day: 'numeric' }), to: fmt(prevEnd, { month: 'short', day: 'numeric', year: 'numeric' }) },
    min_group_size: MIN_MONITORED,
    registered_residents: ids.length,
    level,
    limited_sample: limitedSample,
    current: side(cur),
    previous: side(prev),
    weekly,
    monthly,
    mood_distribution: moodDistribution,
    distress: {
      residents_assessed: people(cur.assessed),
      assessment_flagged_residents: people(cur.assessment_flagged),
      manually_flagged_residents: people(manual.size),
      journal_entries: cur.journal_entries,
      journal_entries_flagged: cur.journal_flagged,
      previous_journal_entries_flagged: prev.journal_flagged,
      companion_messages_flagged: cur.companion_flagged,
      previous_companion_messages_flagged: prev.companion_flagged,
    },
    crisis: {
      crisis_sessions: cur.crisis_sessions,
      crisis_queue_requests: cur.crisis_queue,
      psychologist_escalations: cur.escalations,
      residents_in_crisis_workflows: people(cur.crisis_people),
      previous_crisis_sessions: prev.crisis_sessions + prev.crisis_queue,
    },
  };
}

// Resident risk alerts, case management and psychologist referrals (server/riskCases.js).
const risk = require('./riskCases').createRiskModule({
  supabase, app, requireAuth, requireRole, getOwnBarangayId, getLguUserIdForBarangay, notifyUser,
});

// Period-filtered data for the barangay Export Report dialog (lguExports.js).
require('./lguExports').createLguExports({
  supabase, app, requireAuth, requireRole, getOwnBarangayId, fetchAllRows: (b) => fetchAllRows(b),
  wellnessIndexFrom, minGroupSize: MIN_GROUP_SIZE, getActiveManualFlagsByResident: () => getActiveManualFlagsByResident(),
  activityLabel: require('./lguInsights').activityLabel, riskStatusLabel: risk.STATUS_LABEL,
});

// GET /lgu/me/monitoring?range=week|month|quarter -- the Barangay
// Administrator's own barangay only (taken from their account, never from
// the request).
app.get('/lgu/me/monitoring', requireAuth, requireRole('lgu'), async (req, res) => {
  const rangeKey = HEATMAP_RANGE_DAYS[req.query.range] ? req.query.range : 'week';
  try {
    const barangayId = await getOwnBarangayId(req.user.user_id);
    if (!barangayId) return res.status(404).json({ error: 'Account not found' });
    const out = await computeBarangayAnalytics(barangayId, rangeKey);
    if (!out) return res.status(404).json({ error: 'Barangay not found' });
    res.json(out);
  } catch (err) {
    console.error('[lgu monitoring]', err.message);
    res.status(500).json({ error: 'Could not load monitoring data.' });
  }
});

// GET /admin/barangays/:id/analytics?range=week|month|quarter -- the same
// aggregated view for any barangay, for the Super Admin.
app.get('/admin/barangays/:id/analytics', requireAuth, requireRole('admin'), async (req, res) => {
  const rangeKey = HEATMAP_RANGE_DAYS[req.query.range] ? req.query.range : 'week';
  try {
    const out = await computeBarangayAnalytics(Number(req.params.id), rangeKey);
    if (!out) return res.status(404).json({ error: 'Barangay not found' });
    res.json(out);
  } catch (err) {
    console.error('[admin analytics]', err.message);
    res.status(500).json({ error: 'Could not load barangay analytics.' });
  }
});


// ===========================================================================
// Subscription lifecycle: manual renewal with admin approval.
// See db/subscription_renewals.sql.
//
//   Barangay picks a plan -> request (pending)
//   Admin approves        -> approved (payment still required) | scheduled (free plan)
//   Barangay submits payment details (optional) -> admin verifies -> scheduled
//   Current term ends     -> activate_subscription_request(): new term + plan
//                            Care Credits added to the Budget exactly once
//   No scheduled renewal  -> expire_subscription(): status 'expired', no new
//                            funding / Care Credit issuance (the existing
//                            SUBSCRIPTION_INACTIVE checks), nothing deleted.
// Nothing is ever auto-charged or auto-renewed. The lifecycle runs on a server
// timer and again (scoped) before every subscription read, so status is
// always computed from real server-side dates.
// ===========================================================================
const SUB_REMINDER_DAYS = [30, 15, 7];
const SUB_EXPIRING_SOON_DAYS = 30;
const OPEN_REQUEST_STATUSES = ['pending', 'approved', 'scheduled'];
const SUB_MIN_REASON = 5;
const DAY_MS = 86400000;

const fmtSubDate = (d) => (d ? new Date(d).toLocaleDateString('en-PH', { month: 'long', day: 'numeric', year: 'numeric' }) : '');

function subscriptionMigrationError(error) {
  return /Subscription_Request|Subscription_Credit_Issuance|Subscription_Reminder|activate_subscription_request|expire_subscription|features/i.test(error?.message || '')
    ? 'The subscription renewal migration has not been run yet (db/subscription_renewals.sql).'
    : error?.message;
}

async function logSubscriptionHistory(row) {
  const { error } = await supabase.from('Subscription_History').insert([row]);
  if (error) console.error('[subscription] history log failed:', error.message);
}

async function notifyBarangay(barangayId, title, body) {
  const lguUserId = await getLguUserIdForBarangay(barangayId);
  if (!lguUserId) return;
  const { error } = await sendNotifications([{
    user_id: lguUserId, type: 'system', title, body, link: '/lgu/subscription', read: false,
  }]);
  if (error) console.error('[subscription] notify barangay failed:', error.message);
}

async function notifySubscriptionAdmins(title, body) {
  const { data: admins } = await supabase.from('User').select('user_id').eq('role', 'admin');
  if (!admins?.length) return;
  const { error } = await sendNotifications(admins.map((a) => ({
    user_id: a.user_id, type: 'system', title, body, link: '/admin/subscriptions', read: false,
  })));
  if (error) console.error('[subscription] notify admins failed:', error.message);
}

async function barangayNameOf(barangayId) {
  const { data } = await supabase.from('Barangay').select('name').eq('barangay_id', barangayId).maybeSingle();
  return data?.name ? `Barangay ${String(data.name).replace(/^Barangay\s+/i, '')}` : `Barangay #${barangayId}`;
}

function daysUntil(date, now = new Date()) {
  return Math.ceil((new Date(date) - now) / DAY_MS);
}

// The status a person should see. Stored statuses are active / expired /
// cancelled / inactive; "Expiring Soon" and "Pending Renewal" are derived.
function subscriptionDisplayStatus(sub, openRequest, now = new Date()) {
  if (!sub || !sub.status || sub.status === 'inactive') return 'none';
  if (sub.status === 'cancelled') return 'cancelled';
  if (sub.status === 'expired' || sub.status === 'past_due') return 'expired';
  if (sub.expires_at && daysUntil(sub.expires_at, now) <= SUB_EXPIRING_SOON_DAYS) {
    return openRequest ? 'pending_renewal' : 'expiring_soon';
  }
  return 'active';
}

async function activateRequest(requestId) {
  const { data, error } = await supabase.rpc('activate_subscription_request', { p_request_id: requestId });
  if (error) {
    // Expected races / not-yet states are not failures.
    if (!/REQUEST_NOT_SCHEDULED|CURRENT_STILL_ACTIVE|PAYMENT_NOT_VERIFIED|duplicate key/i.test(error.message)) {
      console.error('[subscription] activation failed:', error.message);
    }
    return null;
  }
  const result = Array.isArray(data) ? data[0] : data;
  if (!result) return null;
  // The new term keeps the plan exactly as requested (sessions, modules, benefits).
  try {
    const { data: reqRow } = await supabase.from('Subscription_Request').select('sessions_included, plan_snapshot').eq('request_id', requestId).maybeSingle();
    if (reqRow) await supabase.from('Subscription').update({ sessions_included: reqRow.sessions_included, plan_snapshot: reqRow.plan_snapshot }).eq('barangay_id', result.barangay_id);
  } catch { /* migration not run yet: price/credits/validity are already snapshotted */ }
  const name = await barangayNameOf(result.barangay_id);
  await notifyBarangay(result.barangay_id, 'Subscription activated',
    `Your ${result.plan_name} subscription is now active until ${fmtSubDate(result.period_end)}. `
    + `${Number(result.care_credits).toLocaleString()} Care Credits have been added to your barangay's budget.`);
  await notifySubscriptionAdmins('Subscription activation completed',
    `${name}'s ${result.plan_name} subscription is now active (${fmtSubDate(result.period_start)} – ${fmtSubDate(result.period_end)}). `
    + `${Number(result.care_credits).toLocaleString()} Care Credits issued.`);
  return result;
}

let lifecycleRunning = null;
let lifecycleMigrationWarned = false;

// Expire / activate / remind. Every write is conditional (or a UNIQUE insert),
// so overlapping runs and repeated runs are harmless.
async function runSubscriptionLifecycle({ barangayId } = {}) {
  if (lifecycleRunning) {
    await lifecycleRunning.catch(() => {});
    if (!barangayId) return;
  }
  const run = (async () => {
    const now = new Date();

    let subsQuery = supabase.from('Subscription').select('*');
    let reqQuery = supabase.from('Subscription_Request').select('*').in('status', OPEN_REQUEST_STATUSES);
    if (barangayId) {
      subsQuery = subsQuery.eq('barangay_id', barangayId);
      reqQuery = reqQuery.eq('barangay_id', barangayId);
    }
    const [{ data: subs, error: subsError }, { data: openReqs, error: reqError }] = await Promise.all([subsQuery, reqQuery]);
    if (subsError) throw subsError;
    if (reqError) {
      if (!lifecycleMigrationWarned) {
        console.warn('[subscription] lifecycle skipped:', subscriptionMigrationError(reqError));
        lifecycleMigrationWarned = true;
      }
      return;
    }

    const subByBarangay = new Map((subs || []).map((s) => [String(s.barangay_id), s]));
    const reqByBarangay = new Map((openReqs || []).map((r) => [String(r.barangay_id), r]));

    // 1. Terms that have ended: activate the scheduled renewal, or expire.
    for (const sub of subs || []) {
      if (sub.status !== 'active' || !sub.expires_at || new Date(sub.expires_at) > now) continue;
      const req = reqByBarangay.get(String(sub.barangay_id));
      if (req?.status === 'scheduled') {
        const activated = await activateRequest(req.request_id);
        if (activated) { reqByBarangay.delete(String(sub.barangay_id)); continue; }
      }
      const { data: expired, error } = await supabase.rpc('expire_subscription', { p_subscription_id: sub.subscription_id });
      if (error) { console.error('[subscription] expire failed:', error.message); continue; }
      if (expired === true) {
        const name = await barangayNameOf(sub.barangay_id);
        const pending = req && req.status !== 'scheduled';
        await notifyBarangay(sub.barangay_id, 'Subscription expired',
          `Your ${sub.plan_name || 'OpenUp'} subscription expired on ${fmtSubDate(sub.expires_at)}. New funding and Care Credit issuance are paused. `
          + (pending
            ? 'Your renewal request is still being processed and will activate once it is approved and payment is verified.'
            : 'Visit the Subscription page to request a new subscription.'));
        await notifySubscriptionAdmins('Barangay subscription expired',
          `${name}'s ${sub.plan_name || ''} subscription expired on ${fmtSubDate(sub.expires_at)}${pending ? ' (a renewal request is still open)' : ' with no scheduled renewal'}.`);
      }
    }

    // 2. Scheduled requests for barangays with no running term start now.
    for (const req of reqByBarangay.values()) {
      if (req.status !== 'scheduled') continue;
      const sub = subByBarangay.get(String(req.barangay_id));
      const running = sub && sub.status === 'active' && sub.expires_at && new Date(sub.expires_at) > now;
      if (!running) await activateRequest(req.request_id);
    }

    // 3. 30 / 15 / 7-day reminders -- once per term per interval, and not at
    //    all once a renewal has been approved.
    for (const sub of subs || []) {
      if (sub.status !== 'active' || !sub.expires_at) continue;
      const left = daysUntil(sub.expires_at, now);
      if (left <= 0 || left > SUB_REMINDER_DAYS[0]) continue;
      const req = reqByBarangay.get(String(sub.barangay_id));
      if (req && (req.status === 'approved' || req.status === 'scheduled')) continue;

      const threshold = Math.min(...SUB_REMINDER_DAYS.filter((d) => left <= d));
      const { data: sent } = await supabase
        .from('Subscription_Reminder').select('days_before')
        .eq('subscription_id', sub.subscription_id).eq('term_expires_at', sub.expires_at);
      if ((sent || []).some((r) => r.days_before <= threshold)) continue;

      const { error: insError } = await supabase.from('Subscription_Reminder').insert([{
        barangay_id: sub.barangay_id, subscription_id: sub.subscription_id,
        term_expires_at: sub.expires_at, days_before: threshold,
      }]);
      if (insError) continue; // UNIQUE: another run already sent it

      const planLabel = sub.plan_name ? sub.plan_name.replace(/\s*plan$/i, '') : 'OpenUp';
      await notifyBarangay(sub.barangay_id, `Subscription expires in ${left} day${left === 1 ? '' : 's'}`,
        `Your ${planLabel} Subscription will expire in ${left} day${left === 1 ? '' : 's'} (on ${fmtSubDate(sub.expires_at)}). `
        + (req
          ? 'Your renewal request is still awaiting approval.'
          : 'Please review the available subscription plans and submit your renewal request to continue enjoying OpenUp services.'));
      if (threshold === 7) {
        const name = await barangayNameOf(sub.barangay_id);
        await notifySubscriptionAdmins('Barangay subscription nearing expiration',
          `${name}'s ${sub.plan_name || ''} subscription expires on ${fmtSubDate(sub.expires_at)}`
          + `${req ? ` (renewal request ${req.status === 'pending' ? 'awaiting your approval' : req.status})` : ' and no renewal has been requested'}.`);
      }
    }
  })();

  if (!barangayId) lifecycleRunning = run;
  try {
    await run;
  } finally {
    if (!barangayId) lifecycleRunning = null;
  }
}

// Reads call this first; a lifecycle failure must never break the page.
async function syncSubscriptions(barangayId) {
  try { await runSubscriptionLifecycle(barangayId ? { barangayId } : {}); } catch (err) {
    console.error('[subscription] lifecycle error:', err.message);
  }
}

// Server-side scheduler. Render's free tier can sleep, so the read-time sync
// above is the backstop; whichever runs first does the work, exactly once.
setTimeout(() => syncSubscriptions(), 15 * 1000);
setInterval(() => syncSubscriptions(), 15 * 60 * 1000);

async function remainingCreditsOf(barangayId) {
  const { data } = await supabase.from('Budget').select('total_funded, total_spent').eq('barangay_id', barangayId).maybeSingle();
  if (!data) return { total_funded: 0, total_spent: 0, remaining: 0 };
  const funded = Number(data.total_funded || 0);
  const spent = Number(data.total_spent || 0);
  return { total_funded: funded, total_spent: spent, remaining: funded - spent };
}

function serializeSubscription(sub, openRequest, credits, now = new Date()) {
  const display = subscriptionDisplayStatus(sub, openRequest, now);
  return {
    subscription_id: sub?.subscription_id || null,
    plan_id: sub?.plan_id || null,
    plan_name: sub?.plan_name || sub?.plan || null,
    price: sub?.price ?? null,
    care_credits: sub?.care_credits ?? null,
    validity_months: sub?.validity_months ?? null,
    sessions_included: sub?.sessions_included ?? sub?.plan_snapshot?.sessions_included ?? null,
    modules: sub?.plan_snapshot?.modules || null,
    status: sub?.status === 'past_due' ? 'expired' : (sub?.status || 'inactive'),
    display_status: display,
    started_at: sub?.started_at || null,
    expires_at: sub?.expires_at || null,
    renewed_at: sub?.renewed_at || null,
    days_remaining: sub?.status === 'active' && sub?.expires_at ? Math.max(0, daysUntil(sub.expires_at, now)) : null,
    term_days: sub?.started_at && sub?.expires_at ? Math.max(1, Math.round((new Date(sub.expires_at) - new Date(sub.started_at)) / DAY_MS)) : null,
    renewal_due: display === 'expiring_soon' || display === 'pending_renewal',
    remaining_credits: credits ? credits.remaining : null,
    credits_funded: credits ? credits.total_funded : null,
    credits_spent: credits ? credits.total_spent : null,
  };
}

// --------------------------- Barangay (LGU) --------------------------------

// Average session price of verified psychologists who have set one -- used to
// estimate how many counseling sessions a plan's Care Credits can fund. A plan's
// Care Credits are added to the barangay budget at 1 credit = PHP 1, and each
// credit the barangay issues pays for one whole session (pay_appointment_with_credit).
async function sessionRate() {
  const { data } = await supabase.from('Psychologist').select('session_price').eq('is_verified', true).not('session_price', 'is', null);
  const prices = (data || []).map((p) => Number(p.session_price)).filter((n) => n > 0);
  if (!prices.length) return { average: null, count: 0 };
  return { average: Math.round(prices.reduce((a, b) => a + b, 0) / prices.length), count: prices.length };
}
const withSessionRate = (plans, rate) => plans.map((p) => ({
  ...p,
  session_rate: rate,
  estimated_sessions: rate.average ? Math.floor(Number(p.care_credits) / rate.average) : null,
}));

// GET /lgu/me/subscription-plans — the active catalog a barangay can browse.
app.get('/lgu/me/subscription-plans', requireAuth, requireRole('lgu'), async (req, res) => {
  const [{ data, error }, rate] = await Promise.all([
    supabase.from('Subscription_Plan').select('*').eq('is_active', true).order('price', { ascending: true }),
    sessionRate(),
  ]);
  if (error) return res.status(500).json({ error: error.message });
  res.json(withSessionRate(data, rate));
});

// GET /lgu/me/subscription — current term (with derived status, days left and
// remaining Care Credits) plus the open upcoming request, if any.
app.get('/lgu/me/subscription', requireAuth, requireRole('lgu'), async (req, res) => {
  const barangayId = await getOwnBarangayId(req.user.user_id);
  if (!barangayId) return res.status(404).json({ error: 'Account not found' });
  await syncSubscriptions(barangayId);

  const [{ data: sub, error }, { data: requests, error: reqError }, credits] = await Promise.all([
    supabase.from('Subscription').select('*').eq('barangay_id', barangayId).maybeSingle(),
    supabase.from('Subscription_Request').select('*').eq('barangay_id', barangayId).order('requested_at', { ascending: false }).limit(5),
    remainingCreditsOf(barangayId),
  ]);
  if (error) return res.status(500).json({ error: error.message });

  const open = (requests || []).find((r) => OPEN_REQUEST_STATUSES.includes(r.status)) || null;
  // Most recent closed request, so a rejection reason stays visible until the
  // barangay submits a new one.
  const lastClosed = !open ? (requests || []).find((r) => ['rejected', 'cancelled'].includes(r.status)) || null : null;

  res.json({
    ...serializeSubscription(sub, open, credits),
    upcoming: open,
    last_closed_request: lastClosed,
    // Before db/subscription_renewals.sql runs, the page still shows the
    // current subscription and explains why renewals are unavailable.
    setup_error: reqError ? subscriptionMigrationError(reqError) : null,
  });
});

// GET /lgu/me/subscription/requests — every request this barangay ever made.
app.get('/lgu/me/subscription/requests', requireAuth, requireRole('lgu'), async (req, res) => {
  const barangayId = await getOwnBarangayId(req.user.user_id);
  if (!barangayId) return res.status(404).json({ error: 'Account not found' });
  const { data, error } = await supabase
    .from('Subscription_Request').select('*').eq('barangay_id', barangayId).order('requested_at', { ascending: false });
  if (error) return res.status(500).json({ error: subscriptionMigrationError(error) });
  res.json(data);
});

// GET /lgu/me/subscription/credit-issuances — Care Credits issued per term.
app.get('/lgu/me/subscription/credit-issuances', requireAuth, requireRole('lgu'), async (req, res) => {
  const barangayId = await getOwnBarangayId(req.user.user_id);
  if (!barangayId) return res.status(404).json({ error: 'Account not found' });
  const { data, error } = await supabase
    .from('Subscription_Credit_Issuance').select('*').eq('barangay_id', barangayId).order('issued_at', { ascending: false });
  if (error) return res.status(500).json({ error: subscriptionMigrationError(error) });
  res.json(data);
});

// GET /lgu/me/funding — the Funding & Budget Analytics page, for the signed-in
// barangay only (barangay_id is resolved server-side). Read-only: a barangay can
// never change its own funded amount or balance; funding stays with the Super Admin.
//   budget        pesos: funded / spent / remaining, straight from "Budget"
//   transactions  itemized history, newest first:
//                   funding  = plan allowances (Subscription_Credit_Issuance)
//                            + admin top-ups (Budget_Funding, db/budget_funding_history.sql)
//                   expense  = Care Credits issued to residents (Care_Credit rows;
//                              one bulk issuance at the same moment = one line)
//                 Anything from before itemized records existed is one clearly
//                 labelled line, so the history always adds up to the totals.
//   care_credits  COUNTS of credits given to residents (not pesos)
// History is kept regardless of subscription status.
app.get('/lgu/me/funding', requireAuth, requireRole('lgu'), async (req, res) => {
  const barangayId = await getOwnBarangayId(req.user.user_id);
  if (!barangayId) return res.status(404).json({ error: 'Account not found' });
  await syncSubscriptions(barangayId);

  const [budgetRes, subRes, reqRes, issuanceRes, fundingRes, creditRes, brgyRes] = await Promise.all([
    supabase.from('Budget').select('total_funded, total_spent, created_at').eq('barangay_id', barangayId).maybeSingle(),
    supabase.from('Subscription').select('*').eq('barangay_id', barangayId).maybeSingle(),
    supabase.from('Subscription_Request').select('*').eq('barangay_id', barangayId).order('requested_at', { ascending: false }).limit(5),
    supabase.from('Subscription_Credit_Issuance').select('issuance_id, plan_name, amount, issued_at').eq('barangay_id', barangayId),
    supabase.from('Budget_Funding').select('funding_id, amount, source, funded_at').eq('barangay_id', barangayId),
    supabase.from('Care_Credit').select('credit_id, amount, status, created_at, User!Care_Credit_resident_id_fkey(name)').eq('barangay_id', barangayId).order('created_at', { ascending: false }),
    supabase.from('Barangay').select('name').eq('barangay_id', barangayId).maybeSingle(),
  ]);
  if (budgetRes.error) return res.status(500).json({ error: budgetRes.error.message });
  if (creditRes.error) return res.status(500).json({ error: creditRes.error.message });

  const money = (n) => Math.round(Number(n || 0) * 100) / 100;
  const funded = money(budgetRes.data?.total_funded);
  const spent = money(budgetRes.data?.total_spent);
  const remaining = money(funded - spent);
  const since = budgetRes.data?.created_at || null;

  const tx = [];
  for (const i of issuanceRes.data || []) {
    tx.push({ id: `plan-${i.issuance_id}`, date: i.issued_at, type: 'funding', description: `${i.plan_name} allowance`, amount: money(i.amount), status: 'received' });
  }
  for (const b of fundingRes.data || []) {
    tx.push({ id: `fund-${b.funding_id}`, date: b.funded_at, type: 'funding', description: 'Budget funding from OpenUp', amount: money(b.amount), status: 'received' });
  }
  // One bulk issuance inserts many rows at the same instant; show it as one line.
  const groups = new Map();
  for (const c of creditRes.data || []) {
    const key = `${String(c.created_at).slice(0, 19)}|${Number(c.amount)}`;
    const g = groups.get(key) || { date: c.created_at, each: money(c.amount), rows: [] };
    g.rows.push(c); groups.set(key, g);
  }
  for (const [key, g] of groups) {
    const n = g.rows.length;
    tx.push({
      id: `cc-${key}`, date: g.date, type: 'expense',
      description: n === 1 ? `Care Credit issued to ${g.rows[0].User?.name || 'a resident'}` : `Care Credits issued to ${n} residents (${'\u20B1'}${g.each.toLocaleString()} each)`,
      amount: money(g.each * n), status: 'completed', count: n,
    });
  }
  const sumOf = (type) => money(tx.filter((t) => t.type === type).reduce((a, t) => a + t.amount, 0));
  const fundingGap = money(funded - sumOf('funding'));
  const spendingGap = money(spent - sumOf('expense'));
  if (fundingGap > 0) tx.push({ id: 'legacy-funding', date: since, type: 'funding', description: 'Funding recorded before itemized history', amount: fundingGap, status: 'received', legacy: true });
  if (spendingGap > 0) tx.push({ id: 'legacy-expense', date: since, type: 'expense', description: 'Spending recorded before itemized history', amount: spendingGap, status: 'completed', legacy: true });
  tx.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

  const credits = creditRes.data || [];
  const open = (reqRes.data || []).find((r) => OPEN_REQUEST_STATUSES.includes(r.status)) || null;
  res.json({
    barangay: brgyRes.data?.name || null,
    budget: {
      funded, spent, remaining,
      pct_spent: funded > 0 ? Math.min(100, Math.round((spent / funded) * 1000) / 10) : 0,
      pct_remaining: funded > 0 ? Math.max(0, Math.round((remaining / funded) * 1000) / 10) : 0,
    },
    subscription: serializeSubscription(subRes.data, open, { total_funded: funded, total_spent: spent, remaining }),
    transactions: tx,
    funding_log_ready: !fundingRes.error, // false until db/budget_funding_history.sql is run
    care_credits: {
      plan_included: subRes.data?.care_credits ?? null,
      issued: credits.length,
      issued_value: money(credits.reduce((a, c) => a + Number(c.amount), 0)),
      used: credits.filter((c) => c.status === 'used').length,
      unused: credits.filter((c) => c.status !== 'used').length, // available or reserved for a pending booking
    },
  });
});

// POST /lgu/me/subscription/requests — body: { plan_id, confirm: true }.
// Submits a request for the barangay's next (or first) plan. Never activates
// anything and never touches the current term.
app.post('/lgu/me/subscription/requests', requireAuth, requireRole('lgu'), async (req, res) => {
  if (req.body?.confirm !== true) return res.status(400).json({ error: 'Please confirm the request.' });
  const planId = Number(req.body.plan_id);
  if (!planId) return res.status(400).json({ error: 'plan_id is required' });

  const barangayId = await getOwnBarangayId(req.user.user_id);
  if (!barangayId) return res.status(404).json({ error: 'Account not found' });
  await syncSubscriptions(barangayId);

  const { data: plan } = await supabase.from('Subscription_Plan').select('*').eq('plan_id', planId).eq('is_active', true).maybeSingle();
  if (!plan) return res.status(404).json({ error: 'Plan not found or no longer available' });

  const { data: existingOpen, error: openError } = await supabase
    .from('Subscription_Request').select('request_id, status').eq('barangay_id', barangayId).in('status', OPEN_REQUEST_STATUSES).limit(1);
  if (openError) return res.status(500).json({ error: subscriptionMigrationError(openError) });
  if (existingOpen?.length) {
    return res.status(409).json({ error: 'You already have an upcoming subscription request. Cancel it first to choose a different plan.' });
  }

  const { data: sub } = await supabase.from('Subscription').select('*').eq('barangay_id', barangayId).maybeSingle();
  const running = sub?.status === 'active' && sub.expires_at && new Date(sub.expires_at) > new Date();
  // Renewal setting: a non-renewable plan can't be requested again by a barangay already on it.
  if (plan.is_renewable === false && sub?.plan_id === plan.plan_id) {
    return res.status(409).json({ error: `The ${plan.name} can't be renewed. Please choose a different plan for your next term.` });
  }

  const { data, error } = await withPlanColumns((r) => supabase.from('Subscription_Request').insert([r]).select().single(), {
    barangay_id: barangayId,
    plan_id: plan.plan_id,
    plan_name: plan.name,
    price: plan.price,
    care_credits: plan.care_credits,
    validity_months: plan.validity_months,
    sessions_included: plan.sessions_included ?? null,
    plan_snapshot: lguPlanSnapshot(plan),
    kind: sub?.plan_id || sub?.plan_name ? 'renewal' : 'new',
    requested_by: req.user.user_id,
    expected_activation_at: running ? sub.expires_at : null,
  }, ['sessions_included', 'plan_snapshot']);
  if (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'You already have an upcoming subscription request.' });
    return res.status(500).json({ error: subscriptionMigrationError(error) });
  }

  await logSubscriptionHistory({
    barangay_id: barangayId, plan_id: plan.plan_id, plan_name: plan.name, action: 'request_submitted',
    status: 'pending', price: plan.price, actor_role: 'lgu', actor_user_id: req.user.user_id,
    request_id: data.request_id, care_credits: plan.care_credits,
  });
  const name = await barangayNameOf(barangayId);
  await notifyBarangay(barangayId, 'Renewal request submitted',
    `Your request for the ${plan.name} was submitted and is awaiting admin review.`
    + (running ? ` Your current subscription stays active until ${fmtSubDate(sub.expires_at)}.` : ''));
  await notifySubscriptionAdmins('New subscription renewal request',
    `${name} requested the ${plan.name} (₱${Number(plan.price).toLocaleString()}, ${Number(plan.care_credits).toLocaleString()} Care Credits).`);
  res.status(201).json(data);
});

async function loadOwnRequest(req, res) {
  const barangayId = await getOwnBarangayId(req.user.user_id);
  if (!barangayId) { res.status(404).json({ error: 'Account not found' }); return null; }
  const { data, error } = await supabase
    .from('Subscription_Request').select('*').eq('request_id', req.params.id).eq('barangay_id', barangayId).maybeSingle();
  if (error) { res.status(500).json({ error: subscriptionMigrationError(error) }); return null; }
  if (!data) { res.status(404).json({ error: 'Request not found' }); return null; }
  return data;
}

// POST /lgu/me/subscription/requests/:id/cancel — body: { confirm: true }.
// Allowed while pending, or approved but not yet paid. Once payment is
// verified (scheduled) only an admin can cancel. The current term is never touched.
app.post('/lgu/me/subscription/requests/:id/cancel', requireAuth, requireRole('lgu'), async (req, res) => {
  if (req.body?.confirm !== true) return res.status(400).json({ error: 'Please confirm the cancellation.' });
  const request = await loadOwnRequest(req, res);
  if (!request) return;
  if (request.status === 'scheduled') {
    return res.status(409).json({ error: 'Payment for this request has already been verified. Contact the OpenUp admin to cancel it.' });
  }
  if (!['pending', 'approved'].includes(request.status)) {
    return res.status(409).json({ error: `This request is already ${request.status}.` });
  }

  const { data, error } = await supabase.from('Subscription_Request')
    .update({ status: 'cancelled', cancelled_by: req.user.user_id, cancelled_by_role: 'lgu', cancelled_at: new Date().toISOString() })
    .eq('request_id', request.request_id).eq('status', request.status).select().single();
  if (error || !data) return res.status(409).json({ error: 'This request changed. Reload and try again.' });

  await logSubscriptionHistory({
    barangay_id: request.barangay_id, plan_id: request.plan_id, plan_name: request.plan_name, action: 'request_cancelled',
    status: 'cancelled', price: request.price, actor_role: 'lgu', actor_user_id: req.user.user_id, request_id: request.request_id,
  });
  const name = await barangayNameOf(request.barangay_id);
  await notifyBarangay(request.barangay_id, 'Upcoming subscription cancelled',
    `Your request for the ${request.plan_name} was cancelled. Your current subscription is unchanged.`);
  await notifySubscriptionAdmins('Subscription request cancelled', `${name} cancelled their request for the ${request.plan_name}.`);
  res.json(data);
});

// POST /lgu/me/subscription/requests/:id/payment — body: { reference, note? }.
// The barangay records how it paid (OR / bank / transfer reference) so an
// admin can verify it. Recording a reference never activates anything.
app.post('/lgu/me/subscription/requests/:id/payment', requireAuth, requireRole('lgu'), async (req, res) => {
  const reference = String(req.body?.reference || '').trim();
  const note = req.body?.note ? String(req.body.note).trim().slice(0, 500) : null;
  if (reference.length < 3 || reference.length > 100) return res.status(400).json({ error: 'Enter the payment reference number (3-100 characters).' });

  const request = await loadOwnRequest(req, res);
  if (!request) return;
  if (request.status !== 'approved' || !['unpaid', 'submitted'].includes(request.payment_status)) {
    return res.status(409).json({ error: 'Payment details can only be sent for an approved request that is awaiting payment.' });
  }

  const { data, error } = await supabase.from('Subscription_Request')
    .update({ payment_status: 'submitted', payment_reference: reference, payment_note: note, payment_submitted_at: new Date().toISOString() })
    .eq('request_id', request.request_id).eq('status', 'approved').select().single();
  if (error || !data) return res.status(409).json({ error: 'This request changed. Reload and try again.' });

  await logSubscriptionHistory({
    barangay_id: request.barangay_id, plan_id: request.plan_id, plan_name: request.plan_name, action: 'payment_submitted',
    status: 'approved', price: request.price, actor_role: 'lgu', actor_user_id: req.user.user_id, request_id: request.request_id,
    note: `Reference ${reference}`,
  });
  const name = await barangayNameOf(request.barangay_id);
  await notifySubscriptionAdmins('Payment awaiting verification',
    `${name} submitted payment details (ref. ${reference}) for the ${request.plan_name} — ₱${Number(request.price).toLocaleString()}.`);
  res.json(data);
});

// ------------------------------- Admin -------------------------------------

// GET /admin/subscription-requests — every request with barangay + current term.
app.get('/admin/subscription-requests', requireAuth, requireRole('admin'), async (req, res) => {
  await syncSubscriptions();
  const [{ data: requests, error }, { data: barangays }, { data: subs }] = await Promise.all([
    supabase.from('Subscription_Request').select('*').order('requested_at', { ascending: false }),
    supabase.from('Barangay').select('barangay_id, name, city'),
    supabase.from('Subscription').select('barangay_id, plan_name, plan, status, expires_at'),
  ]);
  if (error) return res.status(500).json({ error: subscriptionMigrationError(error) });
  const bById = new Map((barangays || []).map((b) => [String(b.barangay_id), b]));
  const sById = new Map((subs || []).map((s) => [String(s.barangay_id), s]));
  res.json((requests || []).map((r) => {
    const s = sById.get(String(r.barangay_id));
    return {
      ...r,
      barangay_name: bById.get(String(r.barangay_id))?.name || `#${r.barangay_id}`,
      barangay_city: bById.get(String(r.barangay_id))?.city || null,
      current_plan: s?.plan_name || s?.plan || null,
      current_status: s ? (s.status === 'past_due' ? 'expired' : s.status) : 'inactive',
      current_expires_at: s?.expires_at || null,
    };
  }));
});

// GET /admin/subscription-requests/:id — full review payload.
app.get('/admin/subscription-requests/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const { data: request, error } = await supabase.from('Subscription_Request').select('*').eq('request_id', req.params.id).maybeSingle();
  if (error) return res.status(500).json({ error: subscriptionMigrationError(error) });
  if (!request) return res.status(404).json({ error: 'Request not found' });

  const [{ data: barangay }, { data: sub }, { data: lgu }, credits, { data: history }] = await Promise.all([
    supabase.from('Barangay').select('barangay_id, name, city').eq('barangay_id', request.barangay_id).maybeSingle(),
    supabase.from('Subscription').select('*').eq('barangay_id', request.barangay_id).maybeSingle(),
    onlyLguAdmins(supabase.from('User').select('user_id, name, email, status, created_at').eq('role', 'lgu').eq('barangay_id', request.barangay_id).limit(1)).then((r) => ({ ...r, data: r.data?.[0] || null })),
    remainingCreditsOf(request.barangay_id),
    supabase.from('Subscription_History').select('*').eq('request_id', request.request_id).order('created_at', { ascending: true }),
  ]);

  const actorIds = [...new Set([request.requested_by, request.approved_by, request.rejected_by, request.cancelled_by, request.payment_verified_by].filter(Boolean))];
  const names = {};
  if (actorIds.length) {
    const { data: actors } = await supabase.from('User').select('user_id, name').in('user_id', actorIds);
    (actors || []).forEach((a) => { names[a.user_id] = a.name; });
  }

  res.json({
    request: {
      ...request,
      requested_by_name: names[request.requested_by] || null,
      approved_by_name: names[request.approved_by] || null,
      rejected_by_name: names[request.rejected_by] || null,
      cancelled_by_name: names[request.cancelled_by] || null,
      payment_verified_by_name: names[request.payment_verified_by] || null,
    },
    barangay,
    lgu_account: lgu || null,
    current: serializeSubscription(sub, null, credits),
    history: history || [],
  });
});

async function loadRequestForDecision(req, res, allowed) {
  if (req.body?.confirm !== true) { res.status(400).json({ error: 'This action must be explicitly confirmed.' }); return null; }
  const { data, error } = await supabase.from('Subscription_Request').select('*').eq('request_id', req.params.id).maybeSingle();
  if (error) { res.status(500).json({ error: subscriptionMigrationError(error) }); return null; }
  if (!data) { res.status(404).json({ error: 'Request not found' }); return null; }
  if (!allowed.includes(data.status)) {
    res.status(409).json({ error: `This request is already ${data.status}.` });
    return null;
  }
  return data;
}

async function updateRequestIfStatus(request, updates) {
  const { data, error } = await supabase.from('Subscription_Request')
    .update(updates).eq('request_id', request.request_id).eq('status', request.status).select().single();
  if (error || !data) return null;
  return data;
}

// Expected start once the request is scheduled: end of the running term, or now.
async function expectedActivationFor(barangayId) {
  const { data: sub } = await supabase.from('Subscription').select('status, expires_at').eq('barangay_id', barangayId).maybeSingle();
  return sub?.status === 'active' && sub.expires_at && new Date(sub.expires_at) > new Date() ? sub.expires_at : null;
}

// POST /admin/subscription-requests/:id/approve — body: { confirm: true }.
// Approval alone never activates or issues credits: a paid plan waits for
// payment verification; a free (₱0) plan is scheduled straight away.
app.post('/admin/subscription-requests/:id/approve', requireAuth, requireRole('admin'), async (req, res) => {
  const request = await loadRequestForDecision(req, res, ['pending']);
  if (!request) return;
  const free = Number(request.price) <= 0;
  const expected = await expectedActivationFor(request.barangay_id);

  const updated = await updateRequestIfStatus(request, {
    status: free ? 'scheduled' : 'approved',
    approved_by: req.user.user_id,
    approved_at: new Date().toISOString(),
    expected_activation_at: expected,
    ...(free ? { payment_status: 'not_required' } : {}),
  });
  if (!updated) return res.status(409).json({ error: 'This request changed while you were reviewing it. Reload and try again.' });

  await logSubscriptionHistory({
    barangay_id: request.barangay_id, plan_id: request.plan_id, plan_name: request.plan_name, action: 'request_approved',
    status: updated.status, price: request.price, actor_role: 'admin', actor_user_id: req.user.user_id, request_id: request.request_id,
  });
  await notifyBarangay(request.barangay_id, 'Renewal request approved',
    free
      ? `Your request for the ${request.plan_name} was approved and is scheduled to activate ${expected ? `on ${fmtSubDate(expected)}` : 'now'}.`
      : `Your request for the ${request.plan_name} was approved. Please pay ₱${Number(request.price).toLocaleString()} and send the payment reference from the Subscription page so it can be verified.`);
  if (free) await syncSubscriptions(request.barangay_id);
  res.json(updated);
});

// POST /admin/subscription-requests/:id/reject — body: { confirm, reason, remarks? }.
app.post('/admin/subscription-requests/:id/reject', requireAuth, requireRole('admin'), async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  const remarks = req.body?.remarks ? String(req.body.remarks).trim().slice(0, 1000) : null;
  if (reason.length < SUB_MIN_REASON) return res.status(400).json({ error: 'A rejection reason is required.' });
  const request = await loadRequestForDecision(req, res, ['pending', 'approved']);
  if (!request) return;

  const updated = await updateRequestIfStatus(request, {
    status: 'rejected', rejected_by: req.user.user_id, rejected_at: new Date().toISOString(),
    rejection_reason: reason.slice(0, 300), rejection_remarks: remarks,
  });
  if (!updated) return res.status(409).json({ error: 'This request changed while you were reviewing it. Reload and try again.' });

  await logSubscriptionHistory({
    barangay_id: request.barangay_id, plan_id: request.plan_id, plan_name: request.plan_name, action: 'request_rejected',
    status: 'rejected', price: request.price, actor_role: 'admin', actor_user_id: req.user.user_id, request_id: request.request_id,
    note: remarks ? `${reason} — ${remarks}` : reason,
  });
  await notifyBarangay(request.barangay_id, 'Renewal request rejected',
    `Your request for the ${request.plan_name} was rejected. Reason: ${reason}${remarks ? ` (${remarks})` : ''}. Your current subscription is unchanged.`);
  res.json(updated);
});

// POST /admin/subscription-requests/:id/verify-payment — body: { confirm, reference, amount }.
// Moves an approved request to scheduled. It activates when the current term
// ends (or right away if the barangay has no running term).
app.post('/admin/subscription-requests/:id/verify-payment', requireAuth, requireRole('admin'), async (req, res) => {
  const reference = String(req.body?.reference || '').trim();
  const amount = Number(req.body?.amount);
  if (reference.length < 3) return res.status(400).json({ error: 'Enter the payment reference number.' });
  const request = await loadRequestForDecision(req, res, ['approved']);
  if (!request) return;
  if (!amount || Math.abs(amount - Number(request.price)) > 0.009) {
    return res.status(400).json({ error: `The verified amount must match the plan price (₱${Number(request.price).toLocaleString()}).` });
  }
  const expected = await expectedActivationFor(request.barangay_id);

  const updated = await updateRequestIfStatus(request, {
    status: 'scheduled', payment_status: 'verified', payment_reference: reference, payment_amount: amount,
    payment_verified_by: req.user.user_id, payment_verified_at: new Date().toISOString(),
    expected_activation_at: expected,
  });
  if (!updated) return res.status(409).json({ error: 'This request changed while you were reviewing it. Reload and try again.' });

  await logSubscriptionHistory({
    barangay_id: request.barangay_id, plan_id: request.plan_id, plan_name: request.plan_name, action: 'payment_verified',
    status: 'scheduled', price: request.price, actor_role: 'admin', actor_user_id: req.user.user_id, request_id: request.request_id,
    note: `₱${amount.toLocaleString()} · ref. ${reference}`,
  });
  const name = await barangayNameOf(request.barangay_id);
  await notifyBarangay(request.barangay_id, 'Upcoming subscription scheduled',
    `Payment for the ${request.plan_name} was verified. It will activate ${expected ? `on ${fmtSubDate(expected)}, when your current subscription ends` : 'now'}.`);
  await notifySubscriptionAdmins('Upcoming subscription ready for activation',
    `${name}'s ${request.plan_name} is paid and scheduled${expected ? ` to activate on ${fmtSubDate(expected)}` : ' to activate now'}.`);
  await syncSubscriptions(request.barangay_id);

  const { data: fresh } = await supabase.from('Subscription_Request').select('*').eq('request_id', request.request_id).single();
  res.json(fresh || updated);
});

// POST /admin/subscription-requests/:id/cancel — body: { confirm, reason }.
// Admin-side cancellation of an approved or scheduled (paid) request before it
// activates -- refunds are handled outside the app; the record is kept.
app.post('/admin/subscription-requests/:id/cancel', requireAuth, requireRole('admin'), async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < SUB_MIN_REASON) return res.status(400).json({ error: 'A cancellation reason is required.' });
  const request = await loadRequestForDecision(req, res, ['approved', 'scheduled']);
  if (!request) return;

  const updated = await updateRequestIfStatus(request, {
    status: 'cancelled', cancelled_by: req.user.user_id, cancelled_by_role: 'admin',
    cancelled_at: new Date().toISOString(), cancellation_reason: reason.slice(0, 500),
  });
  if (!updated) return res.status(409).json({ error: 'This request changed while you were reviewing it. Reload and try again.' });

  await logSubscriptionHistory({
    barangay_id: request.barangay_id, plan_id: request.plan_id, plan_name: request.plan_name, action: 'request_cancelled',
    status: 'cancelled', price: request.price, actor_role: 'admin', actor_user_id: req.user.user_id, request_id: request.request_id, note: reason,
  });
  await notifyBarangay(request.barangay_id, 'Upcoming subscription cancelled',
    `Your upcoming ${request.plan_name} subscription was cancelled by the OpenUp admin. Reason: ${reason}. Your current subscription is unchanged.`);
  res.json(updated);
});

// GET /admin/subscription-credit-issuances?barangay_id= — every plan Care
// Credit issuance (one per activated term).
app.get('/admin/subscription-credit-issuances', requireAuth, requireRole('admin'), async (req, res) => {
  let query = supabase.from('Subscription_Credit_Issuance').select('*').order('issued_at', { ascending: false });
  if (req.query.barangay_id) query = query.eq('barangay_id', req.query.barangay_id);
  const { data, error } = await query;
  if (error) return res.status(500).json({ error: subscriptionMigrationError(error) });
  res.json(data);
});

// GET /lgu/me/subscription/history — this barangay's own audit trail.
app.get('/lgu/me/subscription/history', requireAuth, requireRole('lgu'), async (req, res) => {
  const barangayId = await getOwnBarangayId(req.user.user_id);
  if (!barangayId) return res.status(404).json({ error: 'Account not found' });

  const { data, error } = await supabase
    .from('Subscription_History')
    .select('*')
    .eq('barangay_id', barangayId)
    .order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// GET /lgu/citywide-overview?range=week|month|quarter (default week) — every
// barangay's risk band, visible to ANY LGU account (not scoped to their own
// barangay) so a barangay office has city-wide situational awareness
// without ever seeing another barangay's individual residents.
app.get('/lgu/citywide-overview', requireAuth, requireRole('lgu'), async (req, res) => {
  const rangeDays = HEATMAP_RANGE_DAYS[req.query.range] || HEATMAP_RANGE_DAYS.week;
  try {
    // Their own barangay is never suppressed: they already see its flagged residents.
    res.json(await computeCitywideOverview(rangeDays, req.lguRole && req.lguRole !== 'admin' ? {} : { exceptBarangayId: await getOwnBarangayId(req.user.user_id) }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /admin/heatmap-overview?range=week|month|quarter (default week) — the
// Admin-facing "View All-Barangay Heatmap (Full)": same aggregated risk-band
// data as the LGU view, not a different (e.g. raw resident-level) dataset --
// a heatmap is an aggregate visualization by nature; Admin already has raw
// resident data elsewhere (Manage Users, etc.) if it's ever needed.
app.get('/admin/heatmap-overview', requireAuth, requireRole('admin'), async (req, res) => {
  const rangeDays = HEATMAP_RANGE_DAYS[req.query.range] || HEATMAP_RANGE_DAYS.week;
  try {
    res.json(await computeCitywideOverview(rangeDays));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Super Admin control center (overview, attention items, activity, security,
// analytics, live system health, emergency escalations) -- see adminOverview.js.
require('./adminOverview').createAdminOverview({
  supabase, app, requireAuth, requireRole, jwt, io,
  canSignJaas: () => { try { jwt.sign({ hc: 1 }, privateKey, { algorithm: 'RS256', expiresIn: 10 }); return true; } catch { return false; } },
  notify: (rows) => sendNotifications(rows),
});

// GET /admin/bookings?status=pending|confirmed|all (default: all except cancelled/declined)
app.get('/admin/bookings', requireAuth, requireRole('admin'), async (req, res) => {
  const status = req.query.status;

  let query = supabase
    .from('Booking')
    .select('*, User(name), Psychologist(psychologist_id, User(name))')
    .order('schedule', { ascending: true });

  if (status && status !== 'all') {
    query = query.eq('status', status);
  } else if (!status) {
    query = query.not('status', 'in', '(cancelled,declined)');
  }

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// POST /admin/bookings/:id/cancel and /reassign now live in adminAppointments.js
// (registered below, after isOfferedSlot).

// POST /bookings — claim credit + create Booking + create Payment as one Postgres
// transaction (see db/create_booking_transaction.sql). If any step fails — including
// the unique-slot conflict — Postgres rolls back all of it, so there's never a
// booking left without a payment, or a credit stranded as 'used' with nothing to show for it.
// Auto-confirms immediately (same as the crisis-match path) rather than creating a
// pending request a psychologist has to accept first -- the calendar this books
// against (GET /psychologists/:id/availability) already only ever offers genuinely
// free slots, so there's nothing left to approve. A Payment is always created here:
// 'paid' if a Care Credit covered it, 'pending' (needs /payments/:id/checkout) if not.
// ---------------------------------------------------------------------------
// Appointment workflow: request -> psychologist decision -> resident payment
// ---------------------------------------------------------------------------
// See db/appointment_workflow.sql for the statuses and the transaction
// functions. Nothing here confirms an appointment without a verified payment.

// How long a resident has to pay once the psychologist accepts (hours).
// Configurable with APPOINTMENT_PAYMENT_HOURS; never later than the session itself.
const APPOINTMENT_PAYMENT_HOURS = Number(process.env.APPOINTMENT_PAYMENT_HOURS) || 24;
// Payment countdown once a psychologist accepts (Asia/Manila dates):
//   session today            -> 30 minutes
//   session tomorrow / later -> 2 hours
// and never later than the session's start. If that leaves less than 30
// minutes, the appointment can't be accepted for that time (null).
// APPOINTMENT_PAYMENT_HOURS (old 24 h setting) is no longer used.
const PAY_WINDOW_SAME_DAY_MIN = BOOKING_LEAD_MINUTES; // 30 (5 in demo scheduling)
const PAY_WINDOW_MIN = 120;
const manilaYmd = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
function paymentDueAt(scheduleIso, now = new Date()) {
  const start = new Date(scheduleIso).getTime();
  if (!Number.isFinite(start)) return null;
  const sameDay = manilaYmd(scheduleIso) === manilaYmd(now);
  const due = Math.min(now.getTime() + (sameDay ? PAY_WINDOW_SAME_DAY_MIN : PAY_WINDOW_MIN) * 60000, start);
  if (due - now.getTime() < PAY_WINDOW_SAME_DAY_MIN * 60000) return null;
  return new Date(due).toISOString();
}
const NOT_ENOUGH_PAY_TIME = `This session starts too soon to leave the resident at least ${PAY_WINDOW_SAME_DAY_MIN} minutes to pay. Propose a later time instead.`;
const fmtWhen = (iso) => new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'long', timeStyle: 'short' });
const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'long' });
const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });
const RESIDENT_APPT_LINK = (id) => `/appointments?id=${id}`;
const PSYCH_APPT_LINK = (id) => `/psychologist/schedule?booking=${id}`;

const APPOINTMENT_RPC_ERRORS = {
  BOOKING_NOT_FOUND: [404, 'Appointment not found'],
  NOT_YOUR_BOOKING: [403, 'This is not your appointment'],
  BOOKING_NOT_PENDING: [409, 'This request has already been handled'],
  SLOT_IN_PAST: [409, 'That time has already passed'],
  SLOT_TAKEN: [409, 'That time is no longer available. Please choose another schedule.'],
  SAME_TIME: [400, 'Choose a different date or time from the current one'],
  CANNOT_RESCHEDULE: [409, 'This appointment can no longer be rescheduled'],
  NO_PROPOSAL: [409, 'There is no proposed schedule to respond to'],
  NOT_AWAITING_PAYMENT: [409, 'This appointment is not waiting for payment'],
  PAYMENT_EXPIRED: [410, 'The payment deadline for this appointment has passed'],
  NO_PENDING_PAYMENT: [409, 'There is no payment due for this appointment'],
  NO_CREDIT: [409, 'You have no available Care Credits'],
  NO_SESSION_PRICE: [409, 'Set your session price on your profile before accepting requests'],
};
function rpcError(res, error) {
  if (error.code === '23505') return res.status(409).json({ error: 'That time is no longer available. Please choose another schedule.' });
  const known = APPOINTMENT_RPC_ERRORS[error.message];
  if (known) return res.status(known[0]).json({ error: known[1] });
  console.error('[appointments] database error:', error.code, error.message);
  // Only a genuinely missing migration object gets the "run the migration" hint.
  if (/(does not exist|Could not find the function)/i.test(error.message) && /appointment_|consultation_mode|payment_due_at|proposed_schedule/.test(error.message)) {
    return res.status(500).json({ error: 'Run db/appointment_workflow.sql to enable appointment requests.' });
  }
  return res.status(500).json({ error: error.message });
}

async function appointmentParties(bookingId) {
  const { data } = await supabase
    .from('Booking')
    .select('booking_id, resident_id, psychologist_id, schedule, proposed_schedule, User(name), Psychologist(user_id, User(name))')
    .eq('booking_id', bookingId).single();
  return {
    booking: data,
    residentId: data?.resident_id,
    residentName: data?.User?.name || 'A resident',
    psychUserId: data?.Psychologist?.user_id,
    psychName: data?.Psychologist?.User?.name || 'your psychologist',
  };
}
const drName = (n) => (/^dr\.?\s/i.test(n) ? n : `Dr. ${n}`);

// Is this hour one the psychologist actually offers and is still free?
async function isOfferedSlot(psychologistId, iso, ignoreBookingId) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || d.getUTCMinutes() % 15 !== 0 || d.getUTCSeconds() !== 0 || d <= new Date()) return false;
  const local = new Date(d.getTime() + 8 * 3600 * 1000); // Asia/Manila
  const month = `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, '0')}`;
  const dateStr = `${month}-${String(local.getUTCDate()).padStart(2, '0')}`;
  const label = minutesLabel(local.getUTCHours() * 60 + local.getUTCMinutes());
  const avail = await computeMonthAvailability(psychologistId, month, ignoreBookingId);
  return Boolean(avail?.[dateStr]?.slots?.includes(label));
}

// Another held session of this psychologist within a session + 15-minute break
// of `iso` (used when accepting a request: older requests may predate the break
// rule). Returns that booking, or null.
async function bufferConflict(psychologistId, iso, ignoreBookingId) {
  const start = new Date(iso).getTime();
  const span = (SESSION_MINUTES + BUFFER_MINUTES) * 60000;
  const { data } = await supabase.from('Booking')
    .select('booking_id, schedule, status')
    .eq('psychologist_id', psychologistId)
    .in('status', ['confirmed', 'awaiting_payment', 'reschedule_proposed', 'reschedule_accepted'])
    .gt('schedule', new Date(start - span).toISOString())
    .lt('schedule', new Date(start + span).toISOString());
  return (data || []).find((b) => b.booking_id !== Number(ignoreBookingId)) || null;
}

// Super Admin Appointment Management -- see adminAppointments.js.
// Age groups (from birthdates) and mental health risk demographics -- see ageAnalytics.js.
const ageAnalytics = require('./ageAnalytics').createAgeAnalytics({
  supabase, app, requireAuth, requireRole, writeAudit,
  fetchAllRows: (b) => fetchAllRows(b), getManualFlags: () => getActiveManualFlagsByResident(),
  getOwnBarangayId: (id) => getOwnBarangayId(id), getOwnPsychologistId: (id) => getOwnPsychologistId(id), MIN: MIN_MONITORED,
});

// Private session ratings/feedback and psychologist reports (Super Admin only) -- see psychologistFeedback.js.
require('./psychologistFeedback').createPsychologistFeedback({
  supabase, app, requireAuth, requireRole, writeAudit,
  sendNotifications: (rows) => sendNotifications(rows), sniffDocumentType: (b, n) => sniffDocumentType(b, n),
});

// Super Admin finances (subscription & session earnings, settings, reports) -- see finance.js.
require('./finance').createFinance({ supabase, app, requireAuth, requireRole, writeAudit, fetchAllRows: (b) => fetchAllRows(b) });

// Resident rescheduling requests with a required reason -- see rescheduling.js.
require('./rescheduling').createRescheduling({
  supabase, app, requireAuth, requireRole, isOfferedSlot, notifyUser, writeAudit, fmtDate, fmtTime, drName, paymentDueAt,
  getOwnPsychologistId: (...a) => getOwnPsychologistId(...a), residentLink: RESIDENT_APPT_LINK, psychLink: PSYCH_APPT_LINK,
});

require('./adminAppointments').createAdminAppointments({
  supabase, app, requireAuth, requireRole, fetchAllRows, isOfferedSlot,
  expireUnpaidAppointments: () => expireUnpaidAppointments(), // defined further down
  notifyUser, writeAudit, fmtDate, fmtTime, drName,
  residentLink: RESIDENT_APPT_LINK, psychLink: PSYCH_APPT_LINK, sessionMinutes: SESSION_MINUTES,
});

// The sentence a resident agrees to when requesting an appointment (shown in
// the request pop-up too -- keep client/src/components/RequestConsentModal.jsx in step).
const IDENTITY_STATEMENT_VERSION = 'appt-identity-1.0';
const identityStatement = (psychName) => `I agree to share my identity (my name and the booking details of this request) with ${psychName ? drName(psychName) : 'this psychologist'} for counseling purposes, for this appointment only.`;

// GET /bookings/:id/identity-consent -- the resident (or the booked
// psychologist) can see the consent recorded for this appointment.
app.get('/bookings/:id/identity-consent', requireAuth, async (req, res) => {
  const { data: b } = await supabase.from('Booking').select('booking_id, resident_id, psychologist_id').eq('booking_id', Number(req.params.id)).maybeSingle();
  if (!b) return res.status(404).json({ error: 'Appointment not found' });
  let allowed = req.user.role === 'resident' && b.resident_id === req.user.user_id;
  if (!allowed && req.user.role === 'psychologist') allowed = (await getOwnPsychologistId(req.user.user_id)) === b.psychologist_id;
  if (!allowed && req.user.role === 'admin') allowed = true;
  if (!allowed) return res.status(403).json({ error: 'Not your appointment' });
  const { data, error } = await supabase.from('Appointment_Identity_Consent')
    .select('agreed, statement, statement_version, consented_at').eq('booking_id', b.booking_id).maybeSingle();
  if (error) return res.json({ recorded: false });
  res.json({ recorded: Boolean(data), ...(data || {}) });
});

// POST /bookings -- resident requests an appointment. Status: Pending Approval.
// No payment and no Care Credit are taken here.
app.post('/bookings', requireAuth, requireRole('resident'), async (req, res) => {
  const { psychologist_id, schedule } = req.body;
  const consultationMode = req.body.consultation_mode || 'online';
  const reason = String(req.body.reason || '').trim().slice(0, 1000) || null;
  if (!psychologist_id || !schedule) return res.status(400).json({ error: 'Choose a date and time first' });
  if (req.body.identity_consent !== true) {
    return res.status(400).json({ error: 'Please agree to share your identity with this psychologist for this appointment before sending the request.', code: 'IDENTITY_CONSENT_REQUIRED' });
  }
  if (!['online', 'face_to_face'].includes(consultationMode)) return res.status(400).json({ error: 'Choose Online or Face-to-Face' });

  const { data: psych } = await supabase
    .from('Psychologist').select('psychologist_id, user_id, is_verified, session_price, consultation_types, User(name)')
    .eq('psychologist_id', psychologist_id).maybeSingle();
  if (!psych?.is_verified || psych.session_price == null) return res.status(404).json({ error: 'This psychologist is not available for booking right now' });
  if (Array.isArray(psych.consultation_types) && psych.consultation_types.length && !psych.consultation_types.includes(consultationMode)) {
    return res.status(400).json({ error: 'This psychologist does not offer that consultation type' });
  }
  {
    // No duplicate bookings: the resident can't hold two live sessions that overlap.
    const startMs = new Date(schedule).getTime();
    const span = SESSION_MINUTES * 60000;
    if (Number.isNaN(startMs)) return res.status(400).json({ error: 'Choose a valid date and time' });
    const { data: mine } = await supabase
      .from('Booking').select('booking_id').eq('resident_id', req.user.user_id)
      .not('status', 'in', '(cancelled,declined,reschedule_rejected)')
      .gte('schedule', new Date(startMs - span + 1000).toISOString()).lte('schedule', new Date(startMs + span - 1000).toISOString());
    if (mine?.length) return res.status(409).json({ error: 'You already have an appointment at this time. Please choose another schedule.' });
  }
  if (!paymentDueAt(schedule)) {
    return res.status(409).json({ error: `This time starts too soon — same-day sessions need at least ${PAY_WINDOW_SAME_DAY_MIN} minutes for payment. Please choose another available schedule.` });
  }
  if (!(await isOfferedSlot(psych.psychologist_id, schedule))) {
    return res.status(409).json({ error: 'That time is no longer available. Please choose another schedule.' });
  }

  const { data, error } = await supabase.rpc('create_booking_transaction', {
    p_resident_id: req.user.user_id,
    p_psychologist_id: psych.psychologist_id,
    p_schedule: schedule,
    p_auto_confirm: false,
    p_use_credit: false,
  });
  if (error) return rpcError(res, error);

  const bookingId = data.booking.booking_id;
  const { data: booking, error: upError } = await supabase
    .from('Booking')
    .update({ consultation_mode: consultationMode, reason, status_changed_at: new Date().toISOString() })
    .eq('booking_id', bookingId).select().single();
  if (upError) {
    await supabase.from('Booking').update({ status: 'cancelled' }).eq('booking_id', bookingId);
    return rpcError(res, upError);
  }

  // The resident's identity-sharing consent for THIS appointment (ticked in the
  // request pop-up). Recorded with the exact statement, date and time.
  {
    const { error: consentError } = await supabase.from('Appointment_Identity_Consent').insert([{
      booking_id: bookingId,
      resident_id: req.user.user_id,
      psychologist_id: psych.psychologist_id,
      agreed: true,
      statement: identityStatement(psych.User?.name),
      statement_version: IDENTITY_STATEMENT_VERSION,
    }]);
    if (consentError) {
      if (/Appointment_Identity_Consent/.test(consentError.message)) {
        console.warn('[consent] Appointment_Identity_Consent table missing -- run db/appointment_identity_consent.sql');
      } else {
        await supabase.from('Booking').update({ status: 'cancelled' }).eq('booking_id', bookingId);
        return res.status(500).json({ error: 'Could not save your consent. Your request was not sent. Please try again.' });
      }
    }
  }

  await notifyUser(
    psych.user_id,
    'New appointment request',
    `${req.user.name || 'A resident'} requested an appointment on ${fmtDate(schedule)} at ${fmtTime(schedule)}. Review it in your calendar.`,
    PSYCH_APPT_LINK(bookingId),
  );
  res.status(201).json({ booking, status: 'pending' });
});

// GET /residents/me/appointments -- the resident's own appointments with
// everything the My Appointments page shows.
app.get('/residents/me/appointments', requireAuth, requireRole('resident'), async (req, res) => {
  await expireUnpaidAppointments();
  const { data, error } = await supabase
    .from('Booking')
    .select('*, Psychologist(psychologist_id, session_price, profile_photo_url, User(name)), Payment(payment_id, amount, status, receipt_no, payment_method, paid_at)')
    .eq('resident_id', req.user.user_id)
    .order('schedule', { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  const { count } = await supabase.from('Care_Credit').select('credit_id', { count: 'exact', head: true })
    .eq('resident_id', req.user.user_id).eq('status', 'available');
  // Storage path -> public URL, so the current profile photo shows on each card.
  const appointments = (data || []).map((b) => (b.Psychologist?.profile_photo_url && !/^https?:/.test(b.Psychologist.profile_photo_url)
    ? { ...b, Psychologist: { ...b.Psychologist, profile_photo_url: supabase.storage.from('psychologist-photos').getPublicUrl(b.Psychologist.profile_photo_url).data.publicUrl } }
    : b));
  res.json({ appointments, available_credits: count || 0, payment_window_hours: APPOINTMENT_PAYMENT_HOURS, payment_mode: paymentMode() });
});

async function ownPsychologistIdOr404(req, res) {
  const id = await getOwnPsychologistId(req.user.user_id);
  if (!id) res.status(404).json({ error: 'No psychologist profile found for this account' });
  return id;
}

// POST /bookings/:id/accept -- psychologist accepts: Awaiting Resident Payment.
app.post('/bookings/:id/accept', requireAuth, requireRole('psychologist'), requireVerifiedPsychologist, async (req, res) => {
  const psychologistId = await ownPsychologistIdOr404(req, res);
  if (!psychologistId) return;
  let req0Schedule = null;
  {
    const { data: req0 } = await supabase.from('Booking').select('schedule').eq('booking_id', Number(req.params.id)).eq('psychologist_id', psychologistId).maybeSingle();
    req0Schedule = req0?.schedule;
    if (req0 && !paymentDueAt(req0.schedule)) return res.status(409).json({ error: NOT_ENOUGH_PAY_TIME });
    const clash = req0 && await bufferConflict(psychologistId, req0.schedule, req.params.id);
    if (clash) {
      return res.status(409).json({ error: `This request is within 1 hour 15 minutes of another session (${fmtTime(clash.schedule)}). Sessions need a 15-minute break in between — propose a new time instead.` });
    }
  }
  const { data, error } = await supabase.rpc('accept_appointment_request', {
    p_booking_id: Number(req.params.id), p_psychologist_id: psychologistId, p_due_at: paymentDueAt(req0Schedule),
  });
  if (error) return rpcError(res, error);
  const p = await appointmentParties(req.params.id);
  const b = data.booking;
  if (data.confirmed) {
    await notifyUser(p.residentId, 'Appointment confirmed', `Your appointment with ${drName(p.psychName)} on ${fmtDate(b.schedule)} at ${fmtTime(b.schedule)} is confirmed. It was covered by your Care Credit.`, RESIDENT_APPT_LINK(b.booking_id));
  } else {
    await notifyUser(
      p.residentId, 'Appointment accepted — payment needed',
      `Good news! ${drName(p.psychName)} has accepted your appointment request for ${fmtDate(b.schedule)} at ${fmtTime(b.schedule)}. Please proceed with payment to officially confirm your appointment. Pay before ${fmtWhen(b.payment_due_at)} to keep this slot.`,
      RESIDENT_APPT_LINK(b.booking_id),
    );
  }
  res.json(data);
});

// POST /bookings/:id/decline  { reason }
app.post('/bookings/:id/decline', requireAuth, requireRole('psychologist'), async (req, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 5) return res.status(400).json({ error: 'Please give the resident a reason (at least 5 characters).' });
  const psychologistId = await ownPsychologistIdOr404(req, res);
  if (!psychologistId) return;
  const { data, error } = await supabase.rpc('decline_appointment_request', {
    p_booking_id: Number(req.params.id), p_psychologist_id: psychologistId, p_reason: reason,
  });
  if (error) return rpcError(res, error);
  const p = await appointmentParties(req.params.id);
  await notifyUser(
    p.residentId, 'Appointment request declined',
    `Your appointment request with ${drName(p.psychName)} has been declined. Reason: ${reason}. You may select another available schedule.`,
    RESIDENT_APPT_LINK(req.params.id),
  );
  res.json(data);
});

// POST /bookings/:id/propose-reschedule  { schedule, note }
app.post('/bookings/:id/propose-reschedule', requireAuth, requireRole('psychologist'), async (req, res) => {
  const { schedule } = req.body || {};
  const note = String(req.body?.note || '').trim();
  if (!schedule) return res.status(400).json({ error: 'Choose the new date and time' });
  if (note.length < 5) return res.status(400).json({ error: 'Please explain the change to the resident (at least 5 characters).' });
  const psychologistId = await ownPsychologistIdOr404(req, res);
  if (!psychologistId) return;
  if (!(await isOfferedSlot(psychologistId, schedule, Number(req.params.id)))) {
    return res.status(409).json({ error: 'That time is not one of your available slots. Please choose another.' });
  }
  const { data, error } = await supabase.rpc('propose_appointment_reschedule', {
    p_booking_id: Number(req.params.id), p_psychologist_id: psychologistId, p_new: schedule, p_note: note,
  });
  if (error) return rpcError(res, error);
  const p = await appointmentParties(req.params.id);
  await notifyUser(
    p.residentId, 'New schedule proposed',
    `${drName(p.psychName)} has suggested a new appointment schedule: ${fmtDate(schedule)} at ${fmtTime(schedule)}. Please review and accept the proposed date and time. Note: ${note}`,
    RESIDENT_APPT_LINK(req.params.id),
  );
  res.json(data);
});

// POST /bookings/:id/reschedule-response  { accept: true|false }
app.post('/bookings/:id/reschedule-response', requireAuth, requireRole('resident'), async (req, res) => {
  const accept = req.body?.accept === true;
  let dueAt = null;
  if (accept) {
    const { data: cur } = await supabase.from('Booking').select('proposed_schedule, schedule').eq('booking_id', Number(req.params.id)).eq('resident_id', req.user.user_id).maybeSingle();
    const when = cur?.proposed_schedule || cur?.schedule;
    dueAt = when ? paymentDueAt(when) : null;
    if (when && !dueAt && !(await hasPaidPayment(Number(req.params.id)))) return res.status(409).json({ error: `This new time starts too soon to leave ${PAY_WINDOW_SAME_DAY_MIN} minutes for payment. Please reject it and choose another available schedule.` });
  }
  const { data, error } = await supabase.rpc('respond_appointment_reschedule', {
    p_booking_id: Number(req.params.id), p_resident_id: req.user.user_id, p_accept: accept, p_due_at: dueAt || new Date(Date.now() + PAY_WINDOW_SAME_DAY_MIN * 60000).toISOString(),
  });
  if (error) return rpcError(res, error);
  const p = await appointmentParties(req.params.id);
  const b = data.booking;
  await notifyUser(
    p.psychUserId,
    accept ? 'Proposed schedule accepted' : 'Proposed schedule rejected',
    accept
      ? `${p.residentName} accepted the new schedule: ${fmtDate(b.schedule)} at ${fmtTime(b.schedule)}.${data.already_paid ? ' The appointment remains confirmed.' : ' They will now complete payment.'}`
      : `${p.residentName} rejected the proposed schedule. The time slot is free again.`,
    PSYCH_APPT_LINK(req.params.id),
  );
  if (accept && !data.already_paid) {
    await notifyUser(p.residentId, 'Payment needed to confirm', `You accepted the new schedule (${fmtDate(b.schedule)} at ${fmtTime(b.schedule)}). Please complete payment before ${fmtWhen(b.payment_due_at)} to confirm your appointment.`, RESIDENT_APPT_LINK(b.booking_id));
  }
  res.json(data);
});

async function notifyAppointmentConfirmed(bookingId) {
  const p = await appointmentParties(bookingId);
  if (!p.booking) return;
  await notifyUser(
    p.residentId, 'Appointment confirmed',
    `Your appointment is officially confirmed! Your payment was successful. You are scheduled with ${drName(p.psychName)} on ${fmtDate(p.booking.schedule)} at ${fmtTime(p.booking.schedule)}.`,
    RESIDENT_APPT_LINK(bookingId),
  );
  await notifyUser(
    p.psychUserId, 'Appointment confirmed',
    `A resident has completed payment for the appointment. The appointment is now officially confirmed. (${p.residentName}, ${fmtDate(p.booking.schedule)} at ${fmtTime(p.booking.schedule)})`,
    PSYCH_APPT_LINK(bookingId),
  );
}

// POST /bookings/:id/pay-with-credit -- resident uses a Care Credit to pay.
app.post('/bookings/:id/pay-with-credit', requireAuth, requireRole('resident'), async (req, res) => {
  const { data, error } = await supabase.rpc('pay_appointment_with_credit', {
    p_booking_id: Number(req.params.id), p_resident_id: req.user.user_id,
  });
  if (error) return rpcError(res, error);
  await notifyAppointmentConfirmed(req.params.id);
  res.json(data);
});

// Releases accepted appointments whose payment deadline passed. Before
// releasing one with an open PayMongo checkout, PayMongo is asked whether it
// was actually paid, so a resident who paid at the last minute is confirmed,
// not cancelled.
let expiringNow = false;
async function expireUnpaidAppointments() {
  if (expiringNow) return;
  expiringNow = true;
  try {
    const { data: due, error } = await supabase
      .from('Booking')
      .select('booking_id, status, Payment(payment_id, status, paymongo_checkout_session_id)')
      .in('status', ['awaiting_payment', 'reschedule_accepted'])
      .lt('payment_due_at', new Date().toISOString());
    if (error) { console.error('[appointments] expiry check failed:', error.message); return; }
    if (!due?.length) return;
    for (const b of due) {
      const pending = (b.Payment || []).filter((x) => x.status === 'pending');
      let paidNow = false;
      for (const pay of pending) {
        if (pay.paymongo_checkout_session_id && process.env.PAYMONGO_SECRET_KEY) {
          const r = await syncPaymongoPayment(pay.payment_id, pay.paymongo_checkout_session_id).catch(() => null);
          if (r?.paid) paidNow = true;
        }
      }
      if (paidNow) continue;
      // Never cancel a paid appointment (e.g. a payment recorded just now).
      if (await hasPaidPayment(b.booking_id)) continue;
      const { data: released } = await supabase
        .from('Booking')
        .update({ status: 'cancelled', cancellation_reason: 'payment_deadline', payment_due_at: null, status_changed_at: new Date().toISOString() })
        .eq('booking_id', b.booking_id).eq('status', b.status)
        .select('booking_id');
      if (!released?.length) continue;
      await supabase.from('Payment').update({ status: 'cancelled' }).eq('booking_id', b.booking_id).eq('status', 'pending');
      const p = await appointmentParties(b.booking_id);
      await notifyUser(p.residentId, 'Payment deadline passed', `The payment deadline for your appointment with ${drName(p.psychName)} on ${fmtDate(p.booking.schedule)} at ${fmtTime(p.booking.schedule)} has passed, so the time slot was released. You may request another schedule.`, RESIDENT_APPT_LINK(b.booking_id));
      await notifyUser(p.psychUserId, 'Unpaid appointment released', `${p.residentName}'s accepted appointment on ${fmtDate(p.booking.schedule)} at ${fmtTime(p.booking.schedule)} was not paid in time, so the slot is open again.`, PSYCH_APPT_LINK(b.booking_id));
      emitBookingUpdated({ bookingId: b.booking_id });
    }
  } catch (err) {
    console.error('[appointments] expiry check failed:', err.message);
  } finally {
    expiringNow = false;
  }
}
setTimeout(expireUnpaidAppointments, 20 * 1000);
// Every minute, on the server -- works with nobody signed in.
setInterval(() => { expireUnpaidAppointments(); remindUnpaidAppointments(); }, 60 * 1000);

async function hasPaidPayment(bookingId) {
  const { data } = await supabase.from('Payment').select('payment_id').eq('booking_id', bookingId).eq('status', 'paid').limit(1);
  return Boolean(data?.length);
}

// One reminder per deadline, sent when 15 minutes (or less) are left.
async function remindUnpaidAppointments() {
  try {
    const now = Date.now();
    const { data } = await supabase.from('Booking')
      .select('booking_id, resident_id, schedule, payment_due_at')
      .in('status', ['awaiting_payment', 'reschedule_accepted'])
      .gt('payment_due_at', new Date(now).toISOString())
      .lte('payment_due_at', new Date(now + 15 * 60000).toISOString());
    if (!data?.length) return;
    await sendNotifications(data.map((b) => ({
      user_id: b.resident_id,
      title: 'Payment due soon',
      body: `Complete your payment before ${fmtTime(b.payment_due_at)} (${Math.max(1, Math.round((new Date(b.payment_due_at) - now) / 60000))} min left) to keep your appointment on ${fmtDate(b.schedule)} at ${fmtTime(b.schedule)}. Unpaid appointments are cancelled automatically.`,
      link: RESIDENT_APPT_LINK(b.booking_id),
      category: 'action_required', topic: 'payments', priority: 'high',
      dedupe_key: `pay-due:${b.booking_id}:${b.payment_due_at}`,
    })));
  } catch (err) { console.error('[appointments] payment reminder failed:', err.message); }
}

// Asks PayMongo whether a checkout session was paid; if so, records the
// payment and confirms the appointment (once). Returns { paid, payment }.
async function syncPaymongoPayment(paymentId, checkoutSessionId) {
  const session = await paymongoRequest('GET', `/checkout_sessions/${checkoutSessionId}`);
  const paidPayment = (session.data.attributes.payments || []).find((x) => x.attributes.status === 'paid');
  if (!paidPayment) return { paid: false };
  const { data, error } = await supabase.rpc('confirm_appointment_payment', {
    p_payment_id: Number(paymentId), p_paymongo_payment_id: paidPayment.id,
  });
  if (error) throw error;
  if (data.newly_confirmed) await notifyAppointmentConfirmed(data.booking.booking_id);
  return { paid: true, payment: data.payment, booking: data.booking };
}

// GET /psychologists/me/booking-requests — the logged-in psychologist's own pending
// appointment requests, oldest first.
app.get('/psychologists/me/booking-requests', requireAuth, requireRole('psychologist'), async (req, res) => {
  const { data: psychologist, error: psychError } = await supabase
    .from('Psychologist')
    .select('psychologist_id')
    .eq('user_id', req.user.user_id)
    .single();

  if (psychError || !psychologist) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data, error } = await supabase
    .from('Booking')
    .select('*, User(name, email, barangay_id, Barangay(name)), Payment(payment_id, status, amount, receipt_no, payment_method, paid_at)')
    .eq('psychologist_id', psychologist.psychologist_id)
    .eq('status', 'pending')
    .order('created_at', { ascending: true });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// GET /psychologists/me/bookings?status=confirmed&start=YYYY-MM-DD&end=YYYY-MM-DD
// — the logged-in psychologist's own bookings (as opposed to /booking-requests
// above, which is pending-only), with Payment status/amount joined in so the
// Appointment Management calendar can derive each card's real status (pending /
// awaiting payment / confirmed & paid / cancelled / declined) without a second
// round trip per booking. start/end filter by `schedule`, inclusive, for a
// calendar view's visible range -- both optional, omitting them returns everything.
app.get('/psychologists/me/bookings', requireAuth, requireRole('psychologist'), async (req, res) => {
  await expireUnpaidAppointments();
  const { data: psychologist, error: psychError } = await supabase
    .from('Psychologist')
    .select('psychologist_id')
    .eq('user_id', req.user.user_id)
    .single();

  if (psychError || !psychologist) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  let query = supabase
    .from('Booking')
    .select('*, User(name, email, barangay_id, Barangay(name)), Payment(payment_id, status, amount, receipt_no, payment_method, paid_at)')
    .eq('psychologist_id', psychologist.psychologist_id)
    .order('schedule', { ascending: true });

  if (req.query.status) query = query.eq('status', req.query.status);
  if (req.query.start) query = query.gte('schedule', req.query.start);
  if (req.query.end) query = query.lte('schedule', req.query.end);

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// A session counts as completed ONLY when completed_at is set (see
// db/booking_completed_at.sql). It can be set once the session is confirmed,
// paid, and its start time has passed.
function bookingIsPaid(b) {
  const payments = Array.isArray(b.Payment) ? b.Payment : (b.Payment ? [b.Payment] : []);
  return payments.some((p) => p.status === 'paid');
}

// GET /psychologists/me/completed-sessions -- Appointment Management's
// "Completed Sessions" tab. Returns:
//   completed            bookings actually marked completed (completed_at set)
//   awaiting_completion  confirmed + paid sessions whose time has passed but
//                        that nobody has marked completed yet (shown separately,
//                        never counted as completed)
app.get('/psychologists/me/completed-sessions', requireAuth, requireRole('psychologist'), async (req, res) => {
  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const fields = 'booking_id, resident_id, schedule, status, session_type, care_credit_id, rescheduled_at, completed_at, created_at, User(name), Payment(status, amount)';
  const [completedRes, pastRes] = await Promise.all([
    supabase.from('Booking').select(fields)
      .eq('psychologist_id', psychologistId)
      .eq('status', 'confirmed')
      .not('completed_at', 'is', null)
      .order('schedule', { ascending: false }),
    supabase.from('Booking').select(fields)
      .eq('psychologist_id', psychologistId)
      .eq('status', 'confirmed')
      .is('completed_at', null)
      .lt('schedule', new Date().toISOString())
      .order('schedule', { ascending: false }),
  ]);
  if (completedRes.error) {
    const missing = /completed_at/.test(completedRes.error.message);
    return res.status(500).json({
      error: missing ? 'Completed Sessions needs the db/booking_completed_at.sql migration to be run first.' : completedRes.error.message,
    });
  }
  if (pastRes.error) return res.status(500).json({ error: pastRes.error.message });

  res.json({
    completed: completedRes.data,
    awaiting_completion: pastRes.data.filter(bookingIsPaid),
  });
});

// POST /bookings/:id/complete -- psychologist marks one of their own sessions
// as completed. The conditional update (completed_at IS NULL) makes it
// idempotent under double-clicks / two tabs.
app.post('/bookings/:id/complete', requireAuth, requireRole('psychologist'), async (req, res) => {
  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data: booking, error } = await supabase
    .from('Booking')
    .select('booking_id, psychologist_id, schedule, status, completed_at, Payment(status)')
    .eq('booking_id', req.params.id)
    .single();
  if (error || !booking) return res.status(404).json({ error: 'Booking not found' });
  if (booking.psychologist_id !== psychologistId) return res.status(403).json({ error: 'This is not your session' });
  if (booking.completed_at) return res.status(409).json({ error: 'This session is already marked as completed' });
  if (booking.status !== 'confirmed') return res.status(409).json({ error: 'Only confirmed sessions can be marked as completed' });
  if (!bookingIsPaid(booking)) return res.status(409).json({ error: 'This session has not been paid yet, so it cannot be marked as completed' });
  if (new Date(booking.schedule) > new Date()) {
    return res.status(409).json({ error: 'This session has not started yet, so it cannot be marked as completed' });
  }

  const { data, error: updateError } = await supabase
    .from('Booking')
    .update({ completed_at: new Date().toISOString() })
    .eq('booking_id', booking.booking_id)
    .is('completed_at', null)
    .select('*, User(name), Payment(status, amount)');
  if (updateError) return res.status(500).json({ error: updateError.message });
  if (!data || data.length === 0) return res.status(409).json({ error: 'This session is already marked as completed' });
  {
    const b = data[0];
    const { data: me } = await supabase.from('User').select('name').eq('user_id', req.user.user_id).maybeSingle();
    await sendNotifications([{
      user_id: b.resident_id, type: 'system', title: 'How was your session?',
      body: `Your session with ${me?.name ? (/^dr\.?\s/i.test(me.name) ? me.name : `Dr. ${me.name}`) : 'your psychologist'} is complete. You can privately rate it, share feedback, or report a concern. Only the OpenUp admin team sees your answers.`,
      link: `/appointments?id=${b.booking_id}&feedback=1`, read: false,
    }]).catch(() => {});
    emitBookingUpdated({ bookingId: b.booking_id });
  }
  res.json(data[0]);
});

// GET /psychologists/me/dashboard-summary — stats + charts for the Dashboard home page.
app.get('/psychologists/me/dashboard-summary', requireAuth, requireRole('psychologist'), async (req, res) => {
  const { data: psychologist, error: psychError } = await supabase
    .from('Psychologist')
    .select('psychologist_id')
    .eq('user_id', req.user.user_id)
    .single();

  if (psychError || !psychologist) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data: bookings, error: bookingsError } = await supabase
    .from('Booking')
    .select('booking_id, resident_id, schedule, status, completed_at, consultation_mode, Payment(status)')
    .eq('psychologist_id', psychologist.psychologist_id);

  if (bookingsError) return res.status(500).json({ error: bookingsError.message });

  const now = new Date();
  // "Today" in Philippine time (a 7 AM session is not "yesterday" just because it is still the previous day in UTC).
  const todayStr = engYmd(now);
  const currentMonthKey = todayStr.slice(0, 7);
  const phDate = (iso) => engYmd(new Date(iso));

  const ENDED = ['cancelled', 'declined', 'reschedule_rejected'];
  const confirmedBookings = bookings.filter((b) => b.status === 'confirmed');
  const liveBookings = bookings.filter((b) => !ENDED.includes(b.status));
  const todaysSessions = liveBookings.filter((b) => phDate(b.schedule) === todayStr).sort((a, b) => a.schedule.localeCompare(b.schedule));
  // Completed = actually marked completed, not merely "the time has passed".
  const completedSessions = bookings.filter((b) => b.completed_at);
  const awaitingCompletion = confirmedBookings.filter((b) => !b.completed_at && new Date(b.schedule).getTime() + 60 * 60000 < now.getTime());
  const upcomingWeek = confirmedBookings.filter((b) => !b.completed_at && new Date(b.schedule) > now && new Date(b.schedule).getTime() <= now.getTime() + 7 * 86400000);
  const nextSession = confirmedBookings.filter((b) => !b.completed_at && new Date(b.schedule) > now).sort((a, b) => a.schedule.localeCompare(b.schedule))[0] || null;
  const pendingRequests = bookings.filter((b) => b.status === 'pending');

  // Monthly earnings: only count Payment rows actually marked 'paid' as earned. A
  // 'pending' payment is money the resident hasn't paid yet -- counting it as
  // "earnings" would claim money that was never actually received.
  const thisMonthBookingIds = confirmedBookings
    .filter((b) => phDate(b.schedule).slice(0, 7) === currentMonthKey)
    .map((b) => b.booking_id);

  let monthlyEarningsPaid = 0;
  let monthlyEarningsPending = 0;
  if (thisMonthBookingIds.length > 0) {
    const { data: payments, error: paymentsError } = await supabase
      .from('Payment')
      .select('booking_id, psychologist_payout, status')
      .in('booking_id', thisMonthBookingIds);
    if (paymentsError) return res.status(500).json({ error: paymentsError.message });
    for (const p of payments) {
      if (p.status === 'paid') monthlyEarningsPaid += Number(p.psychologist_payout);
      else if (p.status === 'pending') monthlyEarningsPending += Number(p.psychologist_payout);
    }
  }

  // Appointments per month: last 7 months including the current one, counting any
  // live (non-cancelled/declined) booking regardless of status. Everything here uses
  // UTC consistently (both the key AND its label) -- schedule strings from Postgres are
  // UTC, so building the key from a *local* Date (new Date(y, m, 1)) shifted the whole
  // window by a day/month in timezones ahead of UTC (e.g. Philippines, UTC+8), silently
  // dropping the current month's bookings because the key no longer matched.
  const monthKeys = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    monthKeys.push({
      key: d.toISOString().slice(0, 7),
      label: d.toLocaleString('default', { month: 'short', timeZone: 'UTC' }),
    });
  }
  const monthCounts = Object.fromEntries(monthKeys.map((m) => [m.key, 0]));
  bookings
    .filter((b) => b.status !== 'cancelled' && b.status !== 'declined')
    .forEach((b) => {
      const key = b.schedule.slice(0, 7);
      if (key in monthCounts) monthCounts[key] += 1;
    });
  const appointmentsPerMonth = monthKeys.map((m) => ({ month: m.label, count: monthCounts[m.key] }));

  // Mood distribution: for each distinct resident with a confirmed booking here,
  // compare their two most recent Mood_Entry rows. Needs at least 2 entries to
  // classify at all -- a client with 0 or 1 entries is left out rather than guessed at.
  // Only clients who allow "Share my wellness data with my psychologists"
  // (same rule as the client wellness view); no setting recorded = shared.
  const allClientIds = [...new Set(confirmedBookings.map((b) => b.resident_id))];
  let clientIds = allClientIds;
  if (allClientIds.length) {
    const { data: consents } = await supabase.from('User_Consent').select('*').in('user_id', allClientIds);
    const byUser = new Map((consents || []).map((c) => [c.user_id, c]));
    clientIds = allClientIds.filter((id) => { const sh = optionalConsentsOf(byUser.get(id)); return sh === null ? true : sh.share_wellness; });
  }
  let improving = 0;
  let stable = 0;
  let needsAttention = 0;

  if (clientIds.length > 0) {
    const { data: moodEntries, error: moodError } = await supabase
      .from('Mood_Entry')
      .select('user_id, mood_level, created_at')
      .in('user_id', clientIds)
      .order('created_at', { ascending: false });

    if (!moodError && moodEntries) {
      const latestTwoByUser = {};
      for (const entry of moodEntries) {
        if (!latestTwoByUser[entry.user_id]) latestTwoByUser[entry.user_id] = [];
        if (latestTwoByUser[entry.user_id].length < 2) latestTwoByUser[entry.user_id].push(entry.mood_level);
      }
      for (const clientId of clientIds) {
        const [latest, previous] = latestTwoByUser[clientId] || [];
        if (latest == null || previous == null) continue;
        if (latest > previous) improving += 1;
        else if (latest < previous) needsAttention += 1;
        else stable += 1;
      }
    }
  }

  const classifiedCount = improving + stable + needsAttention;

  res.json({
    today_sessions: todaysSessions.length,
    pending_requests: pendingRequests.length,
    completed_sessions: completedSessions.length,
    awaiting_completion: awaitingCompletion.length,
    upcoming_7d: upcomingWeek.length,
    next_session: nextSession ? { booking_id: nextSession.booking_id, schedule: nextSession.schedule } : null,
    active_clients: allClientIds.length,
    mood_sharing_clients: clientIds.length,
    monthly_earnings_paid: monthlyEarningsPaid,
    monthly_earnings_pending: monthlyEarningsPending,
    appointments_per_month: appointmentsPerMonth,
    mood_distribution:
      classifiedCount > 0
        ? {
            improving: Math.round((improving / classifiedCount) * 100),
            stable: Math.round((stable / classifiedCount) * 100),
            needs_attention: Math.round((needsAttention / classifiedCount) * 100),
            improving_count: improving,
            stable_count: stable,
            needs_attention_count: needsAttention,
          }
        : null,
    todays_sessions_detail: todaysSessions.map((b) => {
      const start = new Date(b.schedule).getTime();
      const paid = (b.Payment || []).some((p) => p.status === 'paid');
      let state;
      if (b.completed_at) state = 'completed';
      else if (b.status === 'pending') state = 'pending';
      else if (b.status !== 'confirmed') state = 'awaiting_payment';
      else if (!paid) state = 'awaiting_payment';
      else if (now.getTime() < start - 15 * 60000) state = 'upcoming';
      else if (now.getTime() <= start + 60 * 60000) state = 'in_progress';
      else state = 'needs_completion';
      return { booking_id: b.booking_id, resident_id: b.resident_id, schedule: b.schedule, consultation_mode: b.consultation_mode, state };
    }),
  });
});

// GET /psychologists/me/session-activity?view=weekly|monthly|yearly&year=YYYY --
// how many sessions this psychologist had per week / month (not cancelled or
// declined, by session date in Philippine time), with how many were marked
// completed. Same periods and summary as /lgu/me/engagement.
app.get('/psychologists/me/session-activity', requireAuth, requireRole('psychologist'), async (req, res) => {
  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });
  const view = ['weekly', 'monthly', 'yearly'].includes(req.query.view) ? req.query.view : 'weekly';
  const today = engYmd(new Date());
  const thisYear = Number(today.slice(0, 4));
  const thisMonth = Number(today.slice(5, 7)) - 1;
  const buckets = [];
  let year = thisYear;
  if (view === 'weekly') {
    const monday = engAddDays(today, -((new Date(`${today}T12:00:00+08:00`).getUTCDay() + 6) % 7));
    for (let i = 11; i >= 0; i -= 1) { const start = engAddDays(monday, -7 * i); buckets.push({ start, end: engAddDays(start, 6) }); }
  } else if (view === 'monthly') {
    for (let i = 11; i >= 0; i -= 1) {
      const d = new Date(Date.UTC(thisYear, thisMonth - i, 1));
      const y = d.getUTCFullYear(); const m = d.getUTCMonth();
      buckets.push({ start: `${y}-${String(m + 1).padStart(2, '0')}-01`, end: engMonthEnd(y, m) });
    }
  } else {
    year = Number(req.query.year) || thisYear;
    if (year > thisYear || year < 2000) return res.status(400).json({ error: 'Choose a year up to this year.' });
    for (let m = 0; m < 12; m += 1) buckets.push({ start: `${year}-${String(m + 1).padStart(2, '0')}-01`, end: engMonthEnd(year, m) });
  }
  let current; let previous;
  if (view === 'yearly') {
    const end = year === thisYear ? today : `${year}-12-31`;
    current = { start: `${year}-01-01`, end };
    previous = { start: `${year - 1}-01-01`, end: `${year - 1}${end.slice(4)}` };
  } else {
    current = { start: buckets[11].start, end: today };
    previous = { start: buckets[10].start, end: buckets[10].end };
  }
  const { data: rows, error } = await supabase.from('Booking')
    .select('schedule, status, completed_at').eq('psychologist_id', psychologistId)
    .not('status', 'in', '(cancelled,declined,reschedule_rejected)');
  if (error) return res.status(500).json({ error: 'Could not load session activity.' });
  // Only sessions up to today count as "held" (future bookings aren't activity yet).
  const sessions = rows.map((r) => ({ day: engYmd(new Date(r.schedule)), completed: !!r.completed_at })).filter((r) => r.day <= today);
  const inRange = (a, b) => sessions.filter((x) => x.day >= a && x.day <= b);
  const firstYear = sessions.length ? Number(sessions.map((x) => x.day).sort()[0].slice(0, 4)) : thisYear;
  const series = buckets.map((b, i) => {
    const future = b.start > today;
    let label; let rangeLabel;
    if (view === 'weekly') {
      const prevMonth = i > 0 ? buckets[i - 1].start.slice(5, 7) : null;
      label = prevMonth === b.start.slice(5, 7) ? engFmt(b.start, { day: 'numeric' }) : engFmt(b.start, { month: 'short', day: 'numeric' });
      rangeLabel = `${engFmt(b.start, { month: 'short', day: 'numeric' })} – ${engFmt(b.end, { month: 'short', day: 'numeric', year: 'numeric' })}${b.end > today ? ' (so far)' : ''}`;
    } else {
      const month = engFmt(b.start, { month: 'short' });
      label = view === 'monthly' && (i === 0 || b.start.slice(5, 7) === '01') ? `${month} '${b.start.slice(2, 4)}` : month;
      rangeLabel = `${engFmt(b.start, { month: 'long', year: 'numeric' })}${b.start <= today && b.end > today ? ' (so far)' : ''}`;
    }
    const inB = future ? [] : inRange(b.start, b.end);
    return { label, range_label: rangeLabel, start: b.start, end: b.end, sessions: future ? null : inB.length, completed: future ? null : inB.filter((x) => x.completed).length, future };
  });
  const cur = inRange(current.start, current.end).length;
  const prev = inRange(previous.start, previous.end).length;
  res.json({
    view, year,
    available_years: Array.from({ length: thisYear - firstYear + 1 }, (_, i) => thisYear - i),
    series,
    summary: {
      current: cur, previous: prev,
      change_pct: prev > 0 ? Math.round(((cur - prev) / prev) * 100) : null,
      current_range: `${engFmt(current.start, { month: 'short', day: 'numeric' })} – ${engFmt(current.end, { month: 'short', day: 'numeric', year: 'numeric' })}`,
      previous_range: `${engFmt(previous.start, { month: 'short', day: 'numeric' })} – ${engFmt(previous.end, { month: 'short', day: 'numeric', year: 'numeric' })}`,
    },
  });
});

// GET /psychologists/me/reports lives in psychReports.js (sessions, earnings,
// payment history for the signed-in psychologist over a date range).
require('./psychReports').createPsychReports({ supabase, app, requireAuth, requireRole, getOwnPsychologistId });

// POST /bookings/:id/accept — confirms the request: consumes the reserved credit (if
// any) and creates the Payment. See db/booking_accept_decline.sql.
app.post('/bookings/:id/cancel', requireAuth, requireRole('resident'), async (req, res) => {
  const { data: booking, error: findError } = await supabase
    .from('Booking')
    .select('resident_id, Payment(status)')
    .eq('booking_id', req.params.id)
    .single();

  if (findError || !booking) return res.status(404).json({ error: 'Booking not found' });
  if (booking.resident_id !== req.user.user_id) return res.status(403).json({ error: 'This is not your booking' });

  // Once paid (cash or Care Credit), a session can be rescheduled but not
  // cancelled -- same no-show/cancellation policy a real counseling practice
  // would hold psychologists' reserved time against.
  if (booking.Payment?.some((p) => p.status === 'paid')) {
    return res.status(409).json({ error: "This session is already paid and can't be cancelled. You can reschedule it instead." });
  }

  const { data, error } = await supabase.rpc('admin_cancel_booking', { p_booking_id: req.params.id });

  if (error) {
    if (error.message === 'BOOKING_NOT_FOUND') return res.status(404).json({ error: 'Booking not found' });
    if (error.message === 'ALREADY_TERMINAL') return res.status(409).json({ error: 'This booking is already cancelled or declined' });
    return res.status(500).json({ error: error.message });
  }

  await supabase.from('Booking').update({ cancellation_reason: 'resident', status_changed_at: new Date().toISOString() }).eq('booking_id', req.params.id);
  const p = await appointmentParties(req.params.id);
  await notifyUser(p.psychUserId, 'Appointment cancelled', `${p.residentName} cancelled their appointment on ${fmtDate(p.booking.schedule)} at ${fmtTime(p.booking.schedule)}. The slot is open again.`, PSYCH_APPT_LINK(req.params.id));
  res.json(data);
});

// PATCH /bookings/:id/reschedule — body: { schedule }. A confirmed booking resets to
// 'pending' so the psychologist re-accepts the new time — see db/reschedule_booking.sql.
app.patch('/bookings/:id/reschedule', requireAuth, requireRole('resident'), async (req, res) => {
  // Replaced by POST /bookings/:id/reschedule-requests (reason + psychologist approval).
  return res.status(410).json({ error: 'Please use Reschedule Appointment: choose a new time and a reason, and your psychologist will approve it.' });
  // eslint-disable-next-line no-unreachable
  const { schedule } = req.body;
  if (!schedule) return res.status(400).json({ error: 'schedule is required' });
  {
    // Same rule as a new booking: an offered, free time with the 15-minute break kept.
    const { data: own } = await supabase.from('Booking').select('psychologist_id, resident_id').eq('booking_id', Number(req.params.id)).maybeSingle();
    if (own && own.resident_id === req.user.user_id && !(await isOfferedSlot(own.psychologist_id, schedule, Number(req.params.id)))) {
      return res.status(409).json({ error: 'That time is no longer available. Please choose another schedule.' });
    }
  }

  const { data, error } = await supabase.rpc('reschedule_booking', {
    p_booking_id: req.params.id,
    p_resident_id: req.user.user_id,
    p_new_schedule: schedule,
  });

  if (error) {
    if (error.message === 'BOOKING_NOT_FOUND') return res.status(404).json({ error: 'Booking not found' });
    if (error.message === 'NOT_YOUR_BOOKING') return res.status(403).json({ error: 'This is not your booking' });
    if (error.message === 'ALREADY_TERMINAL') return res.status(409).json({ error: 'This booking is already cancelled or declined' });
    if (error.code === '23505') return res.status(409).json({ error: 'That psychologist already has a booking at that time' });
    return res.status(500).json({ error: error.message });
  }

  // Best-effort: flags this booking as "Rescheduled" for the psychologist's
  // Appointment Management calendar color coding.
  await supabase.from('Booking').update({ rescheduled_at: new Date().toISOString() }).eq('booking_id', req.params.id);

  res.json(data);
});

// POST /bookings/:id/psychologist-cancel — mirrors the resident cancel route,
// ownership checked against the psychologist side instead. Reuses
// admin_cancel_booking since the unwind logic (release credit, refund/cancel
// Payment) doesn't depend on who initiated it.
app.post('/bookings/:id/psychologist-cancel', requireAuth, requireRole('psychologist'), async (req, res) => {
  const { data: psychologist, error: psychError } = await supabase
    .from('Psychologist')
    .select('psychologist_id')
    .eq('user_id', req.user.user_id)
    .single();

  if (psychError || !psychologist) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data: booking, error: findError } = await supabase
    .from('Booking')
    .select('psychologist_id')
    .eq('booking_id', req.params.id)
    .single();

  if (findError || !booking) return res.status(404).json({ error: 'Booking not found' });
  if (booking.psychologist_id !== psychologist.psychologist_id) return res.status(403).json({ error: 'This is not your booking' });

  const { data, error } = await supabase.rpc('admin_cancel_booking', { p_booking_id: req.params.id });

  if (error) {
    if (error.message === 'BOOKING_NOT_FOUND') return res.status(404).json({ error: 'Booking not found' });
    if (error.message === 'ALREADY_TERMINAL') return res.status(409).json({ error: 'This booking is already cancelled or declined' });
    return res.status(500).json({ error: error.message });
  }

  await supabase.from('Booking').update({ cancellation_reason: 'psychologist', status_changed_at: new Date().toISOString() }).eq('booking_id', req.params.id);
  const p = await appointmentParties(req.params.id);
  const refunded = data?.booking && (await supabase.from('Payment').select('status').eq('booking_id', req.params.id).eq('status', 'refunded')).data?.length;
  await notifyUser(p.residentId, 'Appointment cancelled', `${drName(p.psychName)} cancelled your appointment on ${fmtDate(p.booking.schedule)} at ${fmtTime(p.booking.schedule)}.${refunded ? ' Your payment will be refunded according to the cancellation policy.' : ''} You may request another schedule.`, RESIDENT_APPT_LINK(req.params.id));
  res.json(data);
});

// POST /bookings/:id/resend-payment-notification — for a confirmed-but-unpaid
// booking, re-sends the resident a reminder notification. The Appointment
// Management calendar's "Awaiting Payment" card action.
app.post('/bookings/:id/resend-payment-notification', requireAuth, requireRole('psychologist'), async (req, res) => {
  const { data: psychologist, error: psychError } = await supabase
    .from('Psychologist')
    .select('psychologist_id')
    .eq('user_id', req.user.user_id)
    .single();
  if (psychError || !psychologist) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data: booking, error: findError } = await supabase
    .from('Booking')
    .select('resident_id, psychologist_id, schedule, Payment(status)')
    .eq('booking_id', req.params.id)
    .single();
  if (findError || !booking) return res.status(404).json({ error: 'Booking not found' });
  if (booking.psychologist_id !== psychologist.psychologist_id) return res.status(403).json({ error: 'This is not your booking' });
  if (booking.Payment?.some((p) => p.status === 'paid')) {
    return res.status(409).json({ error: 'This session is already paid for' });
  }

  const { error } = await sendNotifications([{
    user_id: booking.resident_id,
    type: 'system',
    title: 'Payment reminder',
    body: `Your session on ${new Date(booking.schedule).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })} is still awaiting payment.`,
    link: RESIDENT_APPT_LINK(req.params.id),
    read: false,
  }]);
  if (error) return res.status(500).json({ error: error.message });

  res.json({ sent: true });
});

// PATCH /bookings/:id/psychologist-reschedule — body: { schedule }. See
// db/psychologist_reschedule_booking.sql for why this leaves status/Payment/
// Care_Credit untouched, unlike the resident-initiated reschedule above.
app.patch('/bookings/:id/psychologist-reschedule', requireAuth, requireRole('psychologist'), async (req, res) => {
  const { schedule } = req.body;
  if (!schedule) return res.status(400).json({ error: 'schedule is required' });

  const { data: psychologist, error: psychError } = await supabase
    .from('Psychologist')
    .select('psychologist_id')
    .eq('user_id', req.user.user_id)
    .single();

  if (psychError || !psychologist) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data, error } = await supabase.rpc('psychologist_reschedule_booking', {
    p_booking_id: req.params.id,
    p_psychologist_id: psychologist.psychologist_id,
    p_new_schedule: schedule,
  });

  if (error) {
    if (error.message === 'BOOKING_NOT_FOUND') return res.status(404).json({ error: 'Booking not found' });
    if (error.message === 'NOT_YOUR_BOOKING') return res.status(403).json({ error: 'This is not your booking' });
    if (error.message === 'ALREADY_TERMINAL') return res.status(409).json({ error: 'This booking is already cancelled or declined' });
    if (error.code === '23505') return res.status(409).json({ error: 'You already have a booking at that time' });
    return res.status(500).json({ error: error.message });
  }

  // Best-effort: the reschedule already succeeded either way, so a failed
  // notification insert shouldn't fail this response.
  await sendNotifications([{
    user_id: data.booking.resident_id,
    type: 'system',
    title: 'Session rescheduled',
    body: `Your psychologist moved your session to ${new Date(data.booking.schedule).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}.`,
    link: `/session/${req.params.id}`,
    read: false,
  }]);

  // Best-effort: flags this booking as "Rescheduled" for the Appointment
  // Management calendar's color coding -- the reschedule itself already succeeded.
  await supabase.from('Booking').update({ rescheduled_at: new Date().toISOString() }).eq('booking_id', req.params.id);

  res.json(data);
});

// GET /psychologists/me/notes — every session note this psychologist has
// ever written, across all their clients, newest first. Without this the
// only way to find a note was to already remember which booking it was on
// and open that specific session -- this is the "Notes" sidebar page.
app.get('/psychologists/me/notes', requireAuth, requireRole('psychologist'), async (req, res) => {
  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data, error } = await supabase
    .from('Session_Note')
    .select('note_id, booking_id, body, created_at, updated_at, Booking(schedule, User(name))')
    .eq('psychologist_id', psychologistId)
    .order('created_at', { ascending: false });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// GET /bookings/:id/notes — PRIVATE counseling notes for this session
// (db/session_notes.sql). Only the booked psychologist can read or write them;
// the resident and everyone else get 403. In-call chat is never copied here.
app.get('/bookings/:id/notes', requireAuth, requireRole('psychologist'), async (req, res) => {
  const role = await getBookingParticipantRole(req.params.id, req.user);
  if (role !== 'psychologist') return res.status(403).json({ error: 'Only the psychologist for this session can see its notes' });

  const { data, error } = await supabase
    .from('Session_Note')
    .select('body, created_at, updated_at')
    .eq('booking_id', req.params.id)
    .maybeSingle();

  if (error) return res.status(500).json({ error: error.message });
  res.json(data || { body: '' });
});

app.put('/bookings/:id/notes', requireAuth, requireRole('psychologist'), async (req, res) => {
  const { body } = req.body;
  if (body === undefined) return res.status(400).json({ error: 'body is required' });

  const { data: psychologist, error: psychError } = await supabase
    .from('Psychologist')
    .select('psychologist_id')
    .eq('user_id', req.user.user_id)
    .single();

  if (psychError || !psychologist) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data: booking, error: findError } = await supabase
    .from('Booking')
    .select('psychologist_id, resident_id')
    .eq('booking_id', req.params.id)
    .single();

  if (findError || !booking) return res.status(404).json({ error: 'Booking not found' });
  if (booking.psychologist_id !== psychologist.psychologist_id) return res.status(403).json({ error: 'This is not your booking' });

  // Notes are private to the psychologist, so the resident is not notified.
  const notifyResident = () => {};

  const { data: existing } = await supabase
    .from('Session_Note')
    .select('note_id')
    .eq('booking_id', req.params.id)
    .maybeSingle();

  if (existing) {
    const { data, error } = await supabase
      .from('Session_Note')
      .update({ body, updated_at: new Date().toISOString() })
      .eq('note_id', existing.note_id)
      .select('body, created_at, updated_at');
    if (error) return res.status(500).json({ error: error.message });
    notifyResident();
    return res.json(data[0]);
  }

  const { data, error } = await supabase
    .from('Session_Note')
    .insert([{ booking_id: req.params.id, psychologist_id: psychologist.psychologist_id, body }])
    .select('body, created_at, updated_at');

  if (error) return res.status(500).json({ error: error.message });
  notifyResident();
  res.status(201).json(data[0]);
});

// POST /bookings/:id/escalate — see db/emergency_escalation.sql: this app has no
// real integration with police/EMS/a crisis hotline, so this raises the session
// urgently for every admin to see and act on, and never claims emergency
// services were actually contacted.
// Emergency numbers shown in the escalation pop-up (override with the
// EMERGENCY_CONTACTS env var: JSON [{ "label": "...", "number": "..." }]).
const EMERGENCY_CONTACTS = (() => {
  try { const v = JSON.parse(process.env.EMERGENCY_CONTACTS || 'null'); if (Array.isArray(v) && v.length) return v; } catch { /* default below */ }
  return [
    { label: 'National Emergency Hotline (police, fire, ambulance)', number: '911' },
    { label: 'NCMH Crisis Hotline (24/7, free)', number: '1553' },
    { label: 'NCMH Crisis Hotline (mobile)', number: '0917-899-8727 / 0966-351-4518' },
  ];
})();
const ESCALATION_REASONS = {
  self_harm: 'Risk of suicide or self-harm',
  harm_to_others: 'Risk of harming others',
  medical: 'Medical emergency',
  abuse: 'Abuse or violence happening now',
  other: 'Other immediate danger',
};
app.get('/emergency/contacts', requireAuth, (req, res) => res.json({ contacts: EMERGENCY_CONTACTS, reasons: ESCALATION_REASONS }));

app.post('/bookings/:id/escalate', requireAuth, requireRole('psychologist'), async (req, res) => {
  // From the call panel: a reason (required), details, location and whether the
  // danger is immediate. Older clients send only { note }.
  const reasonKey = req.body?.reason;
  if (reasonKey !== undefined && !ESCALATION_REASONS[reasonKey]) return res.status(400).json({ error: 'Choose the reason for the escalation.' });
  const details = String(req.body?.note || '').trim().slice(0, 2000);
  const location = String(req.body?.location || '').trim().slice(0, 300) || null;
  const immediate = req.body?.immediate_danger === true;
  if (reasonKey && details.length < 10) return res.status(400).json({ error: 'Describe what is happening (at least 10 characters).' });
  const note = reasonKey
    ? `[${ESCALATION_REASONS[reasonKey]}]${immediate ? ' [IMMEDIATE DANGER]' : ''}${location ? ` [Location: ${location}]` : ''} ${details}`
    : (details || null);

  const { data: psychologist, error: psychError } = await supabase
    .from('Psychologist')
    .select('psychologist_id')
    .eq('user_id', req.user.user_id)
    .single();

  if (psychError || !psychologist) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data: booking, error: findError } = await supabase
    .from('Booking')
    .select('psychologist_id, resident_id')
    .eq('booking_id', req.params.id)
    .single();

  if (findError || !booking) return res.status(404).json({ error: 'Booking not found' });
  if (booking.psychologist_id !== psychologist.psychologist_id) return res.status(403).json({ error: 'This is not your booking' });

  const base = { booking_id: req.params.id, psychologist_id: psychologist.psychologist_id, note: note || null };
  const extra = reasonKey ? { reason: reasonKey, immediate_danger: immediate, location, source: req.body?.source === 'call' ? 'call' : 'session' } : {};
  let { data: escalation, error } = await supabase.from('Emergency_Escalation').insert([{ ...base, ...extra }]).select();
  // db/live_calls.sql not run yet: the details are still kept inside the note.
  if (error && /reason|immediate_danger|location|source/.test(error.message)) {
    ({ data: escalation, error } = await supabase.from('Emergency_Escalation').insert([base]).select());
  }

  if (error) return res.status(500).json({ error: error.message });
  risk.raiseForResident(booking.resident_id); // critical alert for the resident's barangay
  writeAudit({ actor: req.user, action: 'Raised an emergency escalation', resourceType: 'booking', resourceId: Number(req.params.id) });

  const { data: admins } = await supabase.from('User').select('user_id').eq('role', 'admin');
  if (admins && admins.length > 0) {
    await sendNotifications(
      admins.map((a) => ({
        user_id: a.user_id,
        type: 'system',
        title: 'Emergency escalation raised',
        body: `A psychologist flagged booking #${req.params.id} as an emergency. Review it as soon as possible.`,
        link: '/admin/dashboard',
        read: false,
      }))
    );
  }

  res.status(201).json(escalation[0]);
});

// GET /bookings/:id — used by the Session page to render the right controls
// (reschedule/cancel/notes/escalate for the psychologist). Gated the same way
// as the chat: only the two participants on this specific booking.
app.get('/bookings/:id', requireAuth, async (req, res) => {
  const role = await getBookingParticipantRole(req.params.id, req.user);
  if (!role) return res.status(403).json({ error: 'You are not part of this session' });

  const { data, error } = await supabase
    .from('Booking')
    .select('*, User(name), Psychologist(psychologist_id, User(name))')
    .eq('booking_id', req.params.id)
    .single();

  if (error || !data) return res.status(404).json({ error: 'Booking not found' });
  res.json(data);
});

// Incoming-call ringing (Join / Decline, timeout, missed), the in-call room and
// chat, and group session audio calls -- see liveCalls.js. It also serves
// POST /bookings/:id/start-call (whoever joins first rings the other person).
const liveCallsApi = require('./liveCalls').createLiveCalls({
  supabase, app, io, jwt, requireAuth, requireRole,
  loadCallContext: (id, user) => loadCallContext(id, user), // defined further down
  getOwnPsychologistId,
  sendNotifications: (rows) => sendNotifications(rows),
  photoUrl: (p) => supabase.storage.from('psychologist-photos').getPublicUrl(p).data.publicUrl,
});

// ---- Resident Inquiries -------------------------------------------------------
// One identified conversation per (resident, psychologist) pair, stored in
// Inquiry_Message (see db/inquiry_messages.sql + db/resident_inquiries.sql).
// This replaced the old booking-scoped, identity-masked "Anonymous Chat": the
// legacy Message rows were copied into Inquiry_Message by the migration, and
// /bookings/:id/messages below now reads/writes the same pair thread, so there
// is exactly one messaging system.
//
// Two statuses are attached to every conversation, and they are deliberately
// independent of each other:
//   * booking_status -- derived on every read from the real Booking + Payment
//     rows (never stored, never manually settable), so it can't drift from the
//     actual appointment state.
//   * inquiry_status -- derived from the messages' read receipts plus the
//     psychologist's one manual action, "Resolved" (Inquiry_Thread.resolved_at).

const INQUIRY_MESSAGE_FIELDS = 'message_id, resident_id, psychologist_id, sender_role, body, created_at, read_at';
// Encryption at rest, anonymous-by-default and delete-for-you -- see inquiryPrivacy.js.
const { createInquiryPrivacy, encryptBody, decryptBody, decryptMessage, anonLabel, encryptionEnabled } = require('./inquiryPrivacy');
const inqPrivacy = createInquiryPrivacy({ supabase });
const SESSION_LENGTH_MS = 60 * 60 * 1000; // every slot is one hour (see appointmentStatus.js)

// Per-booking status from the real records. 'expired' is not a stored state:
// a request still pending approval, or an approved booking still unpaid, once
// its session time has fully passed can no longer happen -- so it has expired.
function deriveBookingAppointmentStatus(booking, now = new Date()) {
  const ended = new Date(booking.schedule).getTime() + SESSION_LENGTH_MS < now.getTime();
  const payments = Array.isArray(booking.Payment) ? booking.Payment : (booking.Payment ? [booking.Payment] : []);

  if (booking.status === 'cancelled' || booking.status === 'declined') return booking.status;
  // Explicitly marked completed (db/booking_completed_at.sql) always wins.
  if (booking.completed_at && booking.status === 'confirmed') return 'completed';
  if (booking.status === 'pending') return ended ? 'expired' : 'pending_approval';

  if (payments.some((p) => p.status === 'paid')) return ended ? 'completed' : 'booked';
  if (payments.some((p) => p.status === 'refunded' || p.status === 'cancelled')) return 'cancelled';
  return ended ? 'expired' : 'awaiting_payment';
}

// The single badge shown beside a resident's name: their most actionable
// CURRENT appointment state with this psychologist.
function summarizeBookingStatus(bookings, now = new Date()) {
  const derived = bookings.map((b) => ({ ...b, appointment_status: deriveBookingAppointmentStatus(b, now) }));
  const soonest = (key) => derived
    .filter((b) => b.appointment_status === key)
    .sort((a, b) => new Date(a.schedule) - new Date(b.schedule))[0] || null;

  const booked = soonest('booked');
  if (booked) return { booking_status: 'booked', primary: booked, derived };
  const awaiting = soonest('awaiting_payment');
  if (awaiting) return { booking_status: 'awaiting_payment', primary: awaiting, derived };
  const pending = soonest('pending_approval');
  if (pending) return { booking_status: 'pending_approval', primary: pending, derived };

  // Nothing live. If their most recent booking fell through, say so; a past
  // completed session (or no booking at all) means not currently booked.
  const latest = [...derived].sort((a, b) => new Date(b.schedule) - new Date(a.schedule))[0];
  if (latest && ['cancelled', 'declined', 'expired'].includes(latest.appointment_status)) {
    return { booking_status: 'cancelled_expired', primary: null, derived };
  }
  return { booking_status: 'not_booked', primary: null, derived };
}

function serializeAppointment(b) {
  const payments = Array.isArray(b.Payment) ? b.Payment : (b.Payment ? [b.Payment] : []);
  const payment = payments.find((p) => p.status === 'paid') || payments[0] || null;
  return {
    booking_id: b.booking_id,
    schedule: b.schedule,
    session_type: b.session_type || null,
    booking_record_status: b.status,
    appointment_status: b.appointment_status,
    rescheduled: Boolean(b.rescheduled_at),
    payment_status: payment?.status || null,
    payment_amount: payment?.amount ?? null,
  };
}

// messagesNewestFirst: every message in ONE thread, newest first.
function deriveInquiryStatus(messagesNewestFirst, thread) {
  const last = messagesNewestFirst[0];
  const lastResident = messagesNewestFirst.find((m) => m.sender_role === 'resident');
  const lastPsych = messagesNewestFirst.find((m) => m.sender_role === 'psychologist');
  const unread = messagesNewestFirst.filter((m) => m.sender_role === 'resident' && !m.read_at).length;
  const resolvedAt = thread?.resolved_at ? new Date(thread.resolved_at) : null;

  // A resident writing again after resolution re-opens it automatically.
  if (resolvedAt && (!lastResident || resolvedAt >= new Date(lastResident.created_at))) {
    return { inquiry_status: 'resolved', unread_count: unread };
  }
  if (unread > 0) {
    const neverAnswered = !lastPsych || (resolvedAt && resolvedAt >= new Date(lastPsych.created_at));
    return { inquiry_status: neverAnswered ? 'new' : 'unread', unread_count: unread };
  }
  if (last?.sender_role === 'psychologist') return { inquiry_status: 'responded', unread_count: 0 };
  return { inquiry_status: 'in_progress', unread_count: 0 };
}

// Privacy gate: a psychologist may only see/act on a resident who has actually
// messaged them or has a real booking with them -- never an arbitrary user id.
async function psychologistCanAccessResident(psychologistId, residentId) {
  const [{ count: msgCount }, { count: bookingCount }] = await Promise.all([
    supabase.from('Inquiry_Message').select('message_id', { count: 'exact', head: true })
      .eq('psychologist_id', psychologistId).eq('resident_id', residentId),
    supabase.from('Booking').select('booking_id', { count: 'exact', head: true })
      .eq('psychologist_id', psychologistId).eq('resident_id', residentId),
  ]);
  return (msgCount || 0) > 0 || (bookingCount || 0) > 0;
}

async function getPsychologistUserId(psychologistId) {
  const { data } = await supabase.from('Psychologist').select('user_id').eq('psychologist_id', psychologistId).single();
  return data?.user_id || null;
}

// Marks the OTHER side's messages in a thread as read by `readerRole`, and tells
// the thread room so the sender's view can update its read receipts live.
async function markInquiryRead(residentId, psychologistId, readerRole) {
  const otherRole = readerRole === 'psychologist' ? 'resident' : 'psychologist';
  const readAt = new Date().toISOString();
  const { data } = await supabase
    .from('Inquiry_Message')
    .update({ read_at: readAt })
    .eq('resident_id', residentId)
    .eq('psychologist_id', psychologistId)
    .eq('sender_role', otherRole)
    .is('read_at', null)
    .select('message_id');
  if (data && data.length > 0) {
    io.to(`inquiry-${residentId}-${psychologistId}`).emit('inquiry-read', {
      resident_id: Number(residentId),
      psychologist_id: Number(psychologistId),
      reader_role: readerRole,
      read_at: readAt,
    });
    // The reader's own badges (on every device they're signed in on) drop at once.
    if (readerRole === 'psychologist') {
      const psychUserId = await getPsychologistUserId(psychologistId);
      if (psychUserId) io.to(`user-${psychUserId}`).emit('inquiry-updated', { resident_id: Number(residentId) });
    } else {
      io.to(`user-${residentId}`).emit('inquiry-updated', { psychologist_id: Number(psychologistId) });
    }
  }
}

// Single write path for every message, from either side and from either entry
// point (the inquiry thread itself, or a booking's Session page chat).
async function postInquiryMessage({ residentId, psychologistId, senderRole, body, senderName }) {
  // Looked up BEFORE inserting so we can tell whether this opens a new
  // inquiry and avoid stacking one notification per consecutive message.
  const { data: previous } = await supabase
    .from('Inquiry_Message')
    .select('sender_role, read_at')
    .eq('resident_id', residentId)
    .eq('psychologist_id', psychologistId)
    .order('created_at', { ascending: false })
    .limit(1);
  const prev = previous?.[0];

  const { data, error } = await supabase
    .from('Inquiry_Message')
    .insert([{ resident_id: residentId, psychologist_id: psychologistId, sender_role: senderRole, body: encryptBody(body) }])
    .select(INQUIRY_MESSAGE_FIELDS);
  if (error) return { error };

  const message = decryptMessage(data[0]);
  const psychUserId = await getPsychologistUserId(psychologistId);

  io.to(`inquiry-${residentId}-${psychologistId}`).emit('new-inquiry-message', {
    ...message,
    resident_id: Number(residentId),
    psychologist_id: Number(psychologistId),
  });
  if (psychUserId) io.to(`user-${psychUserId}`).emit('inquiry-updated', { resident_id: Number(residentId) });
  io.to(`user-${residentId}`).emit('inquiry-updated', { psychologist_id: Number(psychologistId) });

  // Notify only when the recipient doesn't already have an unread message
  // waiting from this same sender in this thread.
  const recipientAlreadyPinged = prev && prev.sender_role === senderRole && !prev.read_at;
  if (!recipientAlreadyPinged) {
    try {
      if (senderRole === 'resident' && psychUserId) {
        const { data: thread } = await supabase
          .from('Inquiry_Thread').select('resolved_at')
          .eq('resident_id', residentId).eq('psychologist_id', psychologistId).maybeSingle();
        const isNewInquiry = !prev || Boolean(thread?.resolved_at);
        // Anonymous residents stay anonymous in the psychologist's notifications too.
        const shownName = await inqPrivacy.residentNameFor(psychologistId, residentId, senderName);
        await sendNotifications([{
          user_id: psychUserId,
          type: 'message',
          title: isNewInquiry ? `New inquiry from ${shownName}` : `New message from ${shownName}`,
          body: 'Open Resident Inquiries to read and reply.',
          link: `/psychologist/inquiries?resident=${residentId}`,
          read: false,
        }]);
      } else if (senderRole === 'psychologist') {
        await sendNotifications([{
          user_id: residentId,
          type: 'message',
          title: `${senderName || 'Your psychologist'} replied to your inquiry`,
          body: 'Open Messages to read the reply.',
          link: `/messages?psychologist=${psychologistId}`,
          read: false,
        }]);
      }
    } catch {
      // best-effort: the message itself was already saved and delivered
    }
  }

  return { message };
}

// GET /bookings/:id/messages, POST /bookings/:id/messages -- the chat embedded
// on the Session page. Now just a window onto the same (resident, psychologist)
// thread the booking belongs to; only that booking's two participants pass.
async function getBookingPair(bookingId) {
  const { data } = await supabase
    .from('Booking').select('resident_id, psychologist_id').eq('booking_id', bookingId).single();
  return data || null;
}

app.get('/bookings/:id/messages', requireAuth, async (req, res) => {
  const role = await getBookingParticipantRole(req.params.id, req.user);
  if (!role) return res.status(403).json({ error: 'You are not part of this conversation' });
  const pair = await getBookingPair(req.params.id);
  if (!pair) return res.status(404).json({ error: 'Booking not found' });

  const { data, error } = await supabase
    .from('Inquiry_Message')
    .select(INQUIRY_MESSAGE_FIELDS)
    .eq('resident_id', pair.resident_id)
    .eq('psychologist_id', pair.psychologist_id)
    .order('created_at', { ascending: true });
  if (error) return res.status(500).json({ error: error.message });

  await markInquiryRead(pair.resident_id, pair.psychologist_id, role);
  res.json(data.map(decryptMessage));
});

app.post('/bookings/:id/messages', requireAuth, async (req, res) => {
  const body = (req.body?.body || '').trim();
  if (!body) return res.status(400).json({ error: 'body is required' });
  const role = await getBookingParticipantRole(req.params.id, req.user);
  if (!role) return res.status(403).json({ error: 'You are not part of this conversation' });
  const pair = await getBookingPair(req.params.id);
  if (!pair) return res.status(404).json({ error: 'Booking not found' });

  const { message, error } = await postInquiryMessage({
    residentId: pair.resident_id,
    psychologistId: pair.psychologist_id,
    senderRole: role,
    body,
    senderName: req.user.name,
  });
  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(message);
});

// ---- Resident side -------------------------------------------------------------
// resident_id is ALWAYS the caller's own verified id -- a resident can never read
// or write anyone else's thread.

// GET /residents/me/inquiries -- the resident's Messages inbox.
app.get('/residents/me/inquiries', requireAuth, requireRole('resident'), async (req, res) => {
  const { data: messages, error } = await supabase
    .from('Inquiry_Message')
    .select('psychologist_id, sender_role, body, created_at, read_at')
    .eq('resident_id', req.user.user_id)
    .order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  if (messages.length === 0) return res.json([]);

  // Conversations the resident deleted for themselves stay hidden until a new message arrives.
  const tpAll = await inqPrivacy.threadPrivacy({ residentId: req.user.user_id });
  const clearedAt = new Map(tpAll.rows.map((r) => [r.psychologist_id, r.resident_cleared_at]));
  const sharedMap = new Map(tpAll.rows.map((r) => [r.psychologist_id, Boolean(r.identity_shared)]));
  const visibleMsgs = messages.filter((m) => { const c = clearedAt.get(m.psychologist_id); return !c || new Date(m.created_at) > new Date(c); });
  if (visibleMsgs.length === 0) return res.json([]);

  const psychIds = [...new Set(visibleMsgs.map((m) => m.psychologist_id))];
  const [{ data: psychs }, { data: bookings }] = await Promise.all([
    supabase.from('Psychologist').select('psychologist_id, profile_photo_url, User(name)').in('psychologist_id', psychIds),
    supabase.from('Booking')
      .select('booking_id, psychologist_id, schedule, status, Payment(status)')
      .eq('resident_id', req.user.user_id)
      .in('psychologist_id', psychIds),
  ]);

  const now = new Date();
  const rows = psychIds.map((pid) => {
    const thread = visibleMsgs.filter((m) => m.psychologist_id === pid);
    const booked = (bookings || []).some((b) => b.psychologist_id === pid);
    const psych = (psychs || []).find((p) => p.psychologist_id === pid);
    // Audio calls stay tied to a real, confirmed + paid upcoming booking.
    const callable = (bookings || [])
      .filter((b) => b.psychologist_id === pid && deriveBookingAppointmentStatus(b, now) === 'booked')
      .sort((a, b) => new Date(a.schedule) - new Date(b.schedule))[0];
    return {
      psychologist_id: pid,
      psychologist_name: psych?.User?.name || 'Your psychologist',
      profile_photo_url: psych?.profile_photo_url
        ? supabase.storage.from('psychologist-photos').getPublicUrl(psych.profile_photo_url).data.publicUrl
        : null,
      last_message: decryptBody(thread[0].body),
      last_message_at: thread[0].created_at,
      last_sender_role: thread[0].sender_role,
      unread_count: thread.filter((m) => m.sender_role === 'psychologist' && !m.read_at).length,
      call_booking_id: callable?.booking_id || null,
      call_schedule: callable?.schedule || null,
      // What this psychologist can see: anonymous unless shared, or booked (a booking always identifies you).
      identity_shared: !tpAll.available || booked || Boolean(sharedMap.get(pid)),
      identity_locked: booked,
      privacy_available: tpAll.available,
    };
  });
  res.json(rows);
});

// GET/POST /inquiries/:psychologistId/messages -- resident side of one thread.
app.get('/inquiries/:psychologistId/messages', requireAuth, requireRole('resident'), async (req, res) => {
  const { data, error } = await supabase
    .from('Inquiry_Message')
    .select(INQUIRY_MESSAGE_FIELDS)
    .eq('resident_id', req.user.user_id)
    .eq('psychologist_id', req.params.psychologistId)
    .order('created_at', { ascending: true });
  if (error) return res.status(500).json({ error: error.message });

  await markInquiryRead(req.user.user_id, req.params.psychologistId, 'resident');
  const tp = await inqPrivacy.threadPrivacy({ residentId: req.user.user_id, psychologistId: Number(req.params.psychologistId) });
  const cleared = tp.rows[0]?.resident_cleared_at;
  res.json(data.filter((m) => !cleared || new Date(m.created_at) > new Date(cleared)).map(decryptMessage));
});

// Residents may message any verified psychologist -- no booking required.
app.post('/inquiries/:psychologistId/messages', requireAuth, requireRole('resident'), async (req, res) => {
  const body = (req.body?.body || '').trim();
  if (!body) return res.status(400).json({ error: 'body is required' });

  const { data: psychologist } = await supabase
    .from('Psychologist')
    .select('psychologist_id, is_verified')
    .eq('psychologist_id', req.params.psychologistId)
    .single();
  if (!psychologist || !psychologist.is_verified) return res.status(404).json({ error: 'Psychologist not found' });

  // The name attached to the inquiry comes from the account record, never the token
  // payload or request body, so it is always the real account owner's name.
  const { data: me } = await supabase.from('User').select('name, role').eq('user_id', req.user.user_id).single();
  if (!me || me.role !== 'resident') return res.status(403).json({ error: 'Only registered residents can send inquiries' });

  const { message, error } = await postInquiryMessage({
    residentId: req.user.user_id,
    psychologistId: psychologist.psychologist_id,
    senderRole: 'resident',
    body,
    senderName: me.name,
  });
  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(message);
});

// GET /residents/me/messages-privacy -- what the Messages page tells the resident about protection.
app.get('/residents/me/messages-privacy', requireAuth, requireRole('resident'), async (req, res) => {
  const tp = await inqPrivacy.threadPrivacy({ residentId: req.user.user_id });
  res.json({ available: tp.available, encrypted: encryptionEnabled(), anonymous_label: anonLabel(req.user.user_id) });
});

// GET /inquiries/:psychologistId/privacy -- this conversation's privacy state.
app.get('/inquiries/:psychologistId/privacy', requireAuth, requireRole('resident'), async (req, res) => {
  const pid = Number(req.params.psychologistId);
  if (!Number.isInteger(pid)) return res.status(400).json({ error: 'Invalid psychologist' });
  const [tp, booked] = await Promise.all([
    inqPrivacy.threadPrivacy({ residentId: req.user.user_id, psychologistId: pid }),
    inqPrivacy.bookedPsychologists(req.user.user_id, [pid]),
  ]);
  const row = tp.rows[0];
  res.json({
    available: tp.available,
    identity_shared: !tp.available || booked.has(pid) || Boolean(row?.identity_shared),
    identity_locked: booked.has(pid),
    identity_shared_at: row?.identity_shared_at || null,
    anonymous_label: anonLabel(req.user.user_id),
    encrypted: encryptionEnabled(),
  });
});

// PUT /inquiries/:psychologistId/identity  { share: boolean, accept_conditions: true when sharing }
// Sharing needs the conditions to have been reviewed and accepted. A booked
// resident is always identified to their psychologist, so it can't be hidden.
app.put('/inquiries/:psychologistId/identity', requireAuth, requireRole('resident'), async (req, res) => {
  const pid = Number(req.params.psychologistId);
  const share = req.body?.share === true;
  if (!Number.isInteger(pid)) return res.status(400).json({ error: 'Invalid psychologist' });
  if (typeof req.body?.share !== 'boolean') return res.status(400).json({ error: 'Choose whether to share your identity.' });
  if (share && req.body?.accept_conditions !== true) return res.status(400).json({ error: 'Please review and accept the conditions before sharing your identity.' });
  const { data: psych } = await supabase.from('Psychologist').select('psychologist_id, user_id, is_verified').eq('psychologist_id', pid).maybeSingle();
  if (!psych?.is_verified) return res.status(404).json({ error: 'Psychologist not found' });
  const booked = (await inqPrivacy.bookedPsychologists(req.user.user_id, [pid])).has(pid);
  if (!share && booked) return res.status(409).json({ error: 'You have a booked session with this psychologist, so they already know who you are.' });

  const now = new Date().toISOString();
  const row = { resident_id: req.user.user_id, psychologist_id: pid, identity_shared: share, updated_at: now, ...(share ? { identity_shared_at: now } : {}) };
  const { error } = await supabase.from('Inquiry_Thread').upsert([row], { onConflict: 'resident_id,psychologist_id' });
  if (error) {
    if (/identity_shared/.test(error.message)) return res.status(503).json({ error: 'This feature isn’t switched on yet. Ask the administrator to run db/inquiry_privacy.sql.' });
    return res.status(500).json({ error: error.message });
  }
  writeAudit({ actor: req.user, action: share ? 'Shared identity with a psychologist' : 'Went anonymous with a psychologist', resourceType: 'inquiry', resourceId: pid });
  if (psych.user_id) {
    io.to('user-' + psych.user_id).emit('inquiry-updated', { resident_id: Number(req.user.user_id) });
    if (share) {
      sendNotifications([{
        user_id: psych.user_id, type: 'message', read: false,
        title: anonLabel(req.user.user_id) + ' shared their identity with you',
        body: 'Their name is now shown in Resident Inquiries. Keep it confidential.',
        link: '/psychologist/inquiries?resident=' + req.user.user_id,
      }]).catch(() => {});
    }
  }
  res.json({ identity_shared: share || booked, identity_locked: booked });
});

// POST /inquiries/:psychologistId/clear  { confirm: true } -- "Delete chat for you".
// Hides the conversation from the resident only; the psychologist keeps their copy.
app.post('/inquiries/:psychologistId/clear', requireAuth, requireRole('resident'), async (req, res) => {
  const pid = Number(req.params.psychologistId);
  if (!Number.isInteger(pid)) return res.status(400).json({ error: 'Invalid psychologist' });
  if (req.body?.confirm !== true) return res.status(400).json({ error: 'Please confirm deleting this chat.' });
  const now = new Date().toISOString();
  const { error } = await supabase.from('Inquiry_Thread')
    .upsert([{ resident_id: req.user.user_id, psychologist_id: pid, resident_cleared_at: now, updated_at: now }], { onConflict: 'resident_id,psychologist_id' });
  if (error) {
    if (/resident_cleared_at/.test(error.message)) return res.status(503).json({ error: 'This feature isn’t switched on yet. Ask the administrator to run db/inquiry_privacy.sql.' });
    return res.status(500).json({ error: error.message });
  }
  await markInquiryRead(req.user.user_id, pid, 'resident');
  io.to('user-' + req.user.user_id).emit('inquiry-updated', { psychologist_id: pid });
  res.json({ cleared_at: now });
});

// ---- Psychologist side ---------------------------------------------------------
// psychologist_id is ALWAYS resolved from the caller's own JWT.

// GET /psychologists/me/inquiries -- Resident Inquiries list: one row per
// resident, with real name, last message, unread count, inquiry status and the
// live booking-status badge.
app.get('/psychologists/me/inquiries', requireAuth, requireRole('psychologist'), async (req, res) => {
  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data: messages, error } = await supabase
    .from('Inquiry_Message')
    .select('resident_id, sender_role, body, created_at, read_at')
    .eq('psychologist_id', psychologistId)
    .order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  if (messages.length === 0) return res.json([]);

  const residentIds = [...new Set(messages.map((m) => m.resident_id))];
  const [usersRes, bookingsRes, threadsRes] = await Promise.all([
    supabase.from('User').select('user_id, name, role').in('user_id', residentIds),
    supabase.from('Booking')
      .select('*, Payment(status, amount)')
      .eq('psychologist_id', psychologistId)
      .in('resident_id', residentIds),
    supabase.from('Inquiry_Thread').select('resident_id, resolved_at')
      .eq('psychologist_id', psychologistId).in('resident_id', residentIds),
  ]);
  if (usersRes.error) return res.status(500).json({ error: usersRes.error.message });
  if (bookingsRes.error) return res.status(500).json({ error: bookingsRes.error.message });
  // Inquiry_Thread may not exist yet if the migration hasn't been run -- degrade
  // to "never resolved" rather than failing the whole inbox.
  const threads = threadsRes.error ? [] : threadsRes.data;

  const identified = await inqPrivacy.identifiedResidents(psychologistId, residentIds);
  const now = new Date();
  const rows = [];
  for (const residentId of residentIds) {
    const user = usersRes.data.find((u) => u.user_id === residentId);
    // Only real resident accounts are listed; nothing is guessed or invented.
    if (!user || user.role !== 'resident') continue;
    const thread = messages.filter((m) => m.resident_id === residentId);
    const { booking_status, primary } = summarizeBookingStatus(
      bookingsRes.data.filter((b) => b.resident_id === residentId), now
    );
    const { inquiry_status, unread_count } = deriveInquiryStatus(
      thread, threads.find((t) => t.resident_id === residentId)
    );
    rows.push({
      resident_id: residentId,
      resident_name: identified.get(residentId) ? user.name : anonLabel(residentId),
      is_anonymous: !identified.get(residentId),
      last_message: decryptBody(thread[0].body),
      last_message_at: thread[0].created_at,
      last_sender_role: thread[0].sender_role,
      unread_count,
      inquiry_status,
      booking_status,
      next_appointment: primary ? serializeAppointment(primary) : null,
    });
  }
  rows.sort((a, b) => new Date(b.last_message_at) - new Date(a.last_message_at));
  res.json(rows);
});

// GET /residents/me/inquiries/unread-count -- the resident's Messages badge:
// unread psychologist messages, leaving out conversations they deleted for themselves.
app.get('/residents/me/inquiries/unread-count', requireAuth, requireRole('resident'), async (req, res) => {
  const { data, error } = await supabase
    .from('Inquiry_Message')
    .select('psychologist_id, created_at')
    .eq('resident_id', req.user.user_id)
    .eq('sender_role', 'psychologist')
    .is('read_at', null);
  if (error) return res.status(500).json({ error: error.message });
  const tp = await inqPrivacy.threadPrivacy({ residentId: req.user.user_id });
  const clearedAt = new Map(tp.rows.map((r) => [r.psychologist_id, r.resident_cleared_at]));
  const visible = data.filter((m) => { const c = clearedAt.get(m.psychologist_id); return !c || new Date(m.created_at) > new Date(c); });
  res.json({
    unread_messages: visible.length,
    unread_conversations: new Set(visible.map((m) => m.psychologist_id)).size,
  });
});

// GET /psychologists/me/inquiries/unread-count -- sidebar badge.
app.get('/psychologists/me/inquiries/unread-count', requireAuth, requireRole('psychologist'), async (req, res) => {
  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.json({ unread_messages: 0, unread_conversations: 0 });

  const { data, error } = await supabase
    .from('Inquiry_Message')
    .select('resident_id')
    .eq('psychologist_id', psychologistId)
    .eq('sender_role', 'resident')
    .is('read_at', null);
  if (error) return res.status(500).json({ error: error.message });
  res.json({
    unread_messages: data.length,
    unread_conversations: new Set(data.map((m) => m.resident_id)).size,
  });
});

// GET /psychologists/me/inquiries/:residentId -- conversation header: resident
// profile (non-sensitive fields only), inquiry status, booking status, and every
// appointment this resident has with THIS psychologist.
app.get('/psychologists/me/inquiries/:residentId', requireAuth, requireRole('psychologist'), async (req, res) => {
  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });
  const residentId = Number(req.params.residentId);
  if (!Number.isInteger(residentId)) return res.status(400).json({ error: 'Invalid resident' });

  if (!(await psychologistCanAccessResident(psychologistId, residentId))) {
    return res.status(403).json({ error: 'This resident has not contacted you' });
  }

  const [userRes, bookingsRes, messagesRes, threadRes] = await Promise.all([
    // Deliberately no email/phone/address/assessment data: name, barangay and
    // join date are enough to know who you're talking to.
    supabase.from('User').select('user_id, name, role, created_at, Barangay(name, city)').eq('user_id', residentId).single(),
    supabase.from('Booking')
      .select('*, Payment(status, amount)')
      .eq('psychologist_id', psychologistId).eq('resident_id', residentId),
    supabase.from('Inquiry_Message').select('sender_role, created_at, read_at')
      .eq('psychologist_id', psychologistId).eq('resident_id', residentId)
      .order('created_at', { ascending: false }),
    supabase.from('Inquiry_Thread').select('resolved_at')
      .eq('psychologist_id', psychologistId).eq('resident_id', residentId).maybeSingle(),
  ]);
  if (userRes.error || !userRes.data || userRes.data.role !== 'resident') {
    return res.status(404).json({ error: 'Resident not found' });
  }
  if (bookingsRes.error) return res.status(500).json({ error: bookingsRes.error.message });

  const now = new Date();
  const { booking_status, primary, derived } = summarizeBookingStatus(bookingsRes.data, now);
  const { inquiry_status, unread_count } = deriveInquiryStatus(messagesRes.data || [], threadRes.data);
  const appointments = derived
    .sort((a, b) => new Date(b.schedule) - new Date(a.schedule))
    .map(serializeAppointment);

  // An anonymous resident shows only their code: no name, barangay or join date.
  const known = (await inqPrivacy.identifiedResidents(psychologistId, [residentId])).get(residentId);
  res.json({
    resident: {
      resident_id: residentId,
      name: known ? userRes.data.name : anonLabel(residentId),
      is_anonymous: !known,
      barangay: known && userRes.data.Barangay ? [userRes.data.Barangay.name, userRes.data.Barangay.city].filter(Boolean).join(', ') : null,
      member_since: known ? (userRes.data.created_at || null) : null,
      // My Clients only lists residents with a real booking -- link there
      // only when that page will actually show them.
      is_client: bookingsRes.data.length > 0,
    },
    inquiry_status,
    unread_count,
    resolved_at: threadRes.data?.resolved_at || null,
    booking_status,
    primary_appointment: primary ? serializeAppointment(primary) : null,
    appointments,
  });
});

// GET/POST /psychologists/me/inquiries/:residentId/messages -- psychologist side
// of one thread. Opening it marks the resident's messages read.
app.get('/psychologists/me/inquiries/:residentId/messages', requireAuth, requireRole('psychologist'), async (req, res) => {
  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });

  const { data, error } = await supabase
    .from('Inquiry_Message')
    .select(INQUIRY_MESSAGE_FIELDS)
    .eq('resident_id', req.params.residentId)
    .eq('psychologist_id', psychologistId)
    .order('created_at', { ascending: true });
  if (error) return res.status(500).json({ error: error.message });

  await markInquiryRead(req.params.residentId, psychologistId, 'psychologist');
  res.json(data.map(decryptMessage));
});

app.post('/psychologists/me/inquiries/:residentId/messages', requireAuth, requireRole('psychologist'), async (req, res) => {
  const body = (req.body?.body || '').trim();
  if (!body) return res.status(400).json({ error: 'body is required' });

  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });
  const residentId = Number(req.params.residentId);

  // A psychologist can only reply to someone who contacted or booked them --
  // they can't cold-message arbitrary user ids.
  if (!(await psychologistCanAccessResident(psychologistId, residentId))) {
    return res.status(403).json({ error: 'This resident has not contacted you' });
  }

  const { message, error } = await postInquiryMessage({
    residentId,
    psychologistId,
    senderRole: 'psychologist',
    body,
    senderName: req.user.name,
  });
  if (error) return res.status(500).json({ error: error.message });

  // Replying means the resident's messages have been seen.
  await markInquiryRead(residentId, psychologistId, 'psychologist');
  res.status(201).json(message);
});

// POST /psychologists/me/inquiries/:residentId/resolve and /reopen -- the only
// manual inquiry-status action. Has no effect on any booking.
async function setInquiryResolved(req, res, resolved) {
  const psychologistId = await getOwnPsychologistId(req.user.user_id);
  if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });
  const residentId = Number(req.params.residentId);
  if (!(await psychologistCanAccessResident(psychologistId, residentId))) {
    return res.status(403).json({ error: 'This resident has not contacted you' });
  }

  const now = new Date().toISOString();
  const { error } = await supabase
    .from('Inquiry_Thread')
    .upsert([{ resident_id: residentId, psychologist_id: psychologistId, resolved_at: resolved ? now : null, updated_at: now }],
      { onConflict: 'resident_id,psychologist_id' });
  if (error) return res.status(500).json({ error: error.message });

  if (resolved) await markInquiryRead(residentId, psychologistId, 'psychologist');
  io.to(`user-${req.user.user_id}`).emit('inquiry-updated', { resident_id: residentId });
  res.json({ resolved, resolved_at: resolved ? now : null });
}

app.post('/psychologists/me/inquiries/:residentId/resolve', requireAuth, requireRole('psychologist'), (req, res) => setInquiryResolved(req, res, true));
app.post('/psychologists/me/inquiries/:residentId/reopen', requireAuth, requireRole('psychologist'), (req, res) => setInquiryResolved(req, res, false));

// GET /care-credits/reconciliation?barangay_id=3 (barangay_id optional — omit for every barangay)
//
// Verifies the Care_Credit ledger actually adds up per barangay: total issued must equal
// available + used, and every credit marked 'used' must be linked to exactly one Booking.
// An "orphaned" used credit (used but no booking references it) means the ledger and the
// bookings table drifted apart — the exact failure mode a racy or non-atomic claim
// could cause; see db/create_booking_transaction.sql for how claiming is made atomic.
app.get('/care-credits/reconciliation', requireAuth, requireRole('admin'), async (req, res) => {
  const { barangay_id } = req.query;

  let query = supabase.from('Care_Credit').select('credit_id, barangay_id, amount, status');
  if (barangay_id) query = query.eq('barangay_id', barangay_id);

  const { data: credits, error: creditsError } = await query;
  if (creditsError) return res.status(500).json({ error: creditsError.message });

  const usedCreditIds = credits.filter((c) => c.status === 'used').map((c) => c.credit_id);

  let linkedIds = new Set();
  if (usedCreditIds.length > 0) {
    const { data: linkedBookings, error: bookingsError } = await supabase
      .from('Booking')
      .select('care_credit_id')
      .in('care_credit_id', usedCreditIds);

    if (bookingsError) return res.status(500).json({ error: bookingsError.message });
    linkedIds = new Set(linkedBookings.map((b) => b.care_credit_id));
  }

  const byBarangay = {};
  for (const c of credits) {
    if (!byBarangay[c.barangay_id]) {
      byBarangay[c.barangay_id] = {
        barangay_id: c.barangay_id,
        total_issued: 0,
        total_amount_issued: 0,
        available: 0,
        amount_available: 0,
        reserved: 0,
        amount_reserved: 0,
        used: 0,
        amount_used: 0,
        other_status: 0,
        orphaned_used_credits: 0,
      };
    }
    const b = byBarangay[c.barangay_id];
    b.total_issued += 1;
    b.total_amount_issued += Number(c.amount);
    if (c.status === 'available') {
      b.available += 1;
      b.amount_available += Number(c.amount);
    } else if (c.status === 'reserved') {
      // Held against a pending Appointment Request — not yet spent, not free to reuse.
      // See db/booking_accept_decline.sql: accept turns this into 'used', decline
      // releases it back to 'available'.
      b.reserved += 1;
      b.amount_reserved += Number(c.amount);
    } else if (c.status === 'used') {
      b.used += 1;
      b.amount_used += Number(c.amount);
      if (!linkedIds.has(c.credit_id)) b.orphaned_used_credits += 1;
    } else {
      b.other_status += 1;
    }
  }

  const results = Object.values(byBarangay).map((b) => ({
    ...b,
    reconciled:
      b.other_status === 0 &&
      b.orphaned_used_credits === 0 &&
      b.available + b.reserved + b.used === b.total_issued,
  }));

  if (barangay_id) {
    return res.json(
      results[0] || {
        barangay_id: Number(barangay_id),
        total_issued: 0,
        total_amount_issued: 0,
        available: 0,
        amount_available: 0,
        reserved: 0,
        amount_reserved: 0,
        used: 0,
        amount_used: 0,
        other_status: 0,
        orphaned_used_credits: 0,
        reconciled: true,
      }
    );
  }
  res.json(results);
});

// POST /care-credits/allocate — issues new Care Credits against the barangay's Budget.
// Two modes, mutually exclusive:
//   { resident_id, amount } — issue one credit to a single resident. barangay_id is
//     always derived from that resident's own User.barangay_id, never taken from the
//     request body, so a credit can never be issued under a barangay the recipient
//     doesn't actually belong to (the segregation guarantee this module is named for).
//   { barangay_id, amount } — issue one credit of `amount` to every resident currently
//     registered under that barangay (an LGU funding a round of credits for its own residents).
// Both modes run through allocate_care_credit_single/allocate_care_credits_bulk (see
// db/budget_and_subscription.sql), which reject the request if the barangay's
// subscription isn't active or its budget can't cover the amount -- see Resource &
// Budget Management / Subscription Monitoring.
app.post('/care-credits/allocate', requireAuth, requireRole('admin'), async (req, res) => {
  const { barangay_id, resident_id, amount } = req.body;

  const numericAmount = Number(amount);
  if (!amount || Number.isNaN(numericAmount) || numericAmount <= 0) {
    return res.status(400).json({ error: 'amount must be a positive number' });
  }

  if (!barangay_id && !resident_id) {
    return res.status(400).json({
      error: 'either barangay_id (fund every resident there) or resident_id (fund just one) is required',
    });
  }

  const handleAllocationError = (error, res) => {
    if (error.message === 'RESIDENT_NOT_FOUND') return res.status(404).json({ error: 'Resident not found' });
    if (error.message === 'SUBSCRIPTION_INACTIVE') return res.status(400).json({ error: "This barangay's subscription is not active" });
    if (error.message === 'NO_BUDGET_FOR_BARANGAY') return res.status(400).json({ error: 'This barangay has no funded budget yet' });
    if (error.message === 'INSUFFICIENT_BUDGET') return res.status(400).json({ error: 'Insufficient remaining budget for this barangay' });
    return res.status(500).json({ error: error.message });
  };

  if (resident_id) {
    const { data, error } = await supabase.rpc('allocate_care_credit_single', {
      p_resident_id: resident_id,
      p_amount: numericAmount,
    });

    if (error) return handleAllocationError(error, res);
    return res.status(201).json({ credits_issued: 1, total_amount: numericAmount, credits: [data] });
  }

  const { data: barangay, error: barangayError } = await supabase
    .from('Barangay')
    .select('barangay_id')
    .eq('barangay_id', barangay_id)
    .single();

  if (barangayError || !barangay) return res.status(404).json({ error: 'Barangay not found' });

  const { data, error } = await supabase.rpc('allocate_care_credits_bulk', {
    p_barangay_id: barangay_id,
    p_amount: numericAmount,
  });

  if (error) return handleAllocationError(error, res);
  res.status(201).json(data);
});

// GET /admin/subscription-plans — the full catalog, including retired plans, so
// the admin can still see and reactivate something they'd turned off.
app.get('/admin/subscription-plans', requireAuth, requireRole('admin'), async (req, res) => {
  const [{ data, error }, rate] = await Promise.all([
    supabase.from('Subscription_Plan').select('*').order('price', { ascending: true }),
    sessionRate(),
  ]);
  if (error) return res.status(500).json({ error: error.message });
  res.json(withSessionRate(data, rate));
});

// Validates every editable field of a barangay plan. `partial` = PATCH
// (only the fields sent); otherwise name, price and care_credits are required.
function lguPlanFields(b, partial) {
  const out = {};
  const has = (k) => b[k] !== undefined;
  const int = (v) => Number.isInteger(Number(v)) && String(v).trim() !== '';
  const list = (v, max, len) => [...new Set((Array.isArray(v) ? v : []).map((x) => String(x).trim()).filter(Boolean))].slice(0, max).map((x) => x.slice(0, len));
  if (!partial || has('name')) {
    const name = String(b.name || '').trim();
    if (name.length < 3 || name.length > 80) return { error: 'Plan name must be 3–80 characters.' };
    out.name = name;
  }
  if (has('description')) {
    const d = String(b.description || '').trim();
    if (d.length > 300) return { error: 'Description must be 300 characters or fewer.' };
    out.description = d || null;
  }
  if (!partial || has('price')) {
    const price = Number(b.price);
    if (!(price >= 1 && price <= 100000000)) return { error: 'Price must be at least ₱1.' };
    out.price = Math.round(price * 100) / 100;
  }
  if (!partial || has('care_credits')) {
    if (!int(b.care_credits) || Number(b.care_credits) < 1) return { error: 'Care Credits must be a whole number of at least 1.' };
    out.care_credits = Number(b.care_credits);
  }
  if (!partial || has('validity_months')) {
    const m = has('validity_months') ? b.validity_months : 12;
    if (!int(m) || Number(m) < 1 || Number(m) > 60) return { error: 'Duration must be 1–60 months.' };
    out.validity_months = Number(m);
  }
  if (has('sessions_included')) {
    if (b.sessions_included === null || b.sessions_included === '') out.sessions_included = null;
    else if (!int(b.sessions_included) || Number(b.sessions_included) < 0 || Number(b.sessions_included) > 1000000) return { error: 'Total counseling sessions must be a whole number (0 or more), or left blank for the automatic estimate.' };
    else out.sessions_included = Number(b.sessions_included);
  }
  if (has('features')) out.features = list(b.features, 12, 100);
  if (has('modules')) { const m = list(b.modules, 20, 80); out.modules = m.length ? m : null; }
  if (has('suggested_for')) out.suggested_for = String(b.suggested_for || '').trim().slice(0, 120) || null;
  if (has('badge_label')) out.badge_label = String(b.badge_label || '').trim().slice(0, 24) || null;
  if (has('is_featured')) out.is_featured = Boolean(b.is_featured);
  if (has('is_active')) out.is_active = Boolean(b.is_active);
  if (has('is_renewable')) out.is_renewable = Boolean(b.is_renewable);
  return { fields: out };
}
const planMgmtError = (error) => (PLAN_MGMT_COLUMNS.test(error.message) || /suggested_for/.test(error.message)
  ? 'Run db/subscription_plan_management.sql in Supabase to save these plan details.' : error.message);

// POST /admin/subscription-plans — add a new plan tier to the catalog.
app.post('/admin/subscription-plans', requireAuth, requireRole('admin'), async (req, res) => {
  const { fields, error: invalid } = lguPlanFields(req.body || {}, false);
  if (invalid) return res.status(400).json({ error: invalid });
  const { data, error } = await supabase.from('Subscription_Plan').insert([{ is_featured: false, ...fields }]).select().single();
  if (error) return res.status(500).json({ error: planMgmtError(error) });
  writeAudit({ actor: req.user, action: `Created barangay plan ${data.name}`, resourceType: 'subscription_plan', resourceId: data.plan_id });
  res.status(201).json(data);
});

// PATCH /admin/subscription-plans/:id — edit any field, including is_active. Turning
// a plan inactive just hides it from the barangay-facing catalog -- every barangay
// already on it keeps its own snapshot of the terms (Subscription.plan_name/price/
// care_credits/validity_months/sessions_included/plan_snapshot), and open requests
// keep theirs, so nobody currently subscribed or waiting is affected.
app.patch('/admin/subscription-plans/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const { fields, error: invalid } = lguPlanFields(req.body || {}, true);
  if (invalid) return res.status(400).json({ error: invalid });
  if (!Object.keys(fields).length) return res.status(400).json({ error: 'Nothing to update.' });
  const { data, error } = await withPlanColumns(
    (r) => supabase.from('Subscription_Plan').update(r).eq('plan_id', req.params.id).select(),
    { ...fields, updated_at: new Date().toISOString() }, ['updated_at'],
  );
  if (error) return res.status(500).json({ error: planMgmtError(error) });
  if (!data || data.length === 0) return res.status(404).json({ error: 'Plan not found' });
  writeAudit({ actor: req.user, action: `Edited barangay plan ${data[0].name}`, resourceType: 'subscription_plan', resourceId: data[0].plan_id, details: { fields: Object.keys(fields) } });
  res.json(data[0]);
});

// DELETE /admin/subscription-plans/:id — removes it from the catalog entirely,
// but only when no barangay is currently on it and no request is waiting for
// it (otherwise: deactivate instead). Past terms, requests, payments and
// issued Care Credits keep their own snapshots; only their plan_id link goes NULL.
app.delete('/admin/subscription-plans/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const id = Number(req.params.id);
  const [{ count: activeSubs }, { count: openReqs }] = await Promise.all([
    supabase.from('Subscription').select('subscription_id', { count: 'exact', head: true }).eq('plan_id', id).eq('status', 'active'),
    supabase.from('Subscription_Request').select('request_id', { count: 'exact', head: true }).eq('plan_id', id).in('status', OPEN_REQUEST_STATUSES),
  ]);
  if ((activeSubs || 0) + (openReqs || 0) > 0) {
    return res.status(409).json({
      error: `This plan can't be deleted: ${activeSubs || 0} barangay(s) are currently on it and ${openReqs || 0} request(s) are waiting for it. Deactivate it instead — it will be hidden from barangays and existing subscriptions stay unchanged.`,
      active_subscriptions: activeSubs || 0, open_requests: openReqs || 0,
    });
  }
  const { data, error } = await supabase.from('Subscription_Plan').delete().eq('plan_id', id).select('name');
  if (error) return res.status(500).json({ error: error.message });
  if (!data?.length) return res.status(404).json({ error: 'Plan not found' });
  writeAudit({ actor: req.user, action: `Deleted barangay plan ${data[0].name}`, resourceType: 'subscription_plan', resourceId: id });
  res.json({ deleted: true });
});

// GET /admin/subscriptions — every barangay's subscription, enriched with the plan
// it's on and its validity window. Barangays with no row yet default to 'inactive',
// which is also what blocks funding/allocation for them (see db/budget_and_subscription.sql).
app.get('/admin/subscriptions', requireAuth, requireRole('admin'), async (req, res) => {
  const { data: barangays, error: bError } = await supabase.from('Barangay').select('barangay_id, name, city');
  if (bError) return res.status(500).json({ error: bError.message });

  // Expire / activate from real server-side dates before reporting.
  await syncSubscriptions();
  const { data: subs, error: sError } = await supabase.from('Subscription').select('*');
  if (sError) return res.status(500).json({ error: sError.message });
  const { data: openReqs } = await supabase.from('Subscription_Request').select('request_id, barangay_id, status, plan_name').in('status', OPEN_REQUEST_STATUSES);
  const openByBarangay = new Map((openReqs || []).map((r) => [String(r.barangay_id), r]));
  const now = new Date();

  const subByBarangay = Object.fromEntries(subs.map((s) => [s.barangay_id, s]));

  res.json(
    barangays.map((barangay) => {
      const sub = subByBarangay[barangay.barangay_id];
      const open = openByBarangay.get(String(barangay.barangay_id)) || null;
      const display = subscriptionDisplayStatus(sub, open, now);
      const renewalDue = display === 'expiring_soon' || display === 'pending_renewal';
      return {
        display_status: display,
        days_remaining: sub?.status === 'active' && sub?.expires_at ? Math.max(0, daysUntil(sub.expires_at, now)) : null,
        upcoming_status: open?.status || null,
        upcoming_plan: open?.plan_name || null,
        barangay_id: barangay.barangay_id,
        name: barangay.name,
        city: barangay.city,
        subscription_id: sub?.subscription_id || null,
        plan_id: sub?.plan_id || null,
        plan_name: sub?.plan_name || sub?.plan || null,
        price: sub?.price ?? null,
        care_credits: sub?.care_credits ?? null,
        validity_months: sub?.validity_months ?? null,
        status: sub?.status === 'past_due' ? 'expired' : (sub?.status || 'inactive'),
        started_at: sub?.started_at || null,
        expires_at: sub?.expires_at || null,
        renewed_at: sub?.renewed_at || null,
        renewal_due: renewalDue,
      };
    })
  );
});

// POST /admin/subscriptions/:barangayId — body: { status }. A manual override for
// deactivating/cancelling a subscription outside the normal assign/renew flow.
app.post('/admin/subscriptions/:barangayId', requireAuth, requireRole('admin'), async (req, res) => {
  const { status } = req.body;
  const validStatuses = ['active', 'inactive', 'expired', 'cancelled'];

  if (!status || !validStatuses.includes(status)) {
    return res.status(400).json({ error: `status must be one of: ${validStatuses.join(', ')}` });
  }

  const { data: barangay, error: bError } = await supabase
    .from('Barangay')
    .select('barangay_id')
    .eq('barangay_id', req.params.barangayId)
    .single();

  if (bError || !barangay) return res.status(404).json({ error: 'Barangay not found' });

  const { data, error } = await supabase
    .from('Subscription')
    .upsert([{ barangay_id: req.params.barangayId, status }], { onConflict: 'barangay_id' })
    .select();

  if (error) return res.status(500).json({ error: error.message });

  await supabase.from('Subscription_History').insert([{
    barangay_id: req.params.barangayId,
    plan_id: data[0].plan_id,
    plan_name: data[0].plan_name,
    action: 'status_changed',
    status,
    actor_role: 'admin',
  }]);

  // Best-effort: the subscription change already succeeded either way.
  const lguUserId = await getLguUserIdForBarangay(req.params.barangayId);
  if (lguUserId) {
    await sendNotifications([{
      user_id: lguUserId,
      type: 'system',
      title: 'Subscription updated',
      body: `Your barangay's subscription is now ${status}.`,
      link: '/lgu/subscription',
      read: false,
    }]);
  }

  res.json(data[0]);
});


// Manual admin overrides (assign / renew) bypass the request workflow, so they
// are refused while an approved or scheduled renewal exists -- otherwise the
// two could produce overlapping terms. Neither issues plan Care Credits.
async function hasCommittedRenewal(barangayId) {
  const { data, error } = await supabase.from('Subscription_Request').select('request_id')
    .eq('barangay_id', barangayId).in('status', ['approved', 'scheduled']).limit(1);
  if (error) return false; // migration not run yet: nothing to conflict with
  return (data || []).length > 0;
}

// POST /admin/subscriptions/:barangayId/assign — body: { plan_id }. Admin directly
// puts a barangay on a plan and activates it immediately -- the LGU Admin is the
// authority here, same as a barangay self-subscribing from its own side.
app.post('/admin/subscriptions/:barangayId/assign', requireAuth, requireRole('admin'), async (req, res) => {
  const { plan_id } = req.body;
  if (!plan_id) return res.status(400).json({ error: 'plan_id is required' });

  const { data: barangay } = await supabase.from('Barangay').select('barangay_id').eq('barangay_id', req.params.barangayId).single();
  if (!barangay) return res.status(404).json({ error: 'Barangay not found' });
  if (await hasCommittedRenewal(req.params.barangayId)) {
    return res.status(409).json({ error: 'This barangay has an approved renewal request. Use Subscription Renewal Requests instead.' });
  }

  try {
    const sub = await applySubscriptionPlan(req.params.barangayId, plan_id, 'admin');
    const lguUserId = await getLguUserIdForBarangay(req.params.barangayId);
    if (lguUserId) {
      await sendNotifications([{
        user_id: lguUserId,
        type: 'system',
        title: 'Subscription plan assigned',
        body: `Your barangay has been placed on the ${sub.plan_name} plan.`,
        link: '/lgu/subscription',
        read: false,
      }]);
    }
    res.json(sub);
  } catch (err) {
    if (err.message === 'PLAN_NOT_FOUND') return res.status(404).json({ error: 'Plan not found or no longer active' });
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/subscriptions/:barangayId/renew — extends the barangay's current plan
// (or a newly chosen one, via plan_id) by another validity period.
app.post('/admin/subscriptions/:barangayId/renew', requireAuth, requireRole('admin'), async (req, res) => {
  if (await hasCommittedRenewal(req.params.barangayId)) {
    return res.status(409).json({ error: 'This barangay has an approved renewal request. Use Subscription Renewal Requests instead.' });
  }
  const { data: existing } = await supabase.from('Subscription').select('plan_id').eq('barangay_id', req.params.barangayId).maybeSingle();
  const planId = req.body.plan_id || existing?.plan_id;
  if (!planId) return res.status(400).json({ error: 'This barangay has no plan to renew -- assign one first' });

  try {
    const sub = await applySubscriptionPlan(req.params.barangayId, planId, 'admin', { isRenewal: true });
    res.json(sub);
  } catch (err) {
    if (err.message === 'PLAN_NOT_FOUND') return res.status(404).json({ error: 'Plan not found or no longer active' });
    res.status(500).json({ error: err.message });
  }
});

// GET /admin/subscriptions/:barangayId/history — this barangay's full subscribe/
// renew/status-change audit trail, most recent first.
app.get('/admin/subscriptions/:barangayId/history', requireAuth, requireRole('admin'), async (req, res) => {
  const { data, error } = await supabase
    .from('Subscription_History')
    .select('*')
    .eq('barangay_id', req.params.barangayId)
    .order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// GET /admin/budgets — every barangay's funded/spent/remaining totals.
app.get('/admin/budgets', requireAuth, requireRole('admin'), async (req, res) => {
  const { data: barangays, error: bError } = await supabase.from('Barangay').select('barangay_id, name, city');
  if (bError) return res.status(500).json({ error: bError.message });

  const { data: budgets, error: budError } = await supabase.from('Budget').select('*');
  if (budError) return res.status(500).json({ error: budError.message });

  const budgetByBarangay = Object.fromEntries(budgets.map((b) => [b.barangay_id, b]));

  res.json(
    barangays.map((barangay) => {
      const budget = budgetByBarangay[barangay.barangay_id];
      const totalFunded = budget ? Number(budget.total_funded) : 0;
      const totalSpent = budget ? Number(budget.total_spent) : 0;
      return {
        barangay_id: barangay.barangay_id,
        name: barangay.name,
        city: barangay.city,
        total_funded: totalFunded,
        total_spent: totalSpent,
        remaining: totalFunded - totalSpent,
      };
    })
  );
});

// POST /admin/budgets/:barangayId/fund — body: { amount }. Blocked unless the
// barangay's subscription is active — see db/budget_and_subscription.sql.
app.post('/admin/budgets/:barangayId/fund', requireAuth, requireRole('admin'), async (req, res) => {
  const { amount } = req.body;
  const numericAmount = Number(amount);
  if (!amount || Number.isNaN(numericAmount) || numericAmount <= 0) {
    return res.status(400).json({ error: 'amount must be a positive number' });
  }

  const { data, error } = await supabase.rpc('fund_barangay_budget', {
    p_barangay_id: req.params.barangayId,
    p_amount: numericAmount,
  });

  if (error) {
    if (error.message === 'SUBSCRIPTION_INACTIVE') {
      return res.status(400).json({ error: "This barangay's subscription is not active" });
    }
    return res.status(500).json({ error: error.message });
  }

  res.status(201).json(data);
});

// Admin Reports: both endpoints take an optional reporting period
// ?from=YYYY-MM-DD&to=YYYY-MM-DD (Philippine dates, inclusive); the default is
// the last 12 months (1st of the month 11 months ago -> today).
const { bucketsFor: reportBuckets } = require('./lguExports');
function adminReportRange(q) {
  const TZ = 'Asia/Manila';
  const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: TZ });
  const today = ymd(new Date());
  let { from, to } = q;
  if (!from && !to) {
    const [y, m] = today.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 12, 1));
    from = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
    to = today;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '')) return { error: 'Dates must look like YYYY-MM-DD.' };
  if (to < from) return { error: 'The end date cannot be earlier than the start date.' };
  const startIso = new Date(`${from}T00:00:00+08:00`).toISOString();
  const endIso = new Date(new Date(`${to}T00:00:00+08:00`).getTime() + 86400000).toISOString();
  const inRange = (t) => { if (!t) return false; const d = ymd(new Date(t)); return d >= from && d <= to; };
  return { from, to, startIso, endIso, inRange, dayOf: (t) => ymd(new Date(t)) };
}
// One bucket per session state: completed / confirmed (not yet completed) /
// pending (awaiting approval, payment or a reschedule reply) / cancelled.
function sessionState(b) {
  if (b.status === 'confirmed' && b.completed_at) return 'completed';
  if (b.status === 'confirmed' || b.status === 'reschedule_accepted') return 'confirmed';
  if (['pending', 'awaiting_payment', 'reschedule_proposed'].includes(b.status)) return 'pending';
  return 'cancelled';
}

// GET /admin/accomplishment-report — per-barangay totals for the period:
// sessions by session date, Care Credits by issue date, new residents by
// registration date. Residents (registered now) and budget are as of today.
app.get('/admin/accomplishment-report', requireAuth, requireRole('admin'), async (req, res) => {
  const R = adminReportRange(req.query);
  if (R.error) return res.status(400).json({ error: R.error });
  const [bRes, uRes, bkRes, cRes, budRes] = await Promise.all([
    supabase.from('Barangay').select('barangay_id, name, city').order('name'),
    fetchAllRows(() => supabase.from('User').select('user_id, barangay_id, created_at').eq('role', 'resident')).then((data) => ({ data })).catch((error) => ({ error })),
    fetchAllRows(() => supabase.from('Booking').select('status, completed_at, User(barangay_id)').gte('schedule', R.startIso).lt('schedule', R.endIso)).then((data) => ({ data })).catch((error) => ({ error })),
    fetchAllRows(() => supabase.from('Care_Credit').select('barangay_id, amount, status').gte('created_at', R.startIso).lt('created_at', R.endIso)).then((data) => ({ data })).catch((error) => ({ error })),
    supabase.from('Budget').select('*'),
  ]);
  for (const r of [bRes, uRes, bkRes, cRes, budRes]) if (r.error) return res.status(500).json({ error: r.error.message });
  const budgetByBarangay = Object.fromEntries(budRes.data.map((b) => [b.barangay_id, b]));

  res.json(bRes.data.map((barangay) => {
    const id = barangay.barangay_id;
    const residents = uRes.data.filter((u) => u.barangay_id === id);
    const bookings = bkRes.data.filter((b) => b.User?.barangay_id === id);
    const credits = cRes.data.filter((c) => c.barangay_id === id);
    const budget = budgetByBarangay[id];
    const funded = budget ? Number(budget.total_funded) : 0;
    const spent = budget ? Number(budget.total_spent) : 0;
    return {
      barangay_id: id, name: barangay.name, city: barangay.city,
      resident_count: residents.length,
      new_residents: residents.filter((u) => R.inRange(u.created_at)).length,
      session_count: bookings.length,
      confirmed_session_count: bookings.filter((b) => ['confirmed', 'completed'].includes(sessionState(b))).length,
      completed_session_count: bookings.filter((b) => sessionState(b) === 'completed').length,
      care_credits_issued: credits.reduce((sum, c) => sum + Number(c.amount), 0),
      care_credits_issued_count: credits.length,
      care_credits_used: credits.filter((c) => c.status === 'used').reduce((sum, c) => sum + Number(c.amount), 0),
      budget_funded: funded, budget_spent: spent, budget_remaining: funded - spent,
    };
  }));
});

// GET /admin/platform-report — platform-WIDE trends for the period, grouped by
// day / week / month automatically. Payments: money collected = paid payments
// by their paid date (one payment per booking is never counted twice).
app.get('/admin/platform-report', requireAuth, requireRole('admin'), async (req, res) => {
  const R = adminReportRange(req.query);
  if (R.error) return res.status(400).json({ error: R.error });
  let users; let bookings; let payments;
  try {
    [users, bookings, payments] = await Promise.all([
      fetchAllRows(() => supabase.from('User').select('role, created_at').gte('created_at', R.startIso).lt('created_at', R.endIso)),
      fetchAllRows(() => supabase.from('Booking').select('status, schedule, completed_at').gte('schedule', R.startIso).lt('schedule', R.endIso)),
      fetchAllRows(() => supabase.from('Payment').select('amount, platform_fee, psychologist_payout, status, created_at, paid_at')),
    ]);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
  const buckets = reportBuckets(R.from, R.to);
  const inB = (bk, t) => { if (!t) return false; const d = R.dayOf(t); return d >= bk.start && d <= bk.end; };

  const signups = buckets.map((bk) => {
    const inIt = users.filter((u) => inB(bk, u.created_at));
    return { label: bk.label, residents: inIt.filter((u) => u.role === 'resident').length, psychologists: inIt.filter((u) => u.role === 'psychologist').length };
  });
  const sessions = buckets.map((bk) => {
    const inIt = bookings.filter((b) => inB(bk, b.schedule));
    const count = (st) => inIt.filter((b) => sessionState(b) === st).length;
    return { label: bk.label, completed: count('completed'), confirmed: count('confirmed'), pending: count('pending'), cancelled: count('cancelled') };
  });
  // A paid payment counts in the period it was paid (fallback: created).
  const paid = payments.filter((p) => p.status === 'paid' && R.inRange(p.paid_at || p.created_at));
  const revenue = buckets.map((bk) => {
    const inIt = paid.filter((p) => inB(bk, p.paid_at || p.created_at));
    return { label: bk.label, collected: inIt.reduce((a, p) => a + Number(p.amount || 0), 0), fees: inIt.reduce((a, p) => a + Number(p.platform_fee || 0), 0) };
  });
  const sum = (k) => sessions.reduce((a, x) => a + x[k], 0);

  res.json({
    range: { from: R.from, to: R.to },
    // kept for compatibility with older clients
    signups_by_month: signups,
    sessions_by_month: sessions.map((x) => ({ ...x, confirmed: x.confirmed + x.completed })),
    signups, sessions, revenue,
    totals: {
      new_residents: users.filter((u) => u.role === 'resident').length,
      new_psychologists: users.filter((u) => u.role === 'psychologist').length,
      sessions: bookings.length,
      completed: sum('completed'), confirmed: sum('confirmed'), pending: sum('pending'), cancelled: sum('cancelled'),
    },
    payments: {
      total_collected: paid.reduce((a, p) => a + Number(p.amount || 0), 0),
      platform_fees: paid.reduce((a, p) => a + Number(p.platform_fee || 0), 0),
      psychologist_payouts: paid.reduce((a, p) => a + Number(p.psychologist_payout || 0), 0),
      paid_count: paid.length,
      pending_count: payments.filter((p) => p.status === 'pending').length, // waiting now
      refunded_count: payments.filter((p) => p.status === 'refunded' && R.inRange(p.created_at)).length,
    },
  });
});

// ---- 1:1 session audio call (8x8 JaaS) -------------------------------------
// Only the booking's resident and psychologist may join, only once it is
// confirmed and not yet completed, and only inside the call window: from
// CALL_EARLY_MIN before the start until CALL_LATE_MIN after it (same as group
// sessions). Names come from the accounts, never from the URL.
const CALL_EARLY_MIN = 15;
const CALL_LATE_MIN = 180;

async function loadCallContext(bookingId, user) {
  const { data: booking } = await supabase
    .from('Booking')
    .select('booking_id, resident_id, schedule, status, completed_at, User(name), Psychologist(user_id, User(name))')
    .eq('booking_id', bookingId).maybeSingle();
  if (!booking) return { status: 404, error: 'Session not found' };
  const isResident = booking.resident_id === user.user_id;
  const isPsychologist = booking.Psychologist?.user_id === user.user_id;
  if (!isResident && !isPsychologist) return { status: 403, error: 'You are not part of this session' };
  const start = new Date(booking.schedule).getTime();
  const opensAt = new Date(start - CALL_EARLY_MIN * 60000);
  const closesAt = new Date(start + CALL_LATE_MIN * 60000);
  const now = Date.now();
  let state = 'open';
  if (booking.completed_at) state = 'completed';
  else if (booking.status !== 'confirmed') state = 'unavailable';
  else if (now < opensAt.getTime()) state = 'upcoming';
  else if (now > closesAt.getTime()) state = 'ended';
  return {
    booking, isResident, isPsychologist, state,
    info: {
      booking_id: booking.booking_id,
      state,
      my_role: isPsychologist ? 'psychologist' : 'resident',
      schedule: booking.schedule,
      opens_at: opensAt.toISOString(),
      closes_at: closesAt.toISOString(),
      counterpart_name: isPsychologist ? (booking.User?.name || 'Your client') : (booking.Psychologist?.User?.name || 'Your psychologist'),
    },
  };
}

const CALL_STATE_ERRORS = {
  completed: 'This session has been completed, so the call is closed.',
  unavailable: 'This session is not confirmed yet.',
  upcoming: 'The call room is not open yet.',
  ended: 'The call window for this session has ended.',
};

// GET /bookings/:id/call -- call status for the session page (no token).
app.get('/bookings/:id/call', requireAuth, async (req, res) => {
  const ctx = await loadCallContext(req.params.id, req.user);
  if (ctx.error) return res.status(ctx.status).json({ error: ctx.error });
  res.json(ctx.info);
});

// GET /jitsi-token/:bookingId -- a 1-hour room token, only while the call is open.
app.get('/jitsi-token/:bookingId', requireAuth, async (req, res) => {
  const ctx = await loadCallContext(req.params.bookingId, req.user);
  if (ctx.error) return res.status(ctx.status).json({ error: ctx.error });
  if (ctx.state !== 'open') return res.status(409).json({ error: CALL_STATE_ERRORS[ctx.state], ...ctx.info });

  const roomName = 'openup-booking-' + ctx.booking.booking_id;
  const payload = {
    aud: 'jitsi',
    iss: 'chat',
    sub: process.env.JAAS_APP_ID,
    room: roomName,
    exp: Math.floor(Date.now() / 1000) + 60 * 60, // 1 hour expiry
    context: {
      user: {
        id: String(req.user.user_id),
        name: req.user.name || 'Guest',
        moderator: ctx.isPsychologist, // psychologist moderates the session
      },
      features: { livestreaming: false, recording: false, transcription: false },
    },
  };
  let token;
  try {
    token = jwt.sign(payload, privateKey, { algorithm: 'RS256', header: { kid: process.env.JAAS_KEY_ID } });
  } catch {
    return res.status(503).json({ error: 'Audio calls are not set up on the server yet.' });
  }
  res.json({ token, room: process.env.JAAS_APP_ID + '/' + roomName, ...ctx.info });
});

// Group Sessions (schedule / edit / cancel / complete / attendance, resident
// registration and the room token) live in groupSessions.js -- same paths.
require('./groupSessions').createGroupSessions({
  supabase, app, requireAuth, requireRole, requireVerifiedPsychologist, getOwnPsychologistId, jwt, privateKey,
  sendNotifications: (rows) => sendNotifications(rows),
  groupGate: (gid, uid) => liveCallsApi.groupGate(gid, uid),
});

// POST /auth/signup
// ---------------------------------------------------------------------------
// Registration: email + 6-digit code, or Google (Firebase)
// ---------------------------------------------------------------------------
// The account is created only after the email is verified (by the code) or
// proven by Google. Pending sign-ups live in "Registration_Verification" --
// see db/registration_verification.sql.
const crypto = require('crypto');
const SIGNUP_ROLES = ['resident', 'psychologist']; // LGU/admin accounts are created by an admin
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_RESEND_MS = 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;

const normalizeEmail = (e) => String(e || '').trim().toLowerCase();
const otpHash = (email, code) => crypto.createHash('sha256').update(`${email}:${code}:${process.env.JWT_SECRET}`).digest('hex');
const isProductionHost = () => Boolean(process.env.RENDER || process.env.NODE_ENV === 'production');

function passwordProblem(password) {
  const p = String(password || '');
  if (p.length < 8) return 'Password must be at least 8 characters.';
  if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) return 'Password must include both letters and numbers.';
  return null;
}

// Validates the "who are you" step shared by both sign-up paths.
// Sign-up age rules: residents 15+, psychologists 21+ (Philippine date).
const MIN_SIGNUP_AGE = { resident: 15, psychologist: 21 };
function birthdateProblem(birthdate, role) {
  const s = String(birthdate || '').trim();
  if (!s) return 'Please enter your birthdate.';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  const d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (!d || d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return 'Please enter a valid birthdate.';
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  if (s > today) return 'Your birthdate cannot be in the future.';
  const [ty, tm, td] = today.split('-').map(Number);
  const age = ty - +m[1] - ((tm < +m[2] || (tm === +m[2] && td < +m[3])) ? 1 : 0);
  if (age > 120) return 'Please enter a valid birthdate.';
  const min = MIN_SIGNUP_AGE[role];
  if (min && age < min) {
    return role === 'psychologist'
      ? `Psychologists must be at least ${min} years old to register.`
      : `You must be at least ${min} years old to use OpenUp.`;
  }
  return null;
}

async function profileProblem(p) {
  if (!String(p.name || '').trim()) return 'Please enter your full name.';
  if (!SIGNUP_ROLES.includes(p.role)) return 'Please choose whether you are a Resident or a Psychologist.';
  const bd = birthdateProblem(p.birthdate, p.role);
  if (bd) return bd;
  if (p.agree_terms !== true) return 'Please agree to the Terms and Conditions and Privacy Policy to sign up.';
  if (!p.barangay_id) return 'Please select your barangay.';
  const { data: b } = await supabase.from('Barangay').select('barangay_id').eq('barangay_id', p.barangay_id).maybeSingle();
  if (!b) return 'Please select a valid barangay.';
  if (p.role === 'psychologist' && (!String(p.license_no || '').trim() || !String(p.credentials || '').trim())) {
    return 'PRC license number and credentials are required for psychologists.';
  }
  return null;
}

async function emailTaken(email) {
  const { data } = await supabase.from('User').select('user_id').ilike('email', email).limit(1);
  return Boolean(data && data.length);
}

// The one place an account is created (email-verified or Google).
async function createAccount({ name, email, passwordHash, role, barangay_id, license_no, credentials, googleUid, birthdate, termsAcceptedAt }) {
  const row = {
    name: String(name).trim(), email, password: passwordHash, role, barangay_id, status: 'active',
    birthdate: birthdate || null, terms_accepted_at: termsAcceptedAt || null,
    ...(googleUid ? { google_uid: googleUid, auth_provider: 'google' } : { auth_provider: 'password' }),
  };
  const fields = 'user_id, name, email, role, barangay_id, status';
  let { data, error } = await supabase.from('User').insert([row]).select(fields).single();
  // Before db/user_birthdate_terms.sql is run the columns don't exist yet;
  // sign-up keeps working (validation still ran) instead of failing outright.
  if (error && /birthdate|terms_accepted_at/.test(error.message || '')) {
    console.warn('[signup] birthdate/terms columns missing -- run db/user_birthdate_terms.sql');
    const { birthdate: _b, terms_accepted_at: _t, ...rest } = row;
    ({ data, error } = await supabase.from('User').insert([rest]).select(fields).single());
  }
  if (error) return { error };
  if (role === 'psychologist') {
    // Unverified and unbookable until an admin approves it.
    const { error: psychError } = await supabase.from('Psychologist').insert([{
      user_id: data.user_id, license_no: String(license_no).trim(), credentials: String(credentials).trim(),
      session_price: null, specialties: [], is_verified: false, is_available: false,
    }]);
    if (psychError) {
      await supabase.from('User').delete().eq('user_id', data.user_id);
      return { error: psychError };
    }
  }
  // The sign-up form's required "I agree to the Terms and Conditions and
  // Privacy Policy" (read in full in the agreement pop-up) IS the privacy
  // consent, so it is recorded here and not asked again after the first login.
  if (termsAcceptedAt && CONSENT_ROLES.has(role)) {
    try {
      const state = await getPolicyState(audienceFor(role));
      await recordConsent({ user_id: data.user_id, role }, 'accepted', {
        version: state.current.version, optional: cleanOptionalConsents({}, {}), details: { source: 'sign-up agreement' },
      });
    } catch (err) {
      console.warn('[consent] could not record the sign-up agreement:', err.message);
    }
  }
  if (role === 'resident' && data.barangay_id) {
    getLguUserIdForBarangay(data.barangay_id).then((lguId) => lguId && sendNotifications({
      user_id: lguId, title: 'New resident registered', body: 'A new resident from your barangay joined OpenUp.',
      link: '/lgu/residents', topic: 'residents', category: 'update', dedupe_key: `new-resident:${data.user_id}`,
    })).catch(() => {});
  }
  return { user: data };
}

function issueLogin(user) {
  // lgu_role is for the client only; the server re-reads it from the database on every request.
  const lguRole = user.role === 'lgu' ? (user.lgu_role || 'admin') : undefined;
  const token = jwt.sign({ user_id: user.user_id, role: user.role, name: user.name, ...(lguRole ? { lgu_role: lguRole } : {}) }, process.env.JWT_SECRET, { expiresIn: '8h' });
  return { token, user: { user_id: user.user_id, name: user.name, email: user.email, role: user.role, barangay_id: user.barangay_id, ...(lguRole ? { lgu_role: lguRole } : {}) } };
}

// purpose: 'signup' (verify a new account) or 'password_reset'.
async function sendVerificationEmail(email, name, code, purpose = 'signup') {
  const reset = purpose === 'password_reset';
  const useMailjet = Boolean(process.env.MAILJET_API_KEY && process.env.MAILJET_SECRET_KEY);
  if ((!useMailjet && !process.env.BREVO_API_KEY) || !process.env.MAIL_FROM_EMAIL) {
    if (isProductionHost()) return { error: 'Email is not set up on the server yet. Please contact the administrator.' };
    // Local development without an email service: show the code in the server console.
    console.log(`[${reset ? 'password-reset' : 'signup'}] (no email service configured) verification code for ${email}: ${code}`);
    return { ok: true, dev: true };
  }
  const html = `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#1C2420">
    <h2 style="color:#2F5D50;margin-bottom:4px">OpenUp</h2>
    <p>Hi ${String(name || '').replace(/[<>&]/g, '')},</p>
    <p>${reset ? 'Use this code to reset your OpenUp password:' : 'Use this code to verify your email and finish creating your OpenUp account:'}</p>
    <p style="font-size:32px;font-weight:bold;letter-spacing:8px;color:#2F5D50;margin:16px 0">${code}</p>
    <p>This code expires in 5 minutes. ${reset ? "If you didn't ask to reset your password, you can ignore this email; your password stays the same." : "If you didn't try to sign up, you can ignore this email."}</p>
  </div>`;
  const subject = reset ? `${code} is your OpenUp password reset code` : `${code} is your OpenUp verification code`;
  const text = reset
    ? `Your OpenUp password reset code is ${code}. It expires in 5 minutes. If you didn't ask for this, ignore this email.`
    : `Your OpenUp verification code is ${code}. It expires in 5 minutes.`;
  const fromName = process.env.MAIL_FROM_NAME || 'OpenUp';
  if (useMailjet) {
    // Mailjet Send API v3.1 (HTTPS, works on hosts that block SMTP ports).
    try {
      const auth = Buffer.from(`${process.env.MAILJET_API_KEY}:${process.env.MAILJET_SECRET_KEY}`).toString('base64');
      const r = await fetch('https://api.mailjet.com/v3.1/send', {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          Messages: [{
            From: { Email: process.env.MAIL_FROM_EMAIL, Name: fromName },
            To: [{ Email: email, Name: name || email }],
            Subject: subject,
            TextPart: text,
            HTMLPart: html,
          }],
        }),
      });
      const body = await r.json().catch(() => ({}));
      const status = body?.Messages?.[0]?.Status;
      if (!r.ok || status !== 'success') {
        console.error('[signup] Mailjet send failed:', r.status, JSON.stringify(body).slice(0, 500));
        return { error: 'We could not send the verification email. Please try again in a moment.' };
      }
      return { ok: true };
    } catch (err) {
      console.error('[signup] Mailjet send error:', err.message);
      return { error: 'We could not send the verification email. Please try again in a moment.' };
    }
  }
  try {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { email: process.env.MAIL_FROM_EMAIL, name: process.env.MAIL_FROM_NAME || 'OpenUp' },
        to: [{ email, name: name || email }],
        subject,
        htmlContent: html,
        textContent: text,
      }),
    });
    if (!r.ok) {
      console.error('[signup] Brevo send failed:', r.status, await r.text());
      return { error: 'We could not send the verification email. Please try again in a moment.' };
    }
    return { ok: true };
  } catch (err) {
    console.error('[signup] Brevo send error:', err.message);
    return { error: 'We could not send the verification email. Please try again in a moment.' };
  }
}

async function issueCode(email, name, payload) {
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const now = Date.now();
  const { error } = await supabase.from('Registration_Verification').upsert([{
    email, code_hash: otpHash(email, code), payload, attempts: 0,
    expires_at: new Date(now + OTP_TTL_MS).toISOString(), last_sent_at: new Date(now).toISOString(),
  }], { onConflict: 'email' });
  if (error) return { error: /Registration_Verification/.test(error.message) ? 'Run db/registration_verification.sql to enable sign-up verification.' : error.message };
  const sent = await sendVerificationEmail(email, name, code, payload?.purpose === 'password_reset' ? 'password_reset' : 'signup');
  if (sent.error) return { error: sent.error };
  return { ok: true, dev: sent.dev };
}

// ---------------------------------------------------------------------------
// Forgot password: 6-digit code by email, then a new password.
// OpenUp's passwords live in "User" (bcrypt), not in Firebase, so the reset
// happens here. Pending resets reuse "Registration_Verification" with
// payload.purpose = 'password_reset' (an email can't be both signing up and
// resetting: sign-up needs an unused email, reset needs an existing account).
// ---------------------------------------------------------------------------
const isResetRow = (row) => row?.payload?.purpose === 'password_reset';

// POST /auth/password/forgot  { email }
// Always answers the same way whether or not the email is registered, so the
// form can't be used to discover who has an account.
app.post('/auth/password/forgot', async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  const generic = { ok: true, email, expires_in: OTP_TTL_MS / 1000, resend_in: OTP_RESEND_MS / 1000 };

  const { data: users } = await supabase.from('User').select('user_id, name, status').ilike('email', email).limit(1);
  const user = users?.[0];
  if (!user || user.status === 'suspended' || user.status === 'rejected') return res.json(generic);

  const { data: pending } = await supabase.from('Registration_Verification').select('last_sent_at, payload').eq('email', email).maybeSingle();
  if (pending && isResetRow(pending)) {
    const wait = OTP_RESEND_MS - (Date.now() - new Date(pending.last_sent_at).getTime());
    if (wait > 0) return res.status(429).json({ error: `Please wait ${Math.ceil(wait / 1000)} seconds before requesting another code.`, retry_in: Math.ceil(wait / 1000) });
  }
  const r = await issueCode(email, user.name, { purpose: 'password_reset', user_id: user.user_id, name: user.name });
  if (r.error) return res.status(503).json({ error: r.error });
  res.json({ ...generic, ...(r.dev ? { dev_note: 'No email service configured: the code was printed in the server console.' } : {}) });
});

// Checks a password-reset code (wrong guesses count towards the attempt limit).
async function checkResetCode(email, code) {
  if (!/^\d{6}$/.test(code)) return { status: 400, error: 'Enter the 6-digit code from your email.' };
  const { data: pending } = await supabase.from('Registration_Verification').select('*').eq('email', email).maybeSingle();
  if (!pending || !isResetRow(pending)) return { status: 404, error: 'No password reset is waiting for this email. Please request a new code.' };
  if (new Date(pending.expires_at).getTime() < Date.now()) return { status: 410, error: 'This code has expired. Please request a new one.' };
  if (pending.attempts >= OTP_MAX_ATTEMPTS) return { status: 429, error: 'Too many incorrect attempts. Please request a new code.' };
  const ok = crypto.timingSafeEqual(Buffer.from(otpHash(email, code)), Buffer.from(pending.code_hash));
  if (!ok) {
    await supabase.from('Registration_Verification').update({ attempts: pending.attempts + 1 }).eq('email', email);
    const left = OTP_MAX_ATTEMPTS - pending.attempts - 1;
    return { status: 400, error: left > 0 ? `Incorrect code. ${left} attempt${left === 1 ? '' : 's'} left.` : 'Too many incorrect attempts. Please request a new code.' };
  }
  return { pending };
}

// POST /auth/password/verify-code  { email, code } -- step 2 of "Forgot password":
// confirms the code before the new-password form is shown. The code stays valid
// until /auth/password/reset uses it (which checks it again).
app.post('/auth/password/verify-code', async (req, res) => {
  const r = await checkResetCode(normalizeEmail(req.body?.email), String(req.body?.code || '').trim());
  if (r.error) return res.status(r.status).json({ error: r.error });
  res.json({ ok: true, expires_at: r.pending.expires_at });
});

// POST /auth/password/reset  { email, code, new_password } -- step 3: the new password.
app.post('/auth/password/reset', async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const code = String(req.body?.code || '').trim();
  const pw = passwordProblem(req.body?.new_password);
  if (pw) return res.status(400).json({ error: pw });
  const check = await checkResetCode(email, code);
  if (check.error) return res.status(check.status).json({ error: check.error });
  const { pending } = check;
  const hash = await bcrypt.hash(String(req.body.new_password), 10);
  const { error } = await supabase.from('User').update({ password: hash }).eq('user_id', pending.payload.user_id);
  if (error) return res.status(500).json({ error: friendlyDbError(error) });
  await supabase.from('Registration_Verification').delete().eq('email', email);
  await notifyUser(pending.payload.user_id, 'Password changed', 'Your OpenUp password was reset. If this wasn\'t you, contact the administrator right away.', null);
  res.json({ ok: true });
});

// Old one-step sign-up: replaced by the verified flow below.
app.post('/auth/signup', (req, res) => {
  res.status(410).json({ error: 'Please use the updated sign-up form to create your account.' });
});

// POST /auth/register/start -- validate everything, then email a 6-digit code.
// Nothing is written to "User" yet.
app.post('/auth/register/start', async (req, res) => {
  const b = req.body || {};
  const email = normalizeEmail(b.email);
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  const pw = passwordProblem(b.password);
  if (pw) return res.status(400).json({ error: pw });
  if (b.confirm_password !== undefined && b.confirm_password !== b.password) return res.status(400).json({ error: 'Passwords do not match.' });
  const prof = await profileProblem(b);
  if (prof) return res.status(400).json({ error: prof });
  if (await emailTaken(email)) return res.status(409).json({ error: 'An account with this email already exists. Please log in instead.' });

  const { data: pending } = await supabase.from('Registration_Verification').select('last_sent_at').eq('email', email).maybeSingle();
  if (pending) {
    const wait = OTP_RESEND_MS - (Date.now() - new Date(pending.last_sent_at).getTime());
    if (wait > 0) return res.status(429).json({ error: `Please wait ${Math.ceil(wait / 1000)} seconds before requesting another code.`, retry_in: Math.ceil(wait / 1000) });
  }

  const payload = {
    name: String(b.name).trim(), role: b.role, barangay_id: Number(b.barangay_id),
    license_no: b.role === 'psychologist' ? String(b.license_no).trim() : null,
    credentials: b.role === 'psychologist' ? String(b.credentials).trim() : null,
    birthdate: String(b.birthdate).trim(), terms_accepted_at: new Date().toISOString(),
    password_hash: await bcrypt.hash(String(b.password), 10),
  };
  const r = await issueCode(email, payload.name, payload);
  if (r.error) return res.status(isProductionHost() ? 503 : 500).json({ error: r.error });
  res.json({ email, expires_in: OTP_TTL_MS / 1000, resend_in: OTP_RESEND_MS / 1000, ...(r.dev ? { dev_note: 'No email service configured: the code was printed in the server console.' } : {}) });
});

// POST /auth/register/resend  { email }  -- new code, at most once a minute.
app.post('/auth/register/resend', async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const { data: pending } = await supabase.from('Registration_Verification').select('*').eq('email', email).maybeSingle();
  if (!pending || isResetRow(pending)) return res.status(404).json({ error: 'No sign-up is waiting for this email. Please start again.' });
  const wait = OTP_RESEND_MS - (Date.now() - new Date(pending.last_sent_at).getTime());
  if (wait > 0) return res.status(429).json({ error: `Please wait ${Math.ceil(wait / 1000)} seconds before requesting another code.`, retry_in: Math.ceil(wait / 1000) });
  const r = await issueCode(email, pending.payload?.name, pending.payload);
  if (r.error) return res.status(503).json({ error: r.error });
  res.json({ email, expires_in: OTP_TTL_MS / 1000, resend_in: OTP_RESEND_MS / 1000 });
});

// POST /auth/register/verify  { email, code }  -- creates the account.
app.post('/auth/register/verify', async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const code = String(req.body?.code || '').trim();
  if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Enter the 6-digit code from your email.' });
  const { data: pending } = await supabase.from('Registration_Verification').select('*').eq('email', email).maybeSingle();
  if (!pending || isResetRow(pending)) return res.status(404).json({ error: 'No sign-up is waiting for this email. Please start again.' });
  if (new Date(pending.expires_at).getTime() < Date.now()) return res.status(410).json({ error: 'This code has expired. Tap "Resend code" to get a new one.' });
  if (pending.attempts >= OTP_MAX_ATTEMPTS) return res.status(429).json({ error: 'Too many incorrect attempts. Tap "Resend code" to get a new one.' });

  const ok = crypto.timingSafeEqual(Buffer.from(otpHash(email, code)), Buffer.from(pending.code_hash));
  if (!ok) {
    await supabase.from('Registration_Verification').update({ attempts: pending.attempts + 1 }).eq('email', email);
    const left = OTP_MAX_ATTEMPTS - pending.attempts - 1;
    return res.status(400).json({ error: left > 0 ? `Incorrect code. ${left} attempt${left === 1 ? '' : 's'} left.` : 'Too many incorrect attempts. Tap "Resend code" to get a new one.' });
  }
  if (await emailTaken(email)) {
    await supabase.from('Registration_Verification').delete().eq('email', email);
    return res.status(409).json({ error: 'An account with this email already exists. Please log in instead.' });
  }
  const p = pending.payload;
  const { user, error } = await createAccount({ ...p, email, passwordHash: p.password_hash, termsAcceptedAt: p.terms_accepted_at });
  if (error) return res.status(500).json({ error: friendlyDbError(error) });
  await supabase.from('Registration_Verification').delete().eq('email', email);
  res.status(201).json({ created: true, email: user.email });
});

// Verifies a Firebase ID token with Google (Identity Toolkit) and returns the
// verified identity. Needs FIREBASE_API_KEY (the web app's apiKey).
async function verifyFirebaseToken(idToken) {
  if (!process.env.FIREBASE_API_KEY) return { error: 'Google sign-in is not set up on the server yet.', status: 503 };
  try {
    const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${process.env.FIREBASE_API_KEY}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }),
    });
    const data = await r.json();
    const u = data.users?.[0];
    if (!r.ok || !u) return { error: 'Google sign-in failed. Please try again.', status: 401 };
    const google = (u.providerUserInfo || []).find((x) => x.providerId === 'google.com');
    if (!google) return { error: 'Please sign in with a Google account.', status: 401 };
    if (!u.emailVerified) return { error: 'Your Google email address is not verified.', status: 401 };
    return { uid: u.localId, email: normalizeEmail(u.email), name: u.displayName || google.displayName || '' };
  } catch {
    return { error: 'Could not reach Google. Please try again.', status: 502 };
  }
}

// POST /auth/google  { id_token, profile? }
// Existing account (by Google id, or by the same email) -> logged in, and the
// Google id is linked so it can never create a second account.
// New person -> { needs_profile: true } until they choose role and barangay;
// sending profile creates the account and logs them in.
app.post('/auth/google', async (req, res) => {
  const g = await verifyFirebaseToken(String(req.body?.id_token || ''));
  if (g.error) return res.status(g.status).json({ error: g.error });

  let { data: user } = await supabase.from('User').select('*').eq('google_uid', g.uid).maybeSingle();
  if (!user) {
    const { data: byEmail } = await supabase.from('User').select('*').ilike('email', g.email).limit(1);
    user = byEmail?.[0] || null;
    if (user) await supabase.from('User').update({ google_uid: g.uid }).eq('user_id', user.user_id);
  }

  if (user) {
    if (user.status === 'suspended') return res.status(403).json({ error: 'This account has been suspended. Contact an administrator.' });
    if (user.status === 'rejected') return res.status(403).json({ error: 'This account is not active.' });
    if (user.status === 'invited') return res.status(403).json({ error: 'Please activate your account first using the invitation link sent to your email.' });
    return res.json(issueLogin(user));
  }

  const profile = req.body?.profile;
  if (!profile) return res.json({ needs_profile: true, email: g.email, name: g.name });

  const prof = await profileProblem({ ...profile, name: profile.name || g.name });
  if (prof) return res.status(400).json({ error: prof });
  // Google users sign in with Google, so their password is an unguessable random value.
  const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
  const { user: created, error } = await createAccount({
    name: profile.name || g.name, email: g.email, passwordHash, role: profile.role, barangay_id: Number(profile.barangay_id),
    license_no: profile.license_no, credentials: profile.credentials, googleUid: g.uid,
    birthdate: String(profile.birthdate).trim(), termsAcceptedAt: new Date().toISOString(),
  });
  if (error) return res.status(error.code === '23505' ? 409 : 500).json({ error: error.code === '23505' ? 'An account already exists for this Google account.' : friendlyDbError(error) });
  res.status(201).json(issueLogin(created));
});

// POST /auth/login
app.post('/auth/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'email and password are required' });
  }

  const { data: users, error } = await supabase
    .from('User')
    .select('*')
    .eq('email', email)
    .limit(1);

  if (error) {
    return res.status(500).json({ error: friendlyDbError(error) });
  }

  if (!users || users.length === 0) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const user = users[0];
  const passwordMatches = await bcrypt.compare(password, user.password);

  if (!passwordMatches) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  if (user.status === 'suspended') {
    return res.status(403).json({ error: user.role === 'lgu' && user.lgu_role && user.lgu_role !== 'admin' ? 'This account has been deactivated. Contact your LGU Administrator.' : 'This account has been suspended. Contact an administrator.' });
  }
  if (user.status === 'rejected') {
    return res.status(403).json({ error: 'This account is not active.' });
  }
  if (user.status === 'invited') {
    return res.status(403).json({ error: 'Please activate your account first using the invitation link sent to your email.' });
  }

  res.json(issueLogin(user));
});

// Resident personal subscriptions (Basic / Plus / Premium) -- see residentSubscriptions.js.
// Separate from the barangay subscription and Care Credits.
const residentSubs = require('./residentSubscriptions').createResidentSubscriptions({
  supabase, app, requireAuth, requireRole, writeAudit, paymentMode, paymongoRequest,
  sendNotifications: (rows) => sendNotifications(rows),
  frontendUrl: () => process.env.FRONTEND_URL || 'http://localhost:5173',
});

// Personal Settings for every role (preferences, account summary, Report a Problem) -- see userSettings.js.
require('./userSettings').createUserSettings({
  supabase, app, requireAuth, requireRole, writeAudit,
  sendNotifications: (rows) => sendNotifications(rows),
});

// GET /users/me — the logged-in user's own account fields (never the password hash).
app.get('/users/me', requireAuth, async (req, res) => {
  const { data, error } = await supabase
    .from('User')
    .select('user_id, name, email, role, barangay_id, status, birthdate')
    .eq('user_id', req.user.user_id)
    .single();

  if (error || !data) return res.status(404).json({ error: 'Account not found' });
  // Only ever returned to the person themselves.
  const age = ageAnalytics.ageOn(data.birthdate, new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }));
  res.json({ ...data, age, age_group: data.role === 'resident' ? ageAnalytics.ageGroupOf(age) : null });
});

// GET /care-credits/me — the logged-in resident's own Care Credit balance.
// 'available' is spendable now; 'reserved' is held against a pending booking
// request (released back to 'available' if the psychologist declines); 'used'
// is spent and excluded here on purpose -- this is a balance, not a ledger.
app.get('/care-credits/me', requireAuth, requireRole('resident'), async (req, res) => {
  const { data, error } = await supabase
    .from('Care_Credit')
    .select('credit_id, amount, status, created_at')
    .eq('resident_id', req.user.user_id)
    .in('status', ['available', 'reserved'])
    .order('created_at', { ascending: true });

  if (error) return res.status(500).json({ error: error.message });

  const available = data.filter((c) => c.status === 'available');
  const reserved = data.filter((c) => c.status === 'reserved');

  res.json({
    available_count: available.length,
    available_amount: available.reduce((sum, c) => sum + Number(c.amount), 0),
    reserved_count: reserved.length,
    reserved_amount: reserved.reduce((sum, c) => sum + Number(c.amount), 0),
    credits: data,
  });
});

// PATCH /users/me — self-service account update. Changing the password requires
// current_password to match first; email changes are checked for uniqueness against
// every OTHER account (not this one, or a same-email "change" would false-positive).
app.patch('/users/me', requireAuth, async (req, res) => {
  const { name, email, current_password, new_password, birthdate } = req.body;

  if (!name && !email && !new_password && birthdate === undefined) {
    return res.status(400).json({ error: 'Nothing to update' });
  }

  const { data: user, error: findError } = await supabase
    .from('User')
    .select('user_id, password')
    .eq('user_id', req.user.user_id)
    .single();

  if (findError || !user) return res.status(404).json({ error: 'Account not found' });

  const updates = {};
  if (name) updates.name = name;
  if (birthdate !== undefined) {
    if (!['resident', 'psychologist'].includes(req.user.role)) return res.status(403).json({ error: 'Birthdate is only kept for residents and psychologists.' });
    const problem = birthdateProblem(birthdate, req.user.role);
    if (problem) return res.status(400).json({ error: problem });
    updates.birthdate = String(birthdate).trim();
  }

  if (email) {
    const { data: existing } = await supabase
      .from('User')
      .select('user_id')
      .eq('email', email)
      .neq('user_id', req.user.user_id)
      .limit(1);

    if (existing && existing.length > 0) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }
    updates.email = email;
  }

  if (new_password) {
    if (!current_password) {
      return res.status(400).json({ error: 'current_password is required to set a new password' });
    }
    // Same strength rule as sign-up and password reset.
    const weak = passwordProblem(new_password);
    if (weak) return res.status(400).json({ error: weak });
    const matches = await bcrypt.compare(current_password, user.password);
    if (!matches) return res.status(401).json({ error: 'Current password is incorrect' });
    updates.password = await bcrypt.hash(new_password, 10);
  }

  const { data, error } = await supabase
    .from('User')
    .update(updates)
    .eq('user_id', req.user.user_id)
    .select('user_id, name, email, role, barangay_id, status, birthdate');

  if (error) return res.status(500).json({ error: error.message });
  // Sensitive profile change: who and when, never the value.
  if (updates.birthdate) writeAudit({ actor: req.user, action: 'updated own birthdate', resourceType: 'user', resourceId: req.user.user_id });
  const age = ageAnalytics.ageOn(data[0].birthdate, new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }));
  res.json({ ...data[0], age, age_group: data[0].role === 'resident' ? ageAnalytics.ageGroupOf(age) : null });
});

// GET/POST /trusted-contacts, DELETE /trusted-contacts/:id — a resident's own
// trusted-contact list for the AI Crisis Companion's "alert trusted person" action.
app.get('/trusted-contacts', requireAuth, async (req, res) => {
  const { data, error } = await supabase
    .from('Trusted_Contact')
    .select('*')
    .eq('user_id', req.user.user_id)
    .order('created_at', { ascending: true });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.post('/trusted-contacts', requireAuth, async (req, res) => {
  const { name, relationship, phone, email } = req.body;
  if (!name) return res.status(400).json({ error: 'name is required' });
  if (!phone && !email) return res.status(400).json({ error: 'phone or email is required' });

  const { data, error } = await supabase
    .from('Trusted_Contact')
    .insert([{ user_id: req.user.user_id, name, relationship: relationship || null, phone: phone || null, email: email || null }])
    .select();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data[0]);
});

app.delete('/trusted-contacts/:id', requireAuth, async (req, res) => {
  const { data: contact, error: findError } = await supabase
    .from('Trusted_Contact')
    .select('user_id')
    .eq('contact_id', req.params.id)
    .single();

  if (findError || !contact) return res.status(404).json({ error: 'Contact not found' });
  if (contact.user_id !== req.user.user_id) return res.status(403).json({ error: 'This is not your contact' });

  const { error } = await supabase.from('Trusted_Contact').delete().eq('contact_id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ deleted: true });
});

// AI Companion: Connect to Psychologist (online only), crisis incidents and
// trusted-person alerts (consent-based, real delivery status) -- see companionSupport.js.
const companionSupport = require('./companionSupport').createCompanionSupport({
  supabase, app, io, requireAuth, requireRole, isOnline, getOwnPsychologistId,
  sendNotifications: (rows) => sendNotifications(rows),
  postInquiryMessage: (args) => postInquiryMessage(args),
  writeAudit, sendEmail: require('./mailer').sendEmail,
  photoUrl: (p) => supabase.storage.from('psychologist-photos').getPublicUrl(p).data.publicUrl,
});

// GET /consent/me -- the logged-in user's consent status for the CURRENT
// Privacy Policy version. "required" tells the app to show the consent screen;
// only then is the policy text included.
app.get('/consent/me', requireAuth, async (req, res) => {
  const applies = CONSENT_ROLES.has(req.user.role);
  let state;
  try { state = await getPolicyState(audienceFor(req.user.role)); } catch (err) { return res.status(500).json({ error: err.message }); }
  const current = state.current;
  const { data, error } = await supabase
    .from('User_Consent')
    .select('*')
    .eq('user_id', req.user.user_id)
    .maybeSingle();
  if (error) {
    if (/User_Consent/.test(error.message)) {
      return res.json({ applies, required: false, current_version: current.version, setup_error: 'Run db/privacy_consent.sql to enable Privacy & Consent.' });
    }
    return res.status(500).json({ error: error.message });
  }
  // Signed up with the Terms & Privacy agreement before it was recorded as
  // consent: record it now -- unless the policy changed after they agreed,
  // in which case they review the new version once.
  if (!data && applies) {
    const { data: me } = await supabase.from('User').select('terms_accepted_at').eq('user_id', req.user.user_id).maybeSingle();
    const agreedAt = me?.terms_accepted_at ? new Date(me.terms_accepted_at).getTime() : null;
    // Their agreement still covers every version published since the last
    // change that required renewed consent (minor updates don't re-ask).
    let validSince = current.published_at || current.effective_date;
    if (state.managed && state.valid.size > 1) {
      const { data: vs } = await supabase.from('Privacy_Policy_Version').select('published_at').in('version', [...state.valid]).eq('status', 'published');
      const times = (vs || []).map((v) => new Date(v.published_at).getTime()).filter(Number.isFinite);
      if (times.length) validSince = new Date(Math.min(...times)).toISOString();
    }
    if (agreedAt && (!validSince || new Date(validSince).getTime() <= agreedAt)) {
      const recorded = await recordConsent(req.user, 'accepted', {
        version: current.version, optional: cleanOptionalConsents({}, {}), details: { source: 'sign-up agreement (recorded at first login)' },
      });
      if (!recorded.error) return res.json({ ...consentResponse(recorded.data), applies, required: false, current_version: current.version });
    }
  }
  const accepted = consentIsCurrent(data, state);
  const required = applies && !accepted;
  res.json({
    applies,
    required,
    current_version: current.version,
    policy: {
      version: current.version,
      title: current.title,
      effective_date: current.effective_date,
      summary_of_changes: current.summary_of_changes,
      managed: state.managed,
      audience: state.audience,
      content: required && state.managed ? await getPolicyContent(current.version) : undefined,
    },
    status: data?.status || null,
    // accepted an older version -> show "the policy was updated" wording
    outdated: Boolean(data && data.status === 'accepted' && !accepted),
    policy_version: data?.policy_version || null,
    consented_at: data?.consented_at || null,
    updated_at: data?.updated_at || null,
    optional_consents: optionalConsentsOf(data),
  });
});

// Keeps only the known optional permissions, as true/false.
function cleanOptionalConsents(input, base = {}) {
  const out = { ...base };
  for (const k of OPTIONAL_CONSENT_KEYS) {
    if (input && typeof input[k] === 'boolean') out[k] = input[k];
    else if (typeof out[k] !== 'boolean') out[k] = false;
  }
  return out;
}

async function recordConsent(user, action, { version, optional, details } = {}) {
  const now = new Date().toISOString();
  const row = {
    user_id: user.user_id,
    role: user.role,
    status: action,
    policy_version: version,
    updated_at: now,
    ...(action === 'accepted' ? { consented_at: now } : {}),
    ...(optional ? { optional_consents: optional } : {}),
  };
  // One row per user: upsert, never insert a second record.
  let result = await supabase
    .from('User_Consent').upsert([row], { onConflict: 'user_id' })
    .select('*').single();
  if (result.error && optional && /optional_consents/.test(result.error.message)) {
    // db/privacy_enhancements.sql not run yet: save the main consent anyway.
    delete row.optional_consents;
    result = await supabase.from('User_Consent').upsert([row], { onConflict: 'user_id' }).select('*').single();
  }
  if (result.error) return { error: result.error };
  consentCache.delete(Number(user.user_id));
  await logConsentEvent(user, action, version, details || (optional ? { optional_consents: optional } : null));
  return { data: result.data };
}

async function logConsentEvent(user, action, version, details) {
  const event = { user_id: user.user_id, role: user.role, action, policy_version: version };
  let { error } = await supabase.from('User_Consent_Event').insert([details ? { ...event, details } : event]);
  if (error && details && /details/.test(error.message)) {
    ({ error } = await supabase.from('User_Consent_Event').insert([event]));
  }
  if (error) console.error('[consent] could not log event:', error.message);
}

const consentResponse = (data) => ({
  status: data.status,
  policy_version: data.policy_version,
  consented_at: data.consented_at,
  updated_at: data.updated_at,
  optional_consents: optionalConsentsOf(data),
});

// POST /consent/me  { decision: 'accepted' | 'declined', policy_version, optional_consents? }
app.post('/consent/me', requireAuth, async (req, res) => {
  if (!CONSENT_ROLES.has(req.user.role)) return res.status(400).json({ error: 'Consent is not required for this account.' });
  const decision = req.body?.decision;
  if (!['accepted', 'declined'].includes(decision)) return res.status(400).json({ error: "decision must be 'accepted' or 'declined'" });
  let state;
  try { state = await getPolicyState(audienceFor(req.user.role)); } catch (err) { return res.status(500).json({ error: err.message }); }
  // The user must be agreeing to the version they were actually shown.
  if (decision === 'accepted' && req.body?.policy_version !== state.current.version) {
    return res.status(409).json({ error: 'The Privacy Policy was just updated. Please review the latest version.', current_version: state.current.version });
  }
  const { data: existing } = await supabase.from('User_Consent').select('*').eq('user_id', req.user.user_id).maybeSingle();
  // Optional permissions are only changed when the user chose them here;
  // declining the policy turns them all off.
  const base = optionalConsentsOf(existing) || {};
  const optional = decision === 'declined'
    ? cleanOptionalConsents(Object.fromEntries(OPTIONAL_CONSENT_KEYS.map((k) => [k, false])))
    : cleanOptionalConsents(req.body?.optional_consents, base);
  const { data, error } = await recordConsent(req.user, decision, { version: state.current.version, optional });
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ...consentResponse(data), required: decision !== 'accepted', current_version: state.current.version });
});

// PATCH /consent/me/optional { key, value } -- turn one optional permission on
// or off. The main consent stays as it is.
app.patch('/consent/me/optional', requireAuth, async (req, res) => {
  if (!CONSENT_ROLES.has(req.user.role)) return res.status(400).json({ error: 'Consent is not required for this account.' });
  const { key, value } = req.body || {};
  if (!OPTIONAL_CONSENT_KEYS.includes(key) || typeof value !== 'boolean') {
    return res.status(400).json({ error: `key must be one of ${OPTIONAL_CONSENT_KEYS.join(', ')} and value true or false` });
  }
  if (key === 'share_wellness' && req.user.role !== 'resident') {
    return res.status(400).json({ error: 'Only residents share wellness data.' });
  }
  const { data: existing, error: readError } = await supabase.from('User_Consent').select('*').eq('user_id', req.user.user_id).maybeSingle();
  if (readError) return res.status(500).json({ error: readError.message });
  let state;
  try { state = await getPolicyState(audienceFor(req.user.role)); } catch (err) { return res.status(500).json({ error: err.message }); }
  if (!consentIsCurrent(existing, state)) return res.status(403).json(CONSENT_REQUIRED_BODY);
  const current = optionalConsentsOf(existing);
  if (current === null) return res.status(503).json({ error: 'Optional permissions are not set up yet. Ask the administrator to run db/privacy_enhancements.sql.' });
  const optional = cleanOptionalConsents({ [key]: value }, current);
  const { data, error } = await supabase.from('User_Consent')
    .update({ optional_consents: optional, updated_at: new Date().toISOString() })
    .eq('user_id', req.user.user_id).select('*').single();
  if (error) return res.status(500).json({ error: error.message });
  await logConsentEvent(req.user, 'optional_updated', existing.policy_version, { key, value });
  res.json(consentResponse(data));
});

// GET /consent/me/history -- every consent decision this user has made.
app.get('/consent/me/history', requireAuth, async (req, res) => {
  const { data, error } = await supabase.from('User_Consent_Event')
    .select('*').eq('user_id', req.user.user_id)
    .order('created_at', { ascending: false }).limit(100);
  if (error) return res.status(500).json({ error: error.message });
  res.json((data || []).map((e) => ({
    action: e.action, policy_version: e.policy_version, created_at: e.created_at, details: e.details || null,
  })));
});

// POST /consent/me/withdraw -- the user takes back their consent. Their
// account stays, but every feature that needs consent is blocked until they
// agree again (or ask the administrator to delete their data).
app.post('/consent/me/withdraw', requireAuth, async (req, res) => {
  if (!CONSENT_ROLES.has(req.user.role)) return res.status(400).json({ error: 'Consent is not required for this account.' });
  if (req.body?.confirm !== true) return res.status(400).json({ error: 'Please confirm that you want to withdraw your consent.' });
  const { data: existing } = await supabase.from('User_Consent').select('*').eq('user_id', req.user.user_id).maybeSingle();
  const off = optionalConsentsOf(existing) === null ? undefined
    : cleanOptionalConsents(Object.fromEntries(OPTIONAL_CONSENT_KEYS.map((k) => [k, false])));
  const { data, error } = await recordConsent(req.user, 'withdrawn', {
    version: existing?.policy_version || (await getPolicyState(audienceFor(req.user.role))).current.version,
    optional: off,
  });
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ...consentResponse(data), required: true });
});

// ---------------------------------------------------------------------------
// Privacy Policy (public) and version management (admin)
// ---------------------------------------------------------------------------
// GET /privacy/policy/current -- the policy in force. Public: anyone can read it.
app.get('/privacy/policy/current', async (req, res) => {
  try {
    const state = await getPolicyState(req.query.for === 'lgu' ? 'lgu' : 'general');
    const content = state.managed ? await getPolicyContent(state.current.version) : null;
    res.json({ ...state.current, managed: state.managed, audience: state.audience, content });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /privacy/policy/history -- published versions (no text), newest first.
app.get('/privacy/policy/history', async (req, res) => {
  const { data, error } = await supabase.from('Privacy_Policy_Version')
    .select('*').eq('status', 'published').order('published_at', { ascending: false });
  if (error) return res.json([]);
  const audience = req.query.for === 'lgu' ? 'lgu' : 'general';
  res.json(data.filter((v) => (v.audience || 'general') === audience).map((v) => ({
    version: v.version, title: v.title, summary_of_changes: v.summary_of_changes,
    effective_date: v.effective_date, requires_reconsent: v.requires_reconsent, published_at: v.published_at,
  })));
});

const VERSION_FIELDS = ['version', 'title', 'summary_of_changes', 'content', 'effective_date', 'requires_reconsent', 'audience'];
function pickVersionFields(body) {
  const out = {};
  for (const k of VERSION_FIELDS) if (body?.[k] !== undefined) out[k] = body[k];
  if (out.version !== undefined) out.version = String(out.version).trim();
  if (out.title !== undefined) out.title = String(out.title).trim();
  if (out.requires_reconsent !== undefined) out.requires_reconsent = out.requires_reconsent === true;
  if (out.effective_date === '') out.effective_date = null;
  if (out.audience !== undefined) out.audience = out.audience === 'lgu' ? 'lgu' : 'general';
  return out;
}

// GET /admin/privacy/versions -- every version with how many users accepted it.
app.get('/admin/privacy/versions', requireAuth, requireRole('admin'), async (req, res) => {
  const { data, error } = await supabase.from('Privacy_Policy_Version')
    .select('*').order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: /Privacy_Policy_Version/.test(error.message) ? 'Run db/privacy_enhancements.sql to manage policy versions.' : error.message });
  const { data: consents } = await supabase.from('User_Consent').select('policy_version, status');
  const counts = {};
  for (const c of consents || []) {
    if (c.status !== 'accepted') continue;
    counts[c.policy_version] = (counts[c.policy_version] || 0) + 1;
  }
  const states = {};
  for (const aud of ['general', 'lgu']) {
    try { states[aud] = await getPolicyState(aud); } catch { states[aud] = LEGACY_POLICY_STATE; }
  }
  res.json(data.map((v) => ({
    ...v,
    audience: v.audience || 'general',
    accepted_count: counts[v.version] || 0,
    is_current: v.status === 'published' && v.version === states[v.audience || 'general'].current.version,
  })));
});

// POST /admin/privacy/versions -- save a new DRAFT. Drafts are not shown to users.
app.post('/admin/privacy/versions', requireAuth, requireRole('admin'), async (req, res) => {
  const fields = pickVersionFields(req.body);
  if (!fields.version || !fields.content?.trim()) return res.status(400).json({ error: 'Version number and policy text are required.' });
  const { data, error } = await supabase.from('Privacy_Policy_Version')
    .insert([{ ...fields, status: 'draft', created_by: req.user.user_id }]).select('*').single();
  if (error) {
    if (/duplicate|unique/i.test(error.message)) return res.status(409).json({ error: `Version ${fields.version} already exists.` });
    return res.status(500).json({ error: error.message });
  }
  res.status(201).json(data);
});

// PATCH /admin/privacy/versions/:id -- edit a draft. Published text never changes.
app.patch('/admin/privacy/versions/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const { data: v } = await supabase.from('Privacy_Policy_Version').select('status').eq('version_id', req.params.id).maybeSingle();
  if (!v) return res.status(404).json({ error: 'Version not found' });
  if (v.status !== 'draft') return res.status(409).json({ error: 'Published versions cannot be edited. Create a new version instead.' });
  const fields = pickVersionFields(req.body);
  if (fields.version === '' || (fields.content !== undefined && !String(fields.content).trim())) {
    return res.status(400).json({ error: 'Version number and policy text are required.' });
  }
  const { data, error } = await supabase.from('Privacy_Policy_Version')
    .update({ ...fields, updated_at: new Date().toISOString() }).eq('version_id', req.params.id).select('*').single();
  if (error) {
    if (/duplicate|unique/i.test(error.message)) return res.status(409).json({ error: `Version ${fields.version} already exists.` });
    return res.status(500).json({ error: error.message });
  }
  res.json(data);
});

// DELETE /admin/privacy/versions/:id -- discard a draft (never a published version).
app.delete('/admin/privacy/versions/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const { data: v } = await supabase.from('Privacy_Policy_Version').select('status').eq('version_id', req.params.id).maybeSingle();
  if (!v) return res.status(404).json({ error: 'Version not found' });
  if (v.status !== 'draft') return res.status(409).json({ error: 'Published versions are kept on record and cannot be deleted.' });
  const { error } = await supabase.from('Privacy_Policy_Version').delete().eq('version_id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ deleted: true });
});

// POST /admin/privacy/versions/:id/publish -- make a draft the current policy.
// If it requires re-consent, every user is asked to agree on their next visit.
app.post('/admin/privacy/versions/:id/publish', requireAuth, requireRole('admin'), async (req, res) => {
  if (req.body?.confirm !== true) return res.status(400).json({ error: 'Please confirm publishing.' });
  const { data: v } = await supabase.from('Privacy_Policy_Version').select('*').eq('version_id', req.params.id).maybeSingle();
  if (!v) return res.status(404).json({ error: 'Version not found' });
  if (v.status !== 'draft') return res.status(409).json({ error: 'This version is already published.' });
  const now = new Date().toISOString();
  const { data, error } = await supabase.from('Privacy_Policy_Version')
    .update({ status: 'published', published_at: now, published_by: req.user.user_id, updated_at: now, effective_date: v.effective_date || now.slice(0, 10) })
    .eq('version_id', req.params.id).select('*').single();
  if (error) return res.status(500).json({ error: error.message });
  clearPolicyCache();
  res.json(data);
});

// ---------------------------------------------------------------------------
// Data subject rights: requests and "download my data"
// ---------------------------------------------------------------------------
const DATA_REQUEST_TYPES = ['access', 'correction', 'deletion', 'assistance'];
const DATA_REQUEST_LABEL = { access: 'access', correction: 'correction', deletion: 'deletion', assistance: 'privacy assistance' };

// POST /privacy/me/requests { request_type, details }
app.post('/privacy/me/requests', requireAuth, requireRole('resident', 'psychologist', 'lgu'), async (req, res) => {
  const type = req.body?.request_type;
  const details = String(req.body?.details || '').trim().slice(0, 2000);
  if (!DATA_REQUEST_TYPES.includes(type)) return res.status(400).json({ error: 'Choose a request type.' });
  if (type === 'correction' && !details) return res.status(400).json({ error: 'Tell us what needs to be corrected.' });
  const { data: open } = await supabase.from('Data_Request').select('request_id')
    .eq('user_id', req.user.user_id).eq('request_type', type).in('status', ['pending', 'in_review']).limit(1);
  if (open?.length) return res.status(409).json({ error: 'You already have an open request of this type.' });
  const { data, error } = await supabase.from('Data_Request')
    .insert([{ user_id: req.user.user_id, role: req.user.role, request_type: type, details: details || null }])
    .select('*').single();
  if (error) return res.status(500).json({ error: /Data_Request/.test(error.message) ? 'Data requests are not set up yet.' : error.message });
  // Admins are told a request exists -- not who sent it or what it says.
  const { data: admins } = await supabase.from('User').select('user_id').eq('role', 'admin');
  if (admins?.length) {
    await sendNotifications(admins.map((a) => ({
      user_id: a.user_id, type: 'system', title: 'New privacy request',
      body: 'A user submitted a privacy request. Review it in Data Requests.', link: '/admin/privacy?tab=requests', read: false,
    })));
  }
  res.status(201).json(data);
});

app.get('/privacy/me/requests', requireAuth, async (req, res) => {
  const { data, error } = await supabase.from('Data_Request').select('*')
    .eq('user_id', req.user.user_id).order('created_at', { ascending: false });
  if (error) return res.json([]);
  res.json(data);
});

app.post('/privacy/me/requests/:id/cancel', requireAuth, async (req, res) => {
  const { data: r } = await supabase.from('Data_Request').select('user_id, status').eq('request_id', req.params.id).maybeSingle();
  if (!r || Number(r.user_id) !== Number(req.user.user_id)) return res.status(404).json({ error: 'Request not found' });
  if (r.status !== 'pending') return res.status(409).json({ error: 'Only pending requests can be cancelled.' });
  const { data, error } = await supabase.from('Data_Request')
    .update({ status: 'cancelled', updated_at: new Date().toISOString() }).eq('request_id', req.params.id).select('*').single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// GET /admin/data-requests -- every request with who sent it.
app.get('/admin/data-requests', requireAuth, requireRole('admin'), async (req, res) => {
  const { data, error } = await supabase.from('Data_Request').select('*').order('created_at', { ascending: false }).limit(500);
  if (error) return res.status(500).json({ error: /Data_Request/.test(error.message) ? 'Run db/privacy_enhancements.sql to enable data requests.' : error.message });
  const ids = [...new Set(data.map((r) => r.user_id))];
  const { data: users } = ids.length ? await supabase.from('User').select('user_id, name, email').in('user_id', ids) : { data: [] };
  const byId = new Map((users || []).map((u) => [u.user_id, u]));
  res.json(data.map((r) => ({ ...r, user_name: byId.get(r.user_id)?.name || null, user_email: byId.get(r.user_id)?.email || null })));
});

// PATCH /admin/data-requests/:id { status, admin_note }
app.patch('/admin/data-requests/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const status = req.body?.status;
  if (!['in_review', 'completed', 'rejected'].includes(status)) return res.status(400).json({ error: 'Invalid status.' });
  const note = String(req.body?.admin_note || '').trim().slice(0, 2000);
  if (status === 'rejected' && !note) return res.status(400).json({ error: 'Give the reason the request is rejected.' });
  const { data: r } = await supabase.from('Data_Request').select('*').eq('request_id', req.params.id).maybeSingle();
  if (!r) return res.status(404).json({ error: 'Request not found' });
  if (['completed', 'rejected', 'cancelled'].includes(r.status)) return res.status(409).json({ error: 'This request is already closed.' });
  const now = new Date().toISOString();
  const closing = status !== 'in_review';
  const { data, error } = await supabase.from('Data_Request').update({
    status, admin_note: note || r.admin_note, updated_at: now,
    ...(closing ? { resolved_at: now, resolved_by: req.user.user_id } : {}),
  }).eq('request_id', req.params.id).select('*').single();
  if (error) return res.status(500).json({ error: error.message });
  const word = { in_review: 'is being reviewed', completed: 'has been completed', rejected: 'could not be completed' }[status];
  await notifyUser(r.user_id, 'Privacy request update', `Your ${DATA_REQUEST_LABEL[r.request_type]} request ${word}. See Privacy Settings for details.`, '/privacy-settings');
  res.json(data);
});

// GET /privacy/me/export -- a copy of the user's own data (right to access).
app.get('/privacy/me/export', requireAuth, async (req, res) => {
  const uid = req.user.user_id;
  const out = { generated_at: new Date().toISOString(), note: 'Your personal data held by OpenUp. Keep this file private.' };
  const grab = async (key, query) => {
    try {
      const { data, error } = await query;
      out[key] = error ? { unavailable: true } : data;
    } catch { out[key] = { unavailable: true }; }
  };
  await grab('account', supabase.from('User').select('user_id, name, email, role, barangay_id, status, created_at').eq('user_id', uid).maybeSingle());
  await grab('consent', supabase.from('User_Consent').select('*').eq('user_id', uid).maybeSingle());
  await grab('consent_history', supabase.from('User_Consent_Event').select('*').eq('user_id', uid).order('created_at'));
  await grab('privacy_requests', supabase.from('Data_Request').select('*').eq('user_id', uid).order('created_at'));
  await grab('notifications', supabase.from('Notification').select('title, body, created_at, read').eq('user_id', uid).order('created_at'));
  if (req.user.role === 'resident') {
    await grab('mood_entries', supabase.from('Mood_Entry').select('*').eq('user_id', uid).order('entry_date'));
    await grab('voice_journals', supabase.from('Voice_Journal').select('*').eq('user_id', uid).order('created_at'));
    await grab('assessments', supabase.from('Assessment_Result').select('*').eq('user_id', uid).order('created_at'));
    await grab('appointments', supabase.from('Booking').select('*').eq('resident_id', uid).order('schedule'));
    await grab('community_posts', supabase.from('Testimonial').select('*').eq('user_id', uid));
    await grab('trusted_contacts', supabase.from('Trusted_Contact').select('*').eq('user_id', uid));
    const { data: convs } = await supabase.from('Crisis_Conversation').select('*').eq('user_id', uid);
    out.ai_companion_conversations = convs || [];
    if (convs?.length) {
      await grab('ai_companion_messages', supabase.from('Crisis_Message')
        .select('conversation_id, role, content, created_at')
        .in('conversation_id', convs.map((c) => c.conversation_id)).order('created_at'));
    }
  }
  if (req.user.role === 'psychologist') {
    await grab('psychologist_profile', supabase.from('Psychologist').select('*').eq('user_id', uid).maybeSingle());
  }
  res.setHeader('Content-Disposition', `attachment; filename="openup-my-data-${new Date().toISOString().slice(0, 10)}.json"`);
  res.setHeader('Cache-Control', 'no-store');
  res.json(out);
});

// POST /privacy/me/report-export { report } -- staff record that they
// downloaded or printed a report (the download itself happens in the browser).
app.post('/privacy/me/report-export', requireAuth, requireRole('admin', 'lgu', 'psychologist'), (req, res) => {
  const report = String(req.body?.report || 'report').replace(/[^\w -]/g, '').slice(0, 60);
  writeAudit({ actor: req.user, action: `EXPORT report:${report}`, resourceType: 'report', outcome: 'success', statusCode: 200 });
  res.json({ logged: true });
});

// GET /admin/audit-logs?limit&before&action -- newest first. Read-only.
app.get('/admin/audit-logs', requireAuth, requireRole('admin'), async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  let q = supabase.from('Audit_Log').select('*').order('created_at', { ascending: false }).limit(limit);
  if (req.query.before) q = q.lt('created_at', req.query.before);
  if (req.query.outcome === 'failure' || req.query.outcome === 'success') q = q.eq('outcome', req.query.outcome);
  if (req.query.role) q = q.eq('actor_role', String(req.query.role));
  const { data, error } = await q;
  if (error) return res.status(500).json({ error: /Audit_Log/.test(error.message) ? 'Run db/privacy_enhancements.sql to enable the audit log.' : error.message });
  const ids = [...new Set(data.map((r) => r.actor_user_id).filter(Boolean))];
  const { data: users } = ids.length ? await supabase.from('User').select('user_id, name').in('user_id', ids) : { data: [] };
  const byId = new Map((users || []).map((u) => [u.user_id, u.name]));
  res.json(data.map((r) => ({ ...r, actor_name: byId.get(r.actor_user_id) || null })));
});

// GET /auth/me — round-trips the stored token: confirms it's still valid and returns
// who it belongs to. The frontend calls this on app load to detect an expired/invalid
// stored token instead of silently trusting whatever's in localStorage forever.
//
// requireAuth only checks the JWT's signature, not whether the account it names is
// still real -- a deleted or suspended account's old token would otherwise keep
// passing this check for its full 8h lifetime, only surfacing as a confusing foreign
// key error the next time the resident tried to save something new. Checking the
// account still exists here is what actually forces a stale session back to login.
app.get('/auth/me', requireAuth, async (req, res) => {
  const { data: user, error } = await supabase
    .from('User')
    .select('user_id, status')
    .eq('user_id', req.user.user_id)
    .maybeSingle();

  if (error || !user) return res.status(401).json({ error: 'This account no longer exists.' });
  if (user.status === 'suspended' || user.status === 'rejected' || user.status === 'invited') {
    return res.status(401).json({ error: 'This account is no longer active.' });
  }

  res.json({ user: req.user.role === 'lgu' ? { ...req.user, lgu_role: req.lguRole || req.user.lgu_role || 'admin' } : req.user });
});

// Fallback only -- the real, admin-editable list lives in Crisis_Escalation_Rule
// (see db/admin_platform_features.sql, seeded with this exact list). Detection
// falls back to this hardcoded copy if that table is ever empty or unreachable,
// so a DB hiccup can never silently disable crisis detection.
const CRISIS_PHRASES = [
  'kill myself', 'want to die', 'end my life', 'better off without me',
  'no reason to live', "can't go on", 'suicide', 'hurting myself',
  'self harm', 'end it all', "don't want to be here anymore",
  'no point in living',
];

let crisisPhrasesCache = { phrases: null, loadedAt: 0 };
const CRISIS_PHRASES_CACHE_MS = 60 * 1000;

async function getCrisisPhrases() {
  const now = Date.now();
  if (crisisPhrasesCache.phrases && now - crisisPhrasesCache.loadedAt < CRISIS_PHRASES_CACHE_MS) {
    return crisisPhrasesCache.phrases;
  }
  try {
    const { data, error } = await supabase.from('Crisis_Escalation_Rule').select('phrase');
    if (!error && data && data.length > 0) {
      crisisPhrasesCache = { phrases: data.map((d) => d.phrase.toLowerCase()), loadedAt: now };
      return crisisPhrasesCache.phrases;
    }
  } catch {
    // fall through to the hardcoded default below
  }
  return CRISIS_PHRASES;
}

const emotionReflections = {
  sadness: "It sounds like you're carrying something heavy right now. These feelings are real, and they matter.",
  fear: "It sounds like something is weighing on you and making things feel uncertain or unsafe.",
  anger: "It sounds like you're dealing with real frustration right now, and that's valid.",
  joy: "It's good to hear some lightness in what you shared today.",
  surprise: "It sounds like something unexpected has been on your mind.",
  disgust: "It sounds like something's been sitting heavy and uncomfortable with you.",
  neutral: "Thanks for sharing what's on your mind today.",
};

// Free, local stand-in for the HuggingFace emotion-classification model
// (j-hartmann/emotion-english-distilroberta-base), which now sits behind a
// paid Inference Providers account. A keyword lexicon obviously can't match
// a trained model's nuance, but it's honest, instant, costs nothing, and
// (unlike that English-only model) also covers common Bisaya/Filipino words,
// since residents journal in both. Same Ekman-style label set everywhere
// else in the app (utils/voiceEmotions.js on the frontend) already expects.
const EMOTION_LEXICON = {
  joy: [
    'happy', 'happiness', 'joy', 'joyful', 'glad', 'great', 'excited', 'excitement',
    'love', 'loved', 'grateful', 'thankful', 'blessed', 'proud', 'fun', 'relieved',
    'hopeful', 'hope', 'nalipay', 'lipay', 'malipayon', 'saya', 'masaya', 'tuwa', 'natuwa',
  ],
  sadness: [
    'sad', 'sadness', 'down', 'depressed', 'depression', 'cry', 'crying', 'cried',
    'lonely', 'alone', 'hurt', 'heartbroken', 'miss', 'missing', 'grief', 'grieving',
    'hopeless', 'empty', 'guol', 'maguol', 'luoy', 'mingaw', 'naguol', 'sad kaayo',
  ],
  fear: [
    'afraid', 'scared', 'fear', 'anxious', 'anxiety', 'worried', 'worry', 'nervous',
    'panic', 'terrified', 'overwhelmed', 'uneasy', 'dread', 'hadlok', 'nahadlok',
    'kabalaka', 'kabalakaon', 'kulba', 'kulbaan',
  ],
  anger: [
    'angry', 'anger', 'mad', 'furious', 'frustrated', 'frustration', 'annoyed',
    'irritated', 'rage', 'pissed', 'resentful', 'suko', 'nasuko', 'kasuko', 'galit',
  ],
  disgust: [
    'disgust', 'disgusted', 'gross', 'sick of', 'ashamed', 'shame', 'guilt', 'guilty',
    'regret', 'kalagot', 'lagot', 'kasilag', 'kasuko kaayo',
  ],
  surprise: [
    'surprised', 'shocked', 'shock', 'unexpected', 'suddenly', 'startled',
    'nakuratan', 'nakalurat', 'nahibulong',
  ],
};

function classifyEmotionLocally(transcript) {
  const words = (transcript || '').toLowerCase().match(/[a-z']+/g) || [];
  const wordSet = new Set(words);
  const text = ` ${(transcript || '').toLowerCase()} `;

  const scores = Object.entries(EMOTION_LEXICON).map(([label, keywords]) => {
    const score = keywords.reduce((count, kw) => {
      // Multi-word phrases ("sick of") need a substring check; single words
      // match the pre-tokenized set so "sadness" doesn't also match inside
      // an unrelated longer word.
      const hit = kw.includes(' ') ? text.includes(` ${kw} `) : wordSet.has(kw);
      return count + (hit ? 1 : 0);
    }, 0);
    return { label, score };
  }).sort((a, b) => b.score - a.score);

  const top = scores.filter((s) => s.score > 0);
  if (top.length === 0) return { label: 'neutral', indicators: [] };

  return { label: top[0].label, indicators: top.slice(0, 2).map((s) => s.label) };
}

// Templated fallback for the AI Crisis Companion's chat reply, used only when
// the LLM call fails (same paid-account billing wall as above) -- several
// varied, non-clinical phrasings per emotion so a conversation doesn't feel
// like it's hitting the same canned line every turn. Keeps the same safety
// constraints as COMPANION_SYSTEM_PROMPT: no diagnosis, no invented hotline
// numbers, crisis messages point toward the in-app psychologist connection.
const COMPANION_CRISIS_REPLIES = [
  "I hear how much pain you're in right now, and I don't want you to go through this alone. Connecting with a licensed psychologist through OpenUp can give you real support -- would you like help doing that?",
  "What you're feeling sounds really heavy, and it matters. You deserve support beyond just this chat -- I can help connect you with a licensed psychologist right now, if you're open to it.",
  "Thank you for telling me this -- that takes courage. I think talking to a licensed psychologist could really help you through this moment. I can help connect you with one.",
];

// Checked before the generic Ekman emotion buckets below -- distinguishes common
// situations that classifyEmotionLocally would otherwise flatten into one "sadness"
// bucket (heartbreak, grief, and loneliness all contain words like "miss"/"alone"/
// "hurt"), so this fallback doesn't give the exact same reply to a breakup as to a
// bad day. None of these default to a breathing exercise -- only "overwhelmed" does.
const SITUATION_LEXICON = {
  heartbreak: ['boyfriend', 'girlfriend', 'ex ', 'breakup', 'broke up', 'break up', 'heartbroken', "doesn't love me", 'no longer loves me', 'cheated', 'left me'],
  grief: ['passed away', 'died', 'death', 'funeral', 'miss my', 'lost my', 'grieving'],
  loneliness: ['lonely', 'no friends', 'all alone', 'nobody cares', 'no one understands', 'mingaw'],
  family: ['my parents', 'my mom', 'my dad', 'my family', 'my sibling', 'my brother', 'my sister'],
  academic: ['exam', 'grades', 'school', 'thesis', 'failing', 'deadline', 'professor'],
  financial: ['money', 'rent', 'debt', 'bills', 'financial', 'cant afford', "can't afford", 'walay kwarta'],
  exhaustion: ['exhausted', 'burnt out', 'burned out', 'tired of everything', 'so tired', 'drained'],
  overwhelmed: ['panic', 'panicking', 'overwhelmed', 'racing thoughts', "can't breathe", 'cant breathe'],
};

const COMPANION_SITUATION_REPLIES = {
  heartbreak: [
    "That sounds like a really painful thing to be carrying -- a relationship ending like that can hurt in a way that's hard to put into words. What's weighing on you most about it right now?",
    "I'm sorry you're going through this. That kind of hurt is real, and it doesn't mean anything about your worth. Do you want to talk about what happened?",
  ],
  grief: [
    "I'm so sorry for your loss. Missing someone like that is a real kind of pain, and there's no timeline for it. Would you like to share a memory of them?",
    "That sounds like a deep loss to carry. It's okay to let yourself feel it. What do you miss most about them?",
  ],
  loneliness: [
    "Feeling that alone is really hard, even when there are people around. I'm glad you're sharing this instead of sitting with it by yourself. What does that loneliness feel like for you lately?",
    "That sounds isolating, and I'm sorry you're feeling that way. You're not as alone in this as it feels right now -- what's been making it feel this way?",
  ],
  family: [
    "Family stuff can sit really heavy, especially when it's ongoing. What's been happening?",
    "That sounds like a tough dynamic to be in the middle of. Do you want to walk me through what's going on?",
  ],
  academic: [
    "That kind of pressure can feel relentless. What part of it feels the most urgent right now?",
    "School stress like that is genuinely a lot to carry. What would feel most helpful to talk through -- the workload itself, or how you're feeling about it?",
  ],
  financial: [
    "Money stress is exhausting in a way that follows you everywhere. What's the most pressing part of it right now?",
    "That's a heavy thing to be dealing with. Is there a specific part of it you want to think through together?",
  ],
  exhaustion: [
    "Being tired of everything, all at once, is its own kind of heavy. You don't have to have a plan right now -- what's been draining you the most?",
    "That sounds like real burnout, not just a bad day. What would it look like to get even a little bit of that weight off you?",
  ],
  overwhelmed: [
    "That sounds like a lot to be feeling all at once. Would it help to slow your breathing down together right now -- in for 4, hold for 4, out for 4?",
  ],
};

const COMPANION_EMOTION_REPLIES = {
  sadness: [
    "That sounds really heavy to carry. It's okay to feel this way -- do you want to tell me a bit more about what's been going on?",
    "I'm sorry you're feeling this way. Sometimes just naming it helps a little. What's been weighing on you most?",
  ],
  fear: [
    "It sounds like something's been making you feel uneasy or anxious. What's the part that worries you the most?",
    "That uncertainty sounds really uncomfortable to sit with. Do you want to talk through what's behind it?",
  ],
  anger: [
    "It sounds like you're dealing with real frustration right now, and that's valid. What happened?",
    "That frustration makes sense given what you're describing. Do you want to talk through what triggered it?",
  ],
  disgust: [
    "That sounds like something that's been sitting heavy and uncomfortable with you. Want to tell me more?",
  ],
  joy: [
    "It's really good to hear some lightness in what you shared. What's been going well for you?",
    "I'm glad to hear that. What's contributed to feeling this way?",
  ],
  surprise: [
    "That sounds like it caught you off guard. How are you feeling about it now?",
  ],
  neutral: [
    "I'm here with you. Can you tell me a bit more about what's going on?",
    "Thanks for sharing that with me. What's been on your mind today?",
  ],
};

function detectSituationLocally(message) {
  const text = ` ${(message || '').toLowerCase()} `;
  const match = Object.entries(SITUATION_LEXICON).find(([, phrases]) => phrases.some((p) => text.includes(` ${p} `) || text.includes(p)));
  return match ? match[0] : null;
}

function generateTemplatedCompanionReply(message, isCrisis) {
  if (isCrisis) {
    const pool = COMPANION_CRISIS_REPLIES;
    return pool[Math.floor(Math.random() * pool.length)];
  }
  const situation = detectSituationLocally(message);
  const pool = situation
    ? COMPANION_SITUATION_REPLIES[situation]
    : (COMPANION_EMOTION_REPLIES[classifyEmotionLocally(message).label] || COMPANION_EMOTION_REPLIES.neutral);
  return pool[Math.floor(Math.random() * pool.length)];
}

// Exact-phrase check against the admin-editable list -- fast, deterministic,
// and still catches known high-risk phrases even if the LLM call below is
// down. Kept as its own function since it's the only check that works offline.
async function detectCrisisRiskByKeyword(transcript) {
  const phrases = await getCrisisPhrases();
  const lower = transcript.toLowerCase();
  return phrases.some((phrase) => lower.includes(phrase));
}

// A phrase list alone misses anything paraphrased or indirect -- "i dont want to
// live anymore" and "everyone would be better off if i just disappeared" both slip
// past every phrase in Crisis_Escalation_Rule, even though they're clearly crisis
// language a human would catch immediately. This asks the same model already
// generating replies to classify the message directly, as a semantic backstop.
// Best-effort: if the call fails, this just contributes nothing -- the keyword
// check in detectCrisisRisk below still stands on its own either way.
// Runs on the larger model first so it doesn't compete with the companion's
// replies for the same per-minute limit; if that model is at its limit, the
// other one is used, so a busy minute never silently skips the safety check.
async function detectCrisisRiskByLLM(transcript) {
  for (const model of ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']) {
    const result = await detectCrisisRiskWithModel(transcript, model);
    if (result !== 'rate_limited') return result;
  }
  return false;
}

async function detectCrisisRiskWithModel(transcript, model) {
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'system',
            content: 'You classify a single message for crisis risk: self-harm, suicidal thoughts or ideation (including indirect expressions like wanting to disappear or not wanting to be here), abuse, or being in immediate danger. Reply with exactly one word: YES or NO. Nothing else.',
          },
          { role: 'user', content: transcript },
        ],
        max_tokens: 300,
        temperature: 0,
      }),
    });
    if (res.status === 429) return 'rate_limited';
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content?.trim().toUpperCase() || '';
    return text.startsWith('YES');
  } catch {
    return false;
  }
}

// For a message already flagged as a crisis: is the danger IMMEDIATE (intent,
// plan, means or a time frame, harm happening now, or about to hurt someone
// else)? 'critical' -> urgent options at once (and automatic trusted-person
// alerts if the resident set them up); otherwise 'concern'. Ordinary low mood
// never gets here (it isn't flagged as a crisis in the first place).
const IMMEDIATE_DANGER_RE = new RegExp([
  'kill (my ?self|me)', 'end (it|my life) (all )?(tonight|today|now)', '(going|about|plan(ning)?) to (kill|hurt|end)', 'suicide (plan|note)',
  'i have (the )?(pills|a knife|a rope|a gun)', 'took (all )?(the |my )?(pills|meds)', 'overdos', 'jump(ing)? off', 'hang(ing)? myself', 'cut(ting)? (my|my ?self) (deep|tonight|now)',
  '(kill|hurt|stab|shoot) (him|her|them|someone|my )', 'in danger (right )?now', 'he is (hitting|beating) me', 'she is (hitting|beating) me',
  'magpapakamatay', 'magpakamatay na (ako|ko)', 'papatayin ko', 'tatalon ako', 'iinumin ko (lahat|ang gamot)', 'ngayon(g)? gabi.*(mamatay|magpakamatay)',
  'maghikog (na )?ko', 'patyon nako', 'patyon ko (siya|sila)', 'mo ambak ko', 'imnon nako (tanan|ang tambal)',
].join('|'), 'i');
async function classifyCrisisLevel(message) {
  if (IMMEDIATE_DANGER_RE.test(message)) return 'critical';
  if (!process.env.GROQ_API_KEY) return 'concern';
  try {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: process.env.GROQ_CLASSIFIER_MODEL || 'llama-3.1-8b-instant',
        messages: [
          { role: 'system', content: 'A message (English, Tagalog or Bisaya) was flagged for crisis risk. Decide if the danger is IMMEDIATE: the person states intent, a plan, access to means or a time frame to hurt or kill themselves, has already taken action, harm is happening to them right now, or they are about to hurt someone else. Reply with exactly one word: IMMEDIATE or CONCERN.' },
          { role: 'user', content: String(message).slice(0, 2000) },
        ],
        max_tokens: 5, temperature: 0,
      }),
    });
    const d = await r.json();
    return /IMMEDIATE/i.test(d?.choices?.[0]?.message?.content || '') ? 'critical' : 'concern';
  } catch { return 'concern'; }
}

async function detectCrisisRisk(transcript) {
  const [byKeyword, byLLM] = await Promise.all([
    detectCrisisRiskByKeyword(transcript),
    detectCrisisRiskByLLM(transcript),
  ]);
  return byKeyword || byLLM;
}

// AI Crisis Management / "Configure Escalation Rules" -- the admin-editable
// crisis-detection keyword list detectCrisisRisk() actually reads from.
app.get('/admin/escalation-rules', requireAuth, requireRole('admin'), async (req, res) => {
  const { data, error } = await supabase.from('Crisis_Escalation_Rule').select('*').order('phrase', { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.post('/admin/escalation-rules', requireAuth, requireRole('admin'), async (req, res) => {
  const { phrase } = req.body;
  if (!phrase || !phrase.trim()) return res.status(400).json({ error: 'phrase is required' });

  const { data, error } = await supabase
    .from('Crisis_Escalation_Rule')
    .insert([{ phrase: phrase.trim().toLowerCase() }])
    .select();

  if (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'This phrase is already in the list' });
    return res.status(500).json({ error: error.message });
  }
  crisisPhrasesCache.loadedAt = 0; // force a refresh on the next check
  res.status(201).json(data[0]);
});

app.delete('/admin/escalation-rules/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const { error } = await supabase.from('Crisis_Escalation_Rule').delete().eq('rule_id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  crisisPhrasesCache.loadedAt = 0;
  res.json({ deleted: true });
});

// Emergency contacts: platform-wide hotlines plus each barangay's own, managed
// by the Barangay Admin and verified by the Super Admin -- see emergencyContacts.js.
const emergencyContacts = require('./emergencyContacts').createEmergencyContacts({
  supabase, app, io, requireAuth, requireRole, writeAudit,
  sendNotifications: (rows) => sendNotifications(rows),
});

const JOURNAL_EMOTIONS = [
  'sadness', 'anxiety', 'fear', 'anger', 'frustration', 'loneliness', 'grief',
  'stress', 'happiness', 'relief', 'hope', 'confusion', 'emotional exhaustion',
];

function stripJsonFences(text) {
  return (text || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
}

// A loose, defensive pass over whatever the model returned -- never trust shape,
// types, or length from an LLM response directly. Anything not recognized or not
// actually supported by the transcript (per the prompt's own instruction) comes
// back null/empty rather than a guess.
function sanitizeJournalAnalysis(parsed) {
  const allowed = new Set(JOURNAL_EMOTIONS);
  const primary = allowed.has((parsed.primary_emotion || '').toLowerCase()) ? parsed.primary_emotion.toLowerCase() : null;
  const secondary = Array.isArray(parsed.secondary_emotions)
    ? parsed.secondary_emotions.filter((e) => allowed.has((e || '').toLowerCase())).slice(0, 2)
    : [];
  const intensity = ['mild', 'moderate', 'intense'].includes((parsed.intensity || '').toLowerCase())
    ? parsed.intensity.toLowerCase()
    : null;
  const recommendations = Array.isArray(parsed.recommendations)
    ? parsed.recommendations
      .slice(0, 4)
      .map((r, i) => ({
        id: i,
        title: String(r?.title || '').slice(0, 100),
        explanation: String(r?.explanation || '').slice(0, 400),
        why_it_helps: String(r?.why_it_helps || '').slice(0, 400),
        how_to: String(r?.how_to || '').slice(0, 400),
        completed: false,
      }))
      .filter((r) => r.title)
    : [];

  return {
    title: parsed.title ? String(parsed.title).slice(0, 80) : null,
    primary_emotion: primary,
    secondary_emotions: secondary,
    emotional_intensity: intensity,
    emotional_summary: parsed.emotional_summary ? String(parsed.emotional_summary).slice(0, 800) : null,
    understanding_text: parsed.understanding ? String(parsed.understanding).slice(0, 800) : null,
    key_concerns: Array.isArray(parsed.key_concerns) ? parsed.key_concerns.filter(Boolean).map(String).slice(0, 4) : [],
    emotional_insights: Array.isArray(parsed.emotional_insights) ? parsed.emotional_insights.filter(Boolean).map(String).slice(0, 3) : [],
    reflection_question: parsed.reflection_question ? String(parsed.reflection_question).slice(0, 300) : null,
    positive_signs: parsed.positive_signs ? String(parsed.positive_signs).slice(0, 300) : null,
    recommendations,
  };
}

// Replaces the old generateLLMReflection (a bare 2-sentence summary that was
// never even saved) with a single structured-JSON call covering the full AI
// Reflection: emotional summary, why they might feel this way, key concerns
// actually mentioned, deeper insights, a reflection question, and a dynamic
// recommendation set generated from THIS transcript -- not a static lookup
// table keyed by one of 7 emotion buckets.
// Progressive, personalized recommendations (server/recommendations.js).
const recEngine = require('./recommendations').createRecommendationEngine({ supabase, detectLanguage, callModel: callCompanionModel });

async function generateJournalAnalysis(transcript, isCrisis, context = { history: [], helped: [], signals: [], distress_count: 0 }) {
  const prompt = `You are an AI assistant inside a mental wellness app. Analyze this personal voice journal entry and respond with ONLY a single valid JSON object -- no markdown, no code fences, no text before or after it, no asterisks or other markdown inside any string value. Use this exact shape:

{
  "title": a short 3-6 word descriptive title for this entry,
  "primary_emotion": one of ${JSON.stringify(JOURNAL_EMOTIONS)}, or null if the transcript genuinely doesn't give enough to tell -- never force a classification,
  "secondary_emotions": array of 0-2 strings from that same list,
  "intensity": one of "mild", "moderate", "intense", or null,
  "emotional_summary": 2-3 sentences interpreting (not repeating) the user's overall emotional state in natural language,
  "understanding": 2-3 sentences explaining WHY they might feel this way, grounded only in what they actually said -- no invented assumptions,
  "key_concerns": array of 0-4 short strings naming concrete issues actually mentioned (e.g. "Financial worries", "Family responsibilities") -- empty array if none are clearly present,
  "emotional_insights": array of 1-3 short sentences using tentative language like "Your words suggest..." or "It sounds like...",
  "reflection_question": one single open-ended question specific to what they said,
  "positive_signs": a short string noting any resilience, hope, or positive emotion actually present, or null if none,
  "recommendations": array of 2-4 objects, each {"title": short action title, "explanation": what to do, "why_it_helps": why this specifically helps given THEIR situation, "how_to": a simple realistic step}
}

${recEngine.promptAddon(context, isCrisis, transcript)}
Never diagnose. Everyday feeling words (sad, anxious, afraid, angry) are fine, but never use a clinical/diagnostic label as if it were a conclusion about the person -- no "depression", "PTSD", "disorder", "clinically anxious", or similar, even phrased tentatively ("may have depression" is still a diagnosis). Describe only what their actual words express. Never state an emotional interpretation as a fact; every summary, insight, and concern is a possible interpretation, not a certainty.

Journal entry: "${transcript.replace(/"/g, "'")}"`;

  // Same model helper as the AI Companion: switches to the second model when
  // the first is at its per-minute limit, instead of failing the analysis.
  const { res, data } = await callCompanionModel({
    messages: [{ role: 'user', content: prompt }],
    // gpt-oss's reasoning chain can run long before it starts the JSON; low
    // reasoning effort plus generous headroom avoids a truncated reply.
    max_tokens: 4500,
    reasoning_effort: 'low',
  });
  const raw = data?.choices?.[0]?.message?.content;
  if (!res.ok || !raw) throw new Error('Journal analysis unavailable');

  const parsed = JSON.parse(stripJsonFences(raw));
  return { analysis: sanitizeJournalAnalysis(parsed), raw: parsed };
}

// Analysis + support level for one entry. The AI result (or the offline
// fallback) is finalized on the server: Level 3 only for an explicit safety
// statement, Level 2 for a recurring/worsening pattern, otherwise self-care.
async function analyzeJournalEntry(transcript, isCrisis, userId, journalId = null) {
  let context;
  try { context = await recEngine.buildContext(userId, journalId); } catch { context = { history: [], helped: [], signals: [], distress_count: 0, pattern: false }; }
  let analysis;
  let raw = {};
  try {
    ({ analysis, raw } = await generateJournalAnalysis(transcript, isCrisis, context));
  } catch {
    analysis = generateFallbackJournalAnalysis(transcript, isCrisis);
  }
  const explicitKeyword = await detectCrisisRiskByKeyword(transcript).catch(() => false);
  return { ...analysis, ...recEngine.finalize(raw, analysis, { isCrisis, explicitKeyword, context, transcript }) };
}
async function supportFields(analysis) {
  return (await recEngine.hasSupportColumns())
    ? { support_level: analysis.support_level, support_message: analysis.support_message, feeling_phrase: analysis.feeling_phrase }
    : {};
}

// Last-resort fallback if the LLM call itself fails -- reuses the same local
// situation/emotion detection as the AI Crisis Companion's fallback so even this
// degraded path doesn't collapse heartbreak, grief, and loneliness into one
// generic "sadness" response, and doesn't default to a breathing exercise.
const JOURNAL_FALLBACK_RECOMMENDATIONS = {
  heartbreak: [
    { title: 'Let yourself feel it without judgment', explanation: 'Give the hurt room instead of pushing it down.', why_it_helps: 'Suppressing a breakup\'s pain tends to make it resurface later, often harder to deal with.', how_to: 'Set aside a few quiet minutes today to just sit with how you feel, even if it\'s uncomfortable.' },
    { title: 'Talk to someone who knows you', explanation: 'Share what happened with a trusted friend or family member.', why_it_helps: 'Heartbreak feels heavier when carried alone -- being heard can lighten it.', how_to: 'Reach out to one person today, even just to say "can we talk."' },
  ],
  grief: [
    { title: 'Write down a memory of them', explanation: 'Put into words one moment with them that stays with you.', why_it_helps: 'Grief often needs expression, not resolution -- memories keep the connection alive.', how_to: 'Open a notes app or journal and write for five minutes about one memory, no pressure to finish.' },
    { title: 'Let yourself grieve without a timeline', explanation: 'There\'s no "right" pace for missing someone.', why_it_helps: 'Expecting yourself to "move on" by a certain point usually adds guilt on top of grief.', how_to: 'When the feeling comes up today, let it pass through instead of fighting it.' },
  ],
  loneliness: [
    { title: 'Reach out to one person today', explanation: 'A short message to someone you trust, even just to check in.', why_it_helps: 'Loneliness often grows in silence -- a small bit of real contact can interrupt that.', how_to: 'Send one text today: "thinking of you, how are you doing?"' },
  ],
  family: [
    { title: 'Name what you actually need from them', explanation: 'Get clear with yourself on what outcome you want from this family situation.', why_it_helps: 'Family conflict feels more manageable once you know what you\'re actually hoping for.', how_to: 'Write down one sentence: "what I need right now is ___."' },
  ],
  academic: [
    { title: 'Pick the single most urgent task', explanation: 'Out of everything on your plate, name the one thing due soonest.', why_it_helps: 'A pile of academic work feels less overwhelming once it\'s one task, not everything at once.', how_to: 'Write down just that one task and the next 20-minute step toward it.' },
  ],
  financial: [
    { title: 'Break the money worry into one concrete number', explanation: 'Identify the specific amount or bill that\'s weighing on you most.', why_it_helps: 'Financial stress often feels bigger as a vague fear than as an actual number you can plan around.', how_to: 'Write down the one bill or cost that\'s most urgent, and one possible next step for it.' },
  ],
  exhaustion: [
    { title: 'Protect one small window of rest', explanation: 'Find even 20-30 minutes today with no obligations in it.', why_it_helps: 'Burnout builds when rest keeps getting deferred -- small real breaks add up.', how_to: 'Block out a specific time today and treat it as non-negotiable, even if it\'s short.' },
  ],
  overwhelmed: [
    { title: 'Slow your breathing for a minute', explanation: 'A brief grounding breath -- in for 4, hold for 4, out for 4.', why_it_helps: 'When everything feels like too much at once, slowing your breathing can bring your body out of panic mode.', how_to: 'Try it right now, a few times in a row, before doing anything else.' },
  ],
};

function generateFallbackJournalAnalysis(transcript, isCrisis) {
  const { label: emotion } = classifyEmotionLocally(transcript);
  const situation = detectSituationLocally(transcript);
  const summary = emotionReflections[emotion.toLowerCase()] || emotionReflections.neutral;
  const recommendations = (situation ? JOURNAL_FALLBACK_RECOMMENDATIONS[situation] : null) || [
    { title: 'Name what\'s actually on your mind', explanation: 'Put a specific word or sentence to what you\'re feeling right now.', why_it_helps: 'Naming a feeling precisely tends to make it easier to sit with than a vague sense of unease.', how_to: 'Finish this sentence for yourself: "what I\'m really feeling is ___."' },
  ];
  return {
    title: null,
    primary_emotion: JOURNAL_EMOTIONS.includes(emotion) ? emotion : null,
    secondary_emotions: [],
    emotional_intensity: isCrisis ? 'intense' : null,
    emotional_summary: summary,
    understanding_text: null,
    key_concerns: [],
    emotional_insights: [],
    reflection_question: null,
    positive_signs: null,
    recommendations: recommendations.map((r, i) => ({ ...r, id: i, completed: false })),
  };
}

// POST /voice-journal — audio upload (+ client-transcribed text) → emotion analysis → crisis check → save
app.post('/voice-journal', requireAuth, upload.single('audio'), async (req, res) => {
  const { duration_seconds, transcript } = req.body;
  const userId = req.user.user_id;
  const audioFile = req.file;

  if (!audioFile) {
    return res.status(400).json({ error: 'an audio file is required' });
  }
  if (!transcript || !transcript.trim()) {
    return res.status(400).json({ error: 'transcript is required' });
  }

  try {
    // Transcription happens client-side now (the browser's own Web Speech API,
    // see VoiceJournal.jsx) -- HuggingFace's hosted Whisper model sits behind a
    // paid Inference Providers account, and the browser's built-in recognizer
    // costs nothing. The resident can also edit the transcript before saving,
    // which a server-side model never allowed anyway.
    //
    // Step 1: Crisis check first (deterministic + semantic backstop -- never left
    // to a single pass) so the analysis call below knows whether to treat this
    // as a crisis entry.
    const isCrisis = await detectCrisisRisk(transcript);

    // Step 2: the full structured AI Reflection -- emotional summary, why they
    // might feel this way, key concerns actually mentioned, insights, a
    // reflection question, and recommendations generated from THIS transcript.
    const analysis = await analyzeJournalEntry(transcript, isCrisis, userId);
    // classifyEmotionLocally still backs content_indicators (used elsewhere, e.g.
    // Daily Insights' keyword correlation) and is the fallback when the AI
    // declined to classify an emotion at all.
    const { label: localEmotion, indicators: contentIndicators } = classifyEmotionLocally(transcript);
    const primaryEmotion = analysis.primary_emotion || localEmotion;

    // Step 3: Upload the audio to storage now that the user has confirmed they want to keep it
    const audioPath = `${userId}/${Date.now()}.webm`;
    const { error: uploadError } = await supabase.storage
      .from('voice-journal-audio')
      .upload(audioPath, audioFile.buffer, { contentType: 'audio/webm' });

    if (uploadError) {
      return res.status(500).json({ error: uploadError.message });
    }

    // Step 4: Save everything to Supabase -- the full analysis and recommendation
    // set are persisted on the row itself (not just returned), so reopening this
    // entry later from Journal History shows the same thing, not just a bare emotion label.
    const { data, error } = await supabase
      .from('Voice_Journal')
      .insert([{
        user_id: userId,
        transcript,
        title: analysis.title,
        emotion_result: primaryEmotion,
        content_indicators: contentIndicators,
        secondary_emotions: analysis.secondary_emotions,
        emotional_intensity: analysis.emotional_intensity,
        emotional_summary: analysis.emotional_summary,
        understanding_text: analysis.understanding_text,
        key_concerns: analysis.key_concerns,
        emotional_insights: analysis.emotional_insights,
        reflection_question: analysis.reflection_question,
        positive_signs: analysis.positive_signs,
        recommendations: analysis.recommendations,
        ...(await supportFields(analysis)),
        risk_flag: isCrisis,
        audio_path: audioPath,
        duration_seconds: duration_seconds ? Number(duration_seconds) : null,
      }])
      .select();

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    // Step 5: a flagged crisis entry actually escalates now instead of just sitting in
    // the DB as a flag nobody acts on — same match-or-queue path the AI Crisis
    // Companion uses. Best-effort: the journal entry is already saved either way, so a
    // failure here shouldn't fail the whole request. This escalation happens on every
    // flagged entry regardless of pattern -- a single crisis-language entry still gets
    // real help queued immediately, that's a safety behavior, not a UI nag.
    let crisisEscalation = null;
    if (isCrisis) {
      try {
        crisisEscalation = await escalateCrisis(userId);
      } catch (escalationErr) {
        crisisEscalation = { error: escalationErr.message };
      }
    }

    // The intrusive "severe emotional distress" popup, separately, is reserved for a
    // repeated pattern -- 3+ flagged entries within the last 7 days -- rather than
    // firing on every single flagged entry.
    let showCrisisModal = false;
    if (isCrisis) {
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const { count, error: countError } = await supabase
        .from('Voice_Journal')
        .select('journal_id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .eq('risk_flag', true)
        .gte('created_at', sevenDaysAgo);
      if (!countError) showCrisisModal = (count || 0) >= 3;
    }

    res.status(201).json({
      ...data[0],
      crisis_escalation: crisisEscalation,
      show_crisis_modal: showCrisisModal,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Scoped to the caller's own entries regardless of what :userId says -- the
// frontend still calls this with its own id in the URL, but ownership is the
// JWT's, never the path param, so nobody can read another resident's journal
// by changing the number in the URL.
app.get('/voice-journal/user/:userId', requireAuth, async (req, res) => {
  const { data, error } = await supabase
    .from('Voice_Journal')
    .select('*')
    .eq('user_id', req.user.user_id)
    .order('created_at', { ascending: false });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// PATCH /voice-journal/:id — edit the title and/or transcript of one of the
// caller's own entries. Pass regenerate: true alongside a transcript change to
// recompute the AI analysis + recommendations for the new wording (kept as an
// explicit opt-in, not automatic, since re-running it costs an AI call and the
// resident might just be fixing a typo).
app.patch('/voice-journal/:id', requireAuth, async (req, res) => {
  const { title, transcript, regenerate } = req.body;

  const { data: existing, error: findError } = await supabase
    .from('Voice_Journal')
    .select('*')
    .eq('journal_id', req.params.id)
    .eq('user_id', req.user.user_id)
    .maybeSingle();
  if (findError) return res.status(500).json({ error: findError.message });
  if (!existing) return res.status(404).json({ error: 'Journal entry not found' });

  const updates = { updated_at: new Date().toISOString() };
  if (title !== undefined) updates.title = title ? String(title).slice(0, 80) : null;

  if (transcript !== undefined && transcript.trim() && transcript !== existing.transcript) {
    updates.transcript = transcript;

    if (regenerate) {
      const isCrisis = await detectCrisisRisk(transcript);
      const analysis = await analyzeJournalEntry(transcript, isCrisis, req.user.user_id, existing.journal_id);
      const { label: localEmotion, indicators: contentIndicators } = classifyEmotionLocally(transcript);

      Object.assign(updates, {
        emotion_result: analysis.primary_emotion || localEmotion,
        content_indicators: contentIndicators,
        secondary_emotions: analysis.secondary_emotions,
        emotional_intensity: analysis.emotional_intensity,
        emotional_summary: analysis.emotional_summary,
        understanding_text: analysis.understanding_text,
        key_concerns: analysis.key_concerns,
        emotional_insights: analysis.emotional_insights,
        reflection_question: analysis.reflection_question,
        positive_signs: analysis.positive_signs,
        recommendations: analysis.recommendations,
        ...(await supportFields(analysis)),
        risk_flag: isCrisis,
        title: title !== undefined ? updates.title : (analysis.title || existing.title),
      });
      // Editing an old entry's wording never re-triggers crisis escalation/booking --
      // that only happens once, at the moment the entry was first recorded.
    }
  }

  const { data, error } = await supabase.from('Voice_Journal').update(updates).eq('journal_id', req.params.id).select();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data[0]);
});

// PATCH /voice-journal/:id/recommendations/:index — toggle one recommendation's
// completed flag within the entry's own stored recommendations array.
app.patch('/voice-journal/:id/recommendations/:index', requireAuth, async (req, res) => {
  // status: 'todo' | 'done' | 'saved' (older clients send completed: true/false)
  const status = ['todo', 'done', 'saved'].includes(req.body?.status) ? req.body.status : (req.body?.completed ? 'done' : 'todo');
  const index = Number(req.params.index);

  const { data: existing, error: findError } = await supabase
    .from('Voice_Journal')
    .select('recommendations')
    .eq('journal_id', req.params.id)
    .eq('user_id', req.user.user_id)
    .maybeSingle();
  if (findError) return res.status(500).json({ error: findError.message });
  if (!existing) return res.status(404).json({ error: 'Journal entry not found' });

  const recommendations = Array.isArray(existing.recommendations) ? [...existing.recommendations] : [];
  if (!recommendations[index]) return res.status(404).json({ error: 'Recommendation not found' });
  const now = new Date().toISOString();
  recommendations[index] = {
    ...recommendations[index], status, completed: status === 'done',
    done_at: status === 'done' ? (recommendations[index].done_at || now) : null,
    saved_at: status === 'saved' ? now : null,
  };

  const { data, error } = await supabase
    .from('Voice_Journal')
    .update({ recommendations })
    .eq('journal_id', req.params.id)
    .select('recommendations');
  if (error) return res.status(500).json({ error: error.message });
  res.json(data[0]);
});

// POST /voice-journal/:id/recommendations/:index/alternative -- "Try another":
// replaces a not-yet-done suggestion with a different activity.
app.post('/voice-journal/:id/recommendations/:index/alternative', requireAuth, async (req, res) => {
  const index = Number(req.params.index);
  const { data: entry } = await supabase.from('Voice_Journal').select('*').eq('journal_id', req.params.id).eq('user_id', req.user.user_id).maybeSingle();
  if (!entry) return res.status(404).json({ error: 'Journal entry not found' });
  const recommendations = Array.isArray(entry.recommendations) ? [...entry.recommendations] : [];
  const current = recommendations[index];
  if (!current) return res.status(404).json({ error: 'Recommendation not found' });
  if (current.status === 'done' || current.completed) return res.status(409).json({ error: 'This one is already done.' });
  if (current.kind === 'safety' || current.kind === 'professional') return res.status(409).json({ error: 'Support options stay available.' });
  const next = await recEngine.alternative(entry, index, req.user.user_id);
  if (!next) return res.status(503).json({ error: 'No other suggestion right now. Please try again later.' });
  recommendations[index] = { ...next, id: index, status: 'todo', completed: false, replaced: [...(current.replaced || []), current.title].slice(-5) };
  const { data, error } = await supabase.from('Voice_Journal').update({ recommendations }).eq('journal_id', entry.journal_id).select('recommendations');
  if (error) return res.status(500).json({ error: 'Could not save the new suggestion.' });
  res.json(data[0]);
});

// GET /voice-journal-recommendations/overview -- the resident's saved and
// completed activities across their own entries.
app.get('/voice-journal-recommendations/overview', requireAuth, requireRole('resident'), async (req, res) => {
  const { data, error } = await supabase.from('Voice_Journal').select('journal_id, created_at, title, recommendations')
    .eq('user_id', req.user.user_id).order('created_at', { ascending: false }).limit(60);
  if (error) return res.status(500).json({ error: 'Could not load your activities.' });
  const saved = [];
  const done = [];
  for (const j of data) {
    (Array.isArray(j.recommendations) ? j.recommendations : []).forEach((r, i) => {
      const item = { journal_id: j.journal_id, index: i, entry_title: j.title, entry_date: j.created_at, title: r.title, explanation: r.explanation, how_to: r.how_to };
      if (r.status === 'saved') saved.push({ ...item, saved_at: r.saved_at });
      if (r.status === 'done' || r.completed) done.push({ ...item, done_at: r.done_at || null });
    });
  }
  done.sort((a, b) => String(b.done_at || b.entry_date).localeCompare(String(a.done_at || a.entry_date)));
  res.json({ saved, completed: done.slice(0, 30), completed_count: done.length });
});

// DELETE /voice-journal/:id — removes the entry (transcript, analysis, and
// recommendations all live on this one row) and its audio file from storage,
// scoped to the caller's own entries only.
// GET /voice-journal/:id/audio-url — a short-lived signed URL for the entry's
// own audio file (the storage bucket is private, so there's no plain public
// URL to hand back). Scoped to the caller's own entry.
app.get('/voice-journal/:id/audio-url', requireAuth, async (req, res) => {
  const { data: existing, error: findError } = await supabase
    .from('Voice_Journal')
    .select('audio_path')
    .eq('journal_id', req.params.id)
    .eq('user_id', req.user.user_id)
    .maybeSingle();
  if (findError) return res.status(500).json({ error: findError.message });
  if (!existing) return res.status(404).json({ error: 'Journal entry not found' });
  if (!existing.audio_path) return res.status(404).json({ error: 'No audio recording for this entry' });

  const { data, error } = await supabase.storage
    .from('voice-journal-audio')
    .createSignedUrl(existing.audio_path, 300);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ url: data.signedUrl });
});

app.delete('/voice-journal/:id', requireAuth, async (req, res) => {
  const { data: existing, error: findError } = await supabase
    .from('Voice_Journal')
    .select('audio_path')
    .eq('journal_id', req.params.id)
    .eq('user_id', req.user.user_id)
    .maybeSingle();
  if (findError) return res.status(500).json({ error: findError.message });
  if (!existing) return res.status(404).json({ error: 'Journal entry not found' });

  const { error } = await supabase.from('Voice_Journal').delete().eq('journal_id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });

  if (existing.audio_path) {
    try {
      await supabase.storage.from('voice-journal-audio').remove([existing.audio_path]);
    } catch {
      // best-effort cleanup -- the entry is already deleted either way
    }
  }

  res.json({ deleted: true });
});

// Shared by /crisis-match (AI Crisis Companion) and the Voice Journal's crisis-flag
// path: finds an available verified psychologist and instantly books an audio session
// (auto-confirmed, no waiting on accept), or queues the resident in Crisis_Requests if
// nobody's free right now. Returns the same shape both callers need.
async function escalateCrisis(userId) {
  // Best-effort, fire-and-forget: a notification failure must never block a
  // real crisis escalation. Covers both outcomes below.
  // The barangay hears about it through a risk alert + case (with its own
  // notification), raised once the crisis request or session is saved.
  const notifyLgu = async () => risk.raiseForResident(userId);

  const { data: available, error: findError } = await supabase
    .from('Psychologist')
    .select('psychologist_id, session_price')
    .eq('is_verified', true)
    .eq('is_available', true)
    .limit(1);

  if (findError) throw findError;

  if (!available || available.length === 0) {
    const { data: queued, error: queueError } = await supabase
      .from('Crisis_Requests')
      .insert([{ user_id: userId, status: 'queued' }])
      .select();

    if (queueError) throw queueError;
    notifyLgu('Resident needs follow-up', () => 'A resident in your barangay is waiting for an available psychologist. Open Residents for details.');
    return { matched: false, queued: queued[0] };
  }

  const psychologistId = available[0].psychologist_id;

  const { data, error } = await supabase.rpc('create_booking_transaction', {
    p_resident_id: userId,
    p_psychologist_id: psychologistId,
    p_schedule: new Date().toISOString(),
    p_session_type: 'crisis',
    p_auto_confirm: true,
  });

  if (error) throw error;

  await supabase.from('Psychologist').update({ is_available: false }).eq('psychologist_id', psychologistId);
  notifyLgu('Resident connected to support', () => 'A resident in your barangay was connected with a psychologist. Open Residents for details.');

  return { matched: true, booking: data.booking };
}

app.post('/crisis-match', requireAuth, requireRole('resident'), ownRecordsOnly('body'), async (req, res) => {
  const { user_id } = req.body;
  if (!user_id) return res.status(400).json({ error: 'user_id is required' });

  try {
    res.json(await escalateCrisis(user_id));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Rewritten from scratch after the original version's one line -- "Offer a simple
// grounding or breathing exercise if it fits naturally" -- turned out to be exactly
// why every reply defaulted to breathing exercises: a single vague instruction with
// nothing else to anchor to, so the model reached for it constantly. This version
// instead tells it to actually listen, name the specific kind of situation it's
// hearing, vary its structure, and treat a breathing/grounding exercise as ONE
// possible tool among many -- not the default move.
const COMPANION_SYSTEM_PROMPT = `You are a warm, emotionally intelligent, non-clinical companion inside a mental wellness app called OpenUp for Cebu City residents. You are a compassionate listener first, not an advice machine.

Read each message for what it actually is: heartbreak and breakups, grief and loss, loneliness, family conflict, academic stress, financial difficulty, emotional exhaustion/burnout, everyday sadness, anxiety, anger, or something else entirely. Respond to THAT specific situation in your own words -- never a generic, one-size-fits-all reply.

How to respond:
- Acknowledge and reflect what they seem to be feeling before you suggest anything. Sometimes that's all a message needs -- it's okay to just listen and ask a gentle follow-up question instead of offering a solution.
- Vary your structure and length (anywhere from one short sentence to a few) -- don't fall into a predictable template every turn, and don't sound like a motivational-quote generator.
- Do NOT default to suggesting breathing exercises, grounding exercises, journaling, meditation, or "talk to a psychologist" -- only bring one of these up when it's genuinely and specifically relevant to what they just said (e.g. they describe panic or racing anxiety right now, or they directly ask for a calming technique).
- Look at your own earlier replies in this conversation (included below) and do not repeat the same suggestion or the same phrasing you already used -- if you already offered a breathing exercise, suggesting it again is a failure.
- When it fits, offer specific, practical, situation-relevant ideas (e.g. for heartbreak: processing the loss, not blaming themselves, what they need right now; for grief: letting them share memories; for academic/financial stress: breaking the problem down, who could realistically help) rather than generic wellness tips.
- Ask a real follow-up question when curiosity or clarity would help, instead of always wrapping up with one.

Boundaries:
- Never diagnose, never use clinical labels, never claim to be a licensed professional.
- You are a supportive companion, not a replacement for real relationships or professional care -- don't encourage the person to rely on you instead of real people, and don't present yourself as always available or as enough on your own.
- Gently point toward a licensed psychologist (via the app's in-app option) when it's truly warranted, not every single turn.
- Never invent or state specific phone numbers, hotline numbers, or emergency contact details under any circumstance — you do not actually know them; the app shows verified local crisis resources separately.
- If someone expresses thoughts of self-harm, suicide, abuse, or being in danger, treat it seriously and calmly: acknowledge the pain directly, do not minimize it, do not just suggest a breathing exercise, and clearly encourage connecting with a licensed psychologist through the app's in-app option right now (without listing phone numbers yourself).
- Match the language the person used (Bisaya, Filipino, or English) as best you can.
- This reply is shown as plain chat text, not rendered markdown: never use **asterisks**, #headers, tables or other markdown syntax (the only exception is in-app page links in the [Label](/path) form described below). If you give a short list of steps or options, put each one on its own line starting with a plain number like "1." or "- " followed by a space, never run them together in one paragraph.`;

const COMPANION_PREFERENCE_INSTRUCTIONS = {
  listen: 'Right now the person has specifically asked to just be listened to. Do not give advice, suggestions, exercises, or next steps unless they explicitly ask for one in this message -- just acknowledge and reflect what they\'re feeling, and it\'s okay to ask a gentle question instead.',
  advice: 'Right now the person has specifically asked for actual advice. After briefly acknowledging their feelings, give specific, practical, situation-relevant suggestions for what they could actually do -- not generic wellness tips.',
  understand: 'Right now the person wants help understanding their own feelings. Focus on asking gentle, curious questions that help them explore and name what they\'re feeling and why, rather than jumping to solutions.',
  calm: 'Right now the person has specifically asked for help calming down in this moment. It is appropriate here to guide them through a simple grounding or breathing technique, since this is exactly what they asked for.',
};

// Messages that may need the resident's records or app navigation (English,
// Filipino and Bisaya). Anything else is plain emotional conversation.
const ASSISTANT_TOPIC_RE = /appoint|sched|session|book|psycholog|doctor|\bdr\b|mood|emotion|summar|assess|result|journal|notif|message|inquir|repl(y|ied)|credit|group|resource|article|where|how (do|can) i|find|page|history|record|week|month|today|tomorrow|yesterday|check|karon|ugma|gahapon|semana|bulan|ngayon|bukas|kahapon|linggo|buwan|\basa\b|unsaon|saan|paano|naa ba|naa koy|may .*\bba\b|pila|ilan|i-check|tan-aw|tingn/i;

// The AI service limits tokens per minute for each model separately. Try the
// main model; if it is at its limit, use the larger sibling model; if both
// are, wait the few seconds the service asks for (up to 15s) and try once more.
const COMPANION_MODELS = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'];
async function callCompanionModel(body) {
  const call = async (model) => {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(25000),
      body: JSON.stringify({ ...body, model }),
    });
    return { res, data: await res.json().catch(() => ({})) };
  };
  let waitHint = 0;
  for (const model of COMPANION_MODELS) {
    const out = await call(model);
    if (out.res.status !== 429) return out;
    const hinted = Number(out.res.headers.get('retry-after')) || Number(String(out.data?.error?.message || '').match(/try again in ([\d.]+)s/)?.[1]) || 6;
    waitHint = waitHint ? Math.min(waitHint, hinted) : hinted;
  }
  if (waitHint > 15) return { res: { status: 429 }, data: {} };
  await new Promise((r) => setTimeout(r, Math.ceil(waitHint * 1000) + 300));
  for (const model of COMPANION_MODELS) {
    const out = await call(model);
    if (out.res.status !== 429) return out;
  }
  return { res: { status: 429 }, data: {} };
}

// ---------------------------------------------------------------------------
// Distress level for the AI Crisis Companion (panel recommendation).
//   none / mild / moderate / high / immediate
// An INDICATOR from the words used plus the resident's own recent check-ins and
// DASS-21 result (their own data, never anyone else's) -- not a diagnosis.
// "immediate" comes only from the existing crisis detection (critical risk).
// ---------------------------------------------------------------------------
const supportDirectory = require('./supportDirectory');
const DISTRESS_HIGH_RE = /can'?t (cope|take (it|this) anymore|go on|handle (it|this) anymore)|hopeless|worthless|panic attacks?|breaking down|falling apart|no reason to live|(so|very) (depressed|hopeless)|extremely (depressed|anxious|stressed|overwhelmed)|crying (every|all) (day|night)|di na (nako|ko|jud ko) kaya|dili na (nako|ko) kaya|wala nay paglaum|walay pulos (ko|ako)|kapoy na kaayo (ko )?(mabuhi|sa tanan)|hindi ko na kaya|wala na (akong )?pag-asa|sobrang (stress|lungkot|bigat|kaba)|grabe (na|kaayo) (ang )?(kabalaka|kasubo|stress|kaguol)/i;
const DISTRESS_MODERATE_RE = /stress(ed|ful)?|anxious|anxiety|depress(ed|ion|ing)?|overwhelm(ed|ing)?|panic|lonely|alone|sad(ness)?|can'?t sleep|insomnia|worr(y|ied)|nervous|scared|afraid|kabalaka|nabalaka|kaguol|naguol|kasubo|nasubo|mingaw|kahadlok|nahadlok|dili makatulog|di makatulog|lungkot|malungkot|nag-?aalala|kinakabahan|balisa|natatakot|hindi makatulog|pagod na pagod/i;
const DISTRESS_MILD_RE = /tired|exhausted|down|meh|frustrat|bored|upset|kapoy|gikapoy|pagod|medyo|badtrip|nainis|naiinis/i;
const SEVERE_DASS = new Set(['severe', 'extremely_severe']);

async function assessDistress(message, { userId, isResident, isCrisis, riskLevel }) {
  if (isCrisis) return { level: riskLevel === 'critical' ? 'immediate' : 'high', basis: ['crisis_check'] };
  let level = DISTRESS_HIGH_RE.test(message) ? 'high' : DISTRESS_MODERATE_RE.test(message) ? 'moderate' : DISTRESS_MILD_RE.test(message) ? 'mild' : 'none';
  const basis = level === 'none' ? [] : ['message'];
  if (!isResident || level === 'none') return { level, basis };
  // Their own recent records only: latest DASS-21 (45 days) and mood check-ins (7 days).
  try {
    const since45 = new Date(Date.now() - 45 * 86400000).toISOString();
    const since7 = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
    const [{ data: dass }, { data: moods }] = await Promise.all([
      supabase.from('Assessment_Result').select('depression_severity, anxiety_severity, stress_severity, safety_flag').eq('user_id', userId).gte('created_at', since45).order('created_at', { ascending: false }).limit(1),
      supabase.from('Mood_Entry').select('mood_level').eq('user_id', userId).gte('entry_date', since7),
    ]);
    const a = dass?.[0];
    const severe = a && (a.safety_flag || [a.depression_severity, a.anxiety_severity, a.stress_severity].some((x) => SEVERE_DASS.has(x)));
    const lowDays = (moods || []).filter((m) => Number(m.mood_level) <= 2).length;
    if (severe) basis.push('recent_assessment');
    if (lowDays >= 3) basis.push('recent_checkins');
    if (level === 'moderate' && severe) level = 'high';
    else if (level === 'mild' && (severe || lowDays >= 3)) level = 'moderate';
  } catch { /* the message alone still decides */ }
  return { level, basis };
}

const DISTRESS_GUIDANCE = {
  mild: 'Distress level: MILD. Validate the feeling warmly. Offer one or two simple, healthy coping ideas (slow breathing, a short walk or stretch, music, journaling, a grounding exercise) and ask one gentle follow-up question. Keep it light and short; do not list hotlines.',
  moderate: 'Distress level: MODERATE. Give more personal emotional support and one or two practical coping activities that fit what they said. Encourage them to talk to someone they trust. Mention that professional support is available if things feel heavier (a psychologist in OpenUp, or the Cebu support options shown below your reply). Do not diagnose.',
  high: 'Distress level: HIGH (signs of significant emotional distress from what they shared and/or their own recent check-ins). Start by acknowledging their feelings with compassion. Say gently that you noticed signs they are carrying a lot right now -- an observation, NOT a diagnosis (never say they have depression or an anxiety disorder). Offer one or two immediate, practical steps. Warmly encourage them to reach out to a trusted person or a qualified professional today. Tell them a short list of Cebu mental health support options is shown below your reply; you may name one or two of them from this list only, and never invent phone numbers, addresses, hours or services:\n{LIST}\nIf anything suggests they may be in danger, ask kindly and directly whether they feel safe right now. Do not overwhelm them with a long list in your text.',
  immediate: 'Distress level: POSSIBLE IMMEDIATE DANGER. Safety comes before everything else. Keep the reply short, calm and warm. Ask directly and compassionately whether they are safe right now and whether they have thought about hurting themselves. Urge them not to stay alone: contact a trusted person now, call 911 or the NCMH Crisis Hotline 1553 (free, 24/7), or go to the nearest hospital emergency room. Tell them Cebu crisis options (such as Tawag Paglaum – Centro Bisaya) are shown below your reply. Do NOT rely on breathing exercises, music or motivational lines. Say clearly that you are an AI and cannot provide emergency help or replace a mental health professional. Never claim that help has been contacted or a referral made unless the app says so.',
};
const DISTRESS_TO_RESOURCES = { moderate: 'moderate', high: 'high', immediate: 'immediate' };

app.post('/crisis-companion/chat', requireAuth, async (req, res) => {
  const { message, history, conversation_id, preference } = req.body;
  const userId = req.user.user_id;

  if (!message) return res.status(400).json({ error: 'message is required' });

  // Messages are sent to an AI service, so the user must have turned on the
  // AI Crisis Companion permission (asked the first time they open it).
  // Crisis hotlines and /crisis-match work without it.
  if (CONSENT_ROLES.has(req.user.role)) {
    const { data: consentRow } = await supabase.from('User_Consent').select('*').eq('user_id', userId).maybeSingle();
    const optional = optionalConsentsOf(consentRow);
    if (optional && !optional.ai_companion) {
      res.locals.consentBlocked = true;
      return res.status(403).json({ error: 'Please allow the AI Crisis Companion to process your messages first.', code: 'AI_CONSENT_REQUIRED' });
    }
  }

  const isCrisis = await detectCrisisRisk(message);
  const riskLevel = isCrisis ? await classifyCrisisLevel(message) : 'none';
  const distress = await assessDistress(String(message), { userId, isResident: req.user.role === 'resident', isCrisis, riskLevel });
  const replyLanguage = detectLanguage(String(message));

  // Feeds the AI Effectiveness Tracker's detection rate -- never the message
  // itself, just whether this turn tripped the check. Best-effort: a logging
  // failure shouldn't break the conversation.
  supabase.from('AI_Detection_Log').insert([{ user_id: userId, crisis_detected: isCrisis }]).then(() => {});

  // Daily AI message limit for residents by personal plan (Basic 25, Plus 200,
  // Premium unlimited). A message that looks like a crisis is NEVER limited.
  if (req.user.role === 'resident' && !isCrisis) {
    const plan = await residentSubs.entitlement(userId);
    const limit = (await residentSubs.getPlans())[plan].ai_daily;
    if (limit != null) {
      const used = await residentSubs.aiUsedToday(userId).catch(() => 0);
      if (used >= limit) {
        return res.status(429).json({
          code: 'AI_DAILY_LIMIT', plan, limit,
          error: `You have reached today’s ${limit} AI messages. They reset at midnight. If you are struggling right now, crisis help is always available.`,
        });
      }
    }
  }

  // `history` already ends with this same user message (the client appends it before sending),
  // so it's passed through as-is rather than appending `message` a second time. A wider
  // window than before (10 turns, not 6) so the model can actually see its own earlier
  // replies and avoid repeating a suggestion it already made this conversation.
  const recentHistory = (Array.isArray(history) ? history : []).slice(-12)
    .filter((h) => h && typeof h.content === 'string')
    .map((h) => ({
      role: h.role === 'user' ? 'user' : 'assistant',
      content: h.content.slice(0, 4000),
    }));

  // All framing lives in system-role messages up front, before any conversation turns --
  // the base prompt, then the person's chosen conversation mode (if any), then an extra
  // reinforcement on crisis turns (models weight instructions near generation time more
  // heavily, so this is on top of the crisis clause already in the base prompt, not instead of it).
  const systemMessages = [{ role: 'system', content: COMPANION_SYSTEM_PROMPT }];
  // Residents also get the personal-assistant abilities (their own records +
  // app navigation). Other roles keep the plain companion.
  const isResident = req.user.role === 'resident';
  if (isResident) {
    systemMessages.push({ role: 'system', content: assistantInstructions(String(req.user.name || '').split(' ')[0]) });
  }
  // On crisis turns, the resident's own verified barangay hotlines (managed by
  // their Barangay Admin) so the companion can point to the nearest help.
  if (isCrisis && isResident) {
    try {
      const local = (await emergencyContacts.visibleFor(await emergencyContacts.myBarangay(userId))).filter((c) => c.barangay_id != null).slice(0, 5);
      if (local.length) {
        systemMessages.push({ role: 'system', content: `Verified emergency contacts in this resident's own barangay (mention the most relevant one along with 911 / NCMH 1553): ${local.map((c) => `${c.name} (${c.category_label}): ${c.phone}`).join('; ')}.` });
      }
    } catch { /* hotlines in the reply are a bonus; never block it */ }
  }
  if (preference && COMPANION_PREFERENCE_INSTRUCTIONS[preference]) {
    systemMessages.push({ role: 'system', content: COMPANION_PREFERENCE_INSTRUCTIONS[preference] });
  }
  if (DISTRESS_GUIDANCE[distress.level]) {
    systemMessages.push({ role: 'system', content: DISTRESS_GUIDANCE[distress.level].replace('{LIST}', supportDirectory.promptList(distress.level)) });
  }
  if (isCrisis) {
    systemMessages.push({
      role: 'system',
      content: 'This message was flagged as possibly involving self-harm, suicide, abuse, or a crisis. Respond with calm, serious, direct empathy -- do not minimize this and do not just suggest a breathing exercise. Clearly and warmly encourage connecting with a licensed psychologist through the app right now.',
    });
    if (riskLevel === 'critical') {
      systemMessages.push({
        role: 'system',
        content: 'The person may be in IMMEDIATE danger. Keep the reply short and warm. In the first lines: tell them their safety comes first; ask them to call 911 or the NCMH Crisis Hotline 1553 (free, 24/7) now, or go to the nearest hospital; suggest being with or calling someone they trust; and say they can tap "Connect to Psychologist" here to reach a psychologist who is online. If they mention means (pills, a weapon, a high place), gently ask them to move away from it. Remind them you are an AI, not a licensed psychologist or emergency service. Do not lecture or list many techniques.',
      });
    }
  }

  // The LLM call is attempted first (richer, context-aware replies) and falls
  // back to generateTemplatedCompanionReply on ANY failure -- API-level (the
  // same Groq account as Voice Journal) or network-level -- so the
  // companion always replies with something relevant instead of erroring out
  // or repeating one static line forever.
  // Tool loop: the model may ask for up to a few record lookups (see
  // companionAssistant.js). The server runs each lookup for THIS resident only,
  // hands back the result, and the model then writes its reply from real data.
  let reply = null;
  const usedTools = [];
  const llmMessages = [...systemMessages, ...recentHistory];
  // Reply in the language of the latest message (models drift otherwise).
  const langNote = languageInstruction(message);
  // The record-lookup tools are only offered when this message (or the one
  // before it, for follow-ups like "what about tomorrow?") looks like a
  // question about their OpenUp. Each AI call is limited per minute, so plain
  // emotional conversation stays small and fast.
  const userTurns = recentHistory.filter((h) => h.role === 'user').map((h) => h.content);
  const offerTools = isResident && [message, userTurns[userTurns.length - 2] || '']
    .some((t) => ASSISTANT_TOPIC_RE.test(t));
  try {
    for (let round = 0; round < 3; round += 1) {
      // Tools only on the first call: the follow-up call just writes the reply
      // from the looked-up records (and costs fewer tokens).
      const withTools = offerTools && round < 2;
      const { res: llmRes, data } = await callCompanionModel({
        // The language note goes last so it is the freshest instruction, even after record lookups.
        messages: langNote ? [...llmMessages, { role: 'system', content: langNote }] : llmMessages,
        ...(withTools ? { tools: COMPANION_TOOLS, tool_choice: 'auto' } : {}),
        // gpt-oss's internal "reasoning" chain runs noticeably longer on sensitive/crisis
        // content before producing a final answer -- too small a budget truncates the reply
        // before any content is ever emitted (same issue as the Voice Journal reflection).
        max_tokens: 1500,
        reasoning_effort: 'low',
      });
      const msg = data?.choices?.[0]?.message;
      if (!msg) {
        console.error('[companion] AI service returned no message:', llmRes?.status, data?.error?.message || JSON.stringify(data).slice(0, 300));
        break;
      }
      if (Array.isArray(msg.tool_calls) && msg.tool_calls.length && offerTools) {
        llmMessages.push({ role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls });
        for (const call of msg.tool_calls.slice(0, 4)) {
          const name = call.function?.name;
          usedTools.push(name);
          const result = await companionTools.runTool(name, call.function?.arguments, req.user);
          llmMessages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
        }
        continue;
      }
      reply = msg.content?.trim() || null;
      break;
    }
  } catch (err) {
    console.error('[companion] AI service error:', err.message);
    reply = null;
  }
  if (reply) reply = sanitizeLinks(reply);

  // No AI reply. Never answer a records question with a made-up or generic
  // reply: say it couldn't be checked and where to look instead.
  const looksLikeRecordsQuestion = /appointment|schedule|sched|session|book|mood|emotion|assessment|result|journal|notification|message|inquir|credit|psycholog|where|unsaon|asa|saan|paano|naa ba|may .*ba/i.test(message);
  if (!reply && !isCrisis && isResident && (usedTools.length || offerTools || looksLikeRecordsQuestion)) {
    reply = "Sorry, I couldn't check that right now because the assistant service isn't responding. You can see your records directly in [My Appointments](/appointments), the [Mood Tracker](/mood-tracker), or [Notifications](/notifications). Please try asking me again in a moment.";
  }
  const finalReply = reply || generateTemplatedCompanionReply(message, isCrisis);

  // Persist this turn so the conversation survives closing the tab and shows up
  // in the resident's own history. Best-effort: a storage hiccup still lets the
  // reply through -- it just won't be saved.
  let conversationId = conversation_id || null;
  try {
    if (conversationId) {
      await supabase
        .from('Crisis_Conversation')
        .update({ last_message_at: new Date().toISOString(), crisis_detected: isCrisis ? true : undefined })
        .eq('conversation_id', conversationId)
        .eq('user_id', userId);
    } else {
      const { data: created, error: createError } = await supabase
        .from('Crisis_Conversation')
        .insert([{
          user_id: userId,
          title: message.length > 60 ? `${message.slice(0, 60)}...` : message,
          crisis_detected: isCrisis,
        }])
        .select()
        .single();
      if (!createError) conversationId = created.conversation_id;
    }

    if (conversationId) {
      await supabase.from('Crisis_Message').insert([
        { conversation_id: conversationId, role: 'user', content: message, crisis_detected: isCrisis },
        { conversation_id: conversationId, role: 'assistant', content: finalReply, crisis_detected: false },
      ]);
    }
  } catch {
    // Conversation keeps going even if the save failed.
  }

  // Crisis incidents (no message text) -- one per conversation, so the same
  // situation is never alerted twice; automatic trusted-person alerts only for
  // critical danger and only where the resident agreed to them.
  let incident = null;
  let autoAlerts = [];
  if (isCrisis && req.user.role === 'resident') {
    try {
      const r = await companionSupport.recordIncident(req.user, conversationId, riskLevel);
      incident = r.incident; autoAlerts = r.alerts || [];
    } catch (err) { console.warn('[companion] incident record failed:', err.message); }
  }

  res.json({
    reply: finalReply,
    crisis_detected: isCrisis,
    risk_level: riskLevel,
    distress_level: distress.level,
    // Verified Cebu support options for moderate / high / immediate distress (see supportDirectory.js).
    support_resources: DISTRESS_TO_RESOURCES[distress.level] ? supportDirectory.resourcesFor(DISTRESS_TO_RESOURCES[distress.level], replyLanguage) : null,
    incident_id: incident?.incident_id || null,
    auto_alerts: autoAlerts.map((a) => ({ name: a.name, status: a.status, error: a.error || null })),
    conversation_id: conversationId,
    checked: [...new Set(usedTools.filter(Boolean))],
  });
});

// GET /crisis-companion/support-directory?level=high&lang=Bisaya -- the Cebu
// support list (public information, no personal data).
app.get('/crisis-companion/support-directory', requireAuth, (req, res) => {
  const level = ['moderate', 'high', 'immediate'].includes(req.query.level) ? req.query.level : 'high';
  res.json(supportDirectory.resourcesFor(level, req.query.lang || null));
});

// GET /crisis-companion/conversations — this resident's own past conversations,
// most recently active first, for the History panel.
app.get('/crisis-companion/conversations', requireAuth, async (req, res) => {
  const { data, error } = await supabase
    .from('Crisis_Conversation')
    .select('conversation_id, title, crisis_detected, started_at, last_message_at')
    .eq('user_id', req.user.user_id)
    .order('last_message_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// GET /crisis-companion/conversations/:id/messages — full transcript of one of
// the resident's own conversations. Scoped by user_id so nobody can read
// another resident's crisis chat by guessing an id.
app.get('/crisis-companion/conversations/:id/messages', requireAuth, async (req, res) => {
  const { data: conversation, error: convError } = await supabase
    .from('Crisis_Conversation')
    .select('conversation_id')
    .eq('conversation_id', req.params.id)
    .eq('user_id', req.user.user_id)
    .maybeSingle();
  if (convError) return res.status(500).json({ error: convError.message });
  if (!conversation) return res.status(404).json({ error: 'Conversation not found' });

  const { data, error } = await supabase
    .from('Crisis_Message')
    .select('message_id, role, content, crisis_detected, created_at')
    .eq('conversation_id', req.params.id)
    .order('created_at', { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// DELETE /crisis-companion/conversations/:id — removes a conversation and its
// messages (ON DELETE CASCADE). Scoped to the caller's own conversations.
app.delete('/crisis-companion/conversations/:id', requireAuth, async (req, res) => {
  const { data, error } = await supabase
    .from('Crisis_Conversation')
    .delete()
    .eq('conversation_id', req.params.id)
    .eq('user_id', req.user.user_id)
    .select();
  if (error) return res.status(500).json({ error: error.message });
  if (!data || data.length === 0) return res.status(404).json({ error: 'Conversation not found' });
  res.json({ deleted: true });
});

// POST /crisis-companion/rate — a resident's own rating of an AI Crisis
// Companion conversation (1-5). Feeds the AI Effectiveness Tracker's View
// User Ratings -- the one signal nothing else in this app could stand in for.
app.post('/crisis-companion/rate', requireAuth, requireRole('resident'), ownRecordsOnly('body'), async (req, res) => {
  const { user_id, rating } = req.body;
  const numericRating = Number(rating);
  if (!user_id || !Number.isInteger(numericRating) || numericRating < 1 || numericRating > 5) {
    return res.status(400).json({ error: 'user_id and rating (1-5) are required' });
  }

  const { data, error } = await supabase
    .from('AI_Rating')
    .insert([{ user_id, rating: numericRating }])
    .select();
  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data[0]);
});

app.post('/mood-entries', requireAuth, requireRole('resident'), ownRecordsOnly('body'), async (req, res) => {
  const { user_id, mood_level, mood_label } = req.body;
  if (!user_id || !mood_level) {
    return res.status(400).json({ error: 'user_id and mood_level are required' });
  }

  const today = new Date().toISOString().split('T')[0];

  // Check if today's entry already exists — update it instead of creating a duplicate
  const { data: existing } = await supabase
    .from('Mood_Entry')
    .select('mood_id')
    .eq('user_id', user_id)
    .eq('entry_date', today)
    .limit(1);

  if (existing && existing.length > 0) {
    // Re-logging today's mood (picking a different label) starts the "what's
    // behind it" follow-up over -- yesterday's tags shouldn't silently carry
    // onto a new mood.
    let { data, error } = await supabase
      .from('Mood_Entry')
      .update({ mood_level, mood_label: mood_label || null, tags: null })
      .eq('mood_id', existing[0].mood_id)
      .select();
    // Tolerates db/mood_entry_tags.sql not having run yet on a given
    // environment -- logging a mood should never hard-fail over an optional
    // column that only the "what's behind it" follow-up actually needs.
    if (error?.message?.includes('tags')) {
      ({ data, error } = await supabase
        .from('Mood_Entry')
        .update({ mood_level, mood_label: mood_label || null })
        .eq('mood_id', existing[0].mood_id)
        .select());
    }
    if (error) return res.status(500).json({ error: error.message });
    return res.json(data[0]);
  }

  const { data, error } = await supabase
    .from('Mood_Entry')
    .insert([{ user_id, mood_level, mood_label: mood_label || null, entry_date: today }])
    .select();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data[0]);
});

// PATCH /mood-entries/today — saves the optional "what's contributing to
// this?" tags against the mood the resident already logged today. Separate
// from POST so picking tags afterward never re-touches mood_level/mood_label.
app.patch('/mood-entries/today', requireAuth, requireRole('resident'), ownRecordsOnly('body'), async (req, res) => {
  const { user_id, tags } = req.body;
  if (!user_id) return res.status(400).json({ error: 'user_id is required' });

  const today = new Date().toISOString().split('T')[0];
  const { data, error } = await supabase
    .from('Mood_Entry')
    .update({ tags: Array.isArray(tags) ? tags : null })
    .eq('user_id', user_id)
    .eq('entry_date', today)
    .select();

  if (error) return res.status(500).json({ error: error.message });
  if (!data || data.length === 0) return res.status(404).json({ error: "No mood entry logged for today yet" });
  res.json(data[0]);
});

app.get('/mood-entries/user/:userId', requireAuth, requireRole('resident'), ownRecordsOnly('params'), async (req, res) => {
  const { userId } = req.params;
  const { data, error } = await supabase
    .from('Mood_Entry')
    .select('*')
    .eq('user_id', userId)
    .order('entry_date', { ascending: true });

  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

// ---- Monthly Mental Wellness Check-In (DASS-21) ------------------------------
// See server/dass21.js for scoring and db/assessment_dass21.sql for storage.
// One check-in per resident per calendar month (Philippine time); every
// check-in is kept as its own row. Only the three scale scores are stored --
// never the individual answers.
const dass21 = require('./dass21');
const phMonth = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }).slice(0, 7);
function nextMonthStart(period) {
  const [y, m] = period.split('-').map(Number);
  return m === 12 ? (y + 1) + '-01-01' : y + '-' + String(m + 1).padStart(2, '0') + '-01';
}
const LEGACY_BAND = (score) => (score >= 10 ? 'elevated' : score >= 5 ? 'moderate' : 'low');

function shapeAssessment(r) {
  const base = { result_id: r.result_id, created_at: r.created_at, overall_band: r.overall_band, safety_flag: Boolean(r.safety_flag) };
  if (r.instrument === 'dass21') {
    return {
      ...base, instrument: 'dass21', period_month: r.period_month,
      depression: { score: r.mood_score, severity: r.depression_severity || dass21.severityFor('depression', r.mood_score) },
      anxiety: { score: r.anxiety_score, severity: r.anxiety_severity || dass21.severityFor('anxiety', r.anxiety_score) },
      stress: { score: r.stress_score, severity: r.stress_severity || dass21.severityFor('stress', r.stress_score) },
    };
  }
  // Earlier 15-item quick check (0-15 per area) -- shown as history only.
  return {
    ...base, instrument: 'openup_v1',
    legacy: {
      mood: { score: r.mood_score, band: LEGACY_BAND(r.mood_score) },
      anxiety: { score: r.anxiety_score, band: LEGACY_BAND(r.anxiety_score) },
      stress: { score: r.stress_score, band: LEGACY_BAND(r.stress_score) },
    },
  };
}

// GET /assessment/me -- the signed-in resident's own check-ins (newest first)
// and whether this month's check-in is done.
app.get('/assessment/me', requireAuth, requireRole('resident'), async (req, res) => {
  const period = phMonth();
  let available = true;
  let { data, error } = await supabase
    .from('Assessment_Result')
    .select('result_id, created_at, mood_score, anxiety_score, stress_score, overall_band, safety_flag, instrument, period_month, depression_severity, anxiety_severity, stress_severity')
    .eq('user_id', req.user.user_id)
    .order('created_at', { ascending: false })
    .limit(60);
  if (error && /instrument|period_month|severity/.test(error.message)) {
    available = false; // db/assessment_dass21.sql not run yet
    ({ data, error } = await supabase.from('Assessment_Result')
      .select('result_id, created_at, mood_score, anxiety_score, stress_score, overall_band, safety_flag')
      .eq('user_id', req.user.user_id).order('created_at', { ascending: false }).limit(60));
  }
  if (error) return res.status(500).json({ error: 'Could not load your previous check-ins.' });
  const results = data.map(shapeAssessment);
  const current = results.find((r) => r.instrument === 'dass21' && r.period_month === period) || null;
  res.json({
    available,
    this_month: { period, completed: Boolean(current), result_id: current?.result_id || null, next_available: nextMonthStart(period) },
    results,
  });
});

// POST /assessment  { user_id, answers: { q1..q21: 0-3 }, safety: 0-3 }
// The safety question is separate from the DASS-21: it is never added to any
// score, and a "yes" opens the barangay safety follow-up (riskCases.js).
app.post('/assessment', requireAuth, requireRole('resident'), ownRecordsOnly('body'), async (req, res) => {
  const userId = req.user.user_id;
  const scored = dass21.scoreDass21(req.body?.answers);
  if (scored.error) return res.status(400).json({ error: scored.error });
  const safetyScore = req.body?.safety;
  if (!Number.isInteger(safetyScore) || safetyScore < 0 || safetyScore > 3) return res.status(400).json({ error: 'Please answer the final safety question.' });
  const safetyFlag = safetyScore > 0;
  const { scores } = scored;
  const period = phMonth();

  const { data: existing, error: exErr } = await supabase
    .from('Assessment_Result').select('result_id')
    .eq('user_id', userId).eq('instrument', 'dass21').eq('period_month', period).limit(1);
  if (exErr && /instrument|period_month/.test(exErr.message)) {
    return res.status(503).json({ error: 'The monthly check-in is being updated. Please try again later.' });
  }
  if (existing?.length) {
    return res.status(409).json({ error: 'You have already completed this month’s check-in.', next_available: nextMonthStart(period), result_id: existing[0].result_id });
  }

  const { data, error } = await supabase
    .from('Assessment_Result')
    .insert([{
      user_id: userId,
      instrument: 'dass21',
      period_month: period,
      mood_score: scores.depression.score,
      anxiety_score: scores.anxiety.score,
      stress_score: scores.stress.score,
      depression_severity: scores.depression.severity,
      anxiety_severity: scores.anxiety.severity,
      stress_severity: scores.stress.severity,
      overall_band: dass21.overallBand(scores),
      safety_flag: safetyFlag,
      safety_score: safetyScore,
    }])
    .select('result_id, created_at, mood_score, anxiety_score, stress_score, overall_band, safety_flag, instrument, period_month, depression_severity, anxiety_severity, stress_severity');

  if (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'You have already completed this month’s check-in.', next_available: nextMonthStart(period) });
    if (/instrument|period_month|severity/.test(error.message)) return res.status(503).json({ error: 'The monthly check-in is being updated. Please try again later.' });
    return res.status(500).json({ error: 'Could not save your check-in. Please try again.' });
  }

  // Records the consent the resident gave on the "Before you begin" screen.
  supabase.from('Consent_Record').insert([{ user_id: userId, consent_type: 'assessment' }]).then(() => {});

  // A "yes" to the safety question becomes a barangay safety follow-up right
  // away (see server/riskCases.js). Scores alone never trigger this.
  if (safetyFlag) risk.raiseForResident(userId);

  res.status(201).json({ ...shapeAssessment(data[0]), next_available: nextMonthStart(period) });
});

const MOOD_LABELS = { 1: 'Low', 2: 'Down', 3: 'Okay', 4: 'Good', 5: 'Calm' };
const MOOD_EMOJI = { 1: '😞', 2: '😕', 3: '😐', 4: '🙂', 5: '😌' };

// Mirrors resident/src/utils/emotions.js's EMOTIONS list -- the "Top Mood"
// insight card below needs the exact emoji for the resident's own picked
// label (e.g. "Sad"), not just the generic 1-5 fallback.
const EMOJI_BY_MOOD_LABEL = {
  Calm: '😌', Happy: '🙂', Energetic: '⚡', Grateful: '🙏', Good: '😊', Excited: '🤩',
  Okay: '😐', Confused: '😕', Tired: '😴', Down: '🙁', Irritated: '😠', Anxious: '😰',
  'Mood swings': '😢', 'Low energy': '🥱', Apathetic: '😶', Overwhelmed: '😩',
  Sad: '😞', Depressed: '😔', 'Feeling guilty': '😣', 'Very self-critical': '😖',
};

const INSIGHT_COLORS = {
  streak: '#5DCAA5',
  trend: '#FAC775',
  mood: '#F0997B',
  locked: '#9CA3AF',
  voice: '#B8A6E8',
};

function toDateStr(d) {
  return d.toISOString().split('T')[0];
}

function startOfWeek(d) {
  // Monday-start week
  const date = new Date(d);
  const day = date.getDay(); // 0 = Sunday
  const diff = day === 0 ? -6 : 1 - day;
  date.setDate(date.getDate() + diff);
  date.setHours(0, 0, 0, 0);
  return date;
}

const STOPWORDS = new Set([
  'this', 'that', 'with', 'have', 'just', 'like', 'been', 'about', 'really',
  'know', 'feel', 'feeling', 'felt', 'think', 'lately', 'today', 'still',
  'even', 'when', 'what', 'they', 'them', 'because', 'from', 'want', 'going',
  'there', 'here', 'were', 'would', 'could', 'should', 'their', 'your',
  // contraction remnants left over once the keyword regex strips apostrophes
  // (e.g. "don't" -> "dont") — without these, the most common "word" ends up
  // being a stripped contraction rather than an actual theme
  'dont', 'doesnt', 'cant', 'wont', 'isnt', 'wasnt', 'arent', 'couldnt',
  'wouldnt', 'shouldnt', 'didnt', 'hasnt', 'havent', 'youre', 'theyre',
  'weve', 'thats', 'whats',
]);

const KEYWORD_FOLLOWUPS = {
  sleep: 'Worth noticing — want to check in on your sleep?',
  tired: 'Worth noticing — want to check in on your sleep?',
  insomnia: 'Worth noticing — want to check in on your sleep?',
  work: 'Worth noticing — want to check in on your workload?',
  exam: 'Worth noticing — want to check in on school stress?',
  deadline: 'Worth noticing — want to check in on your workload?',
  stress: 'Worth noticing — want to check in on what\'s been stressful?',
  lonely: 'Worth noticing — want to check in on your support system?',
  alone: 'Worth noticing — want to check in on your support system?',
  money: 'Worth noticing — want to check in on financial stress?',
  family: 'Worth noticing — want to check in on things at home?',
};

// Mirrors the resident-facing tag labels in moodResponses.js on the frontend --
// kept as plain strings on both sides rather than a shared import since the
// client and server don't share a module boundary here.
const FACTOR_FOLLOWUPS = {
  Sleep: 'Worth noticing — want to check in on your sleep?',
  'Work/School': 'Worth noticing — want to check in on your workload?',
  Relationships: 'Worth noticing — want to check in on your relationships?',
  Family: 'Worth noticing — want to check in on things at home?',
  Health: 'Worth noticing — want to check in on how you are feeling physically?',
  Money: 'Worth noticing — want to check in on financial stress?',
  Loneliness: 'Worth noticing — want to check in on your support system?',
};

app.get('/insights/user/:userId', requireAuth, requireRole('resident'), ownRecordsOnly('params'), async (req, res) => {
  const { userId } = req.params;
  const cards = [];

  // select('*') rather than naming `tags` explicitly -- tolerates the
  // db/mood_entry_tags.sql migration not having run yet on a given
  // environment instead of hard-failing every Daily Insights card.
  const { data: moodEntries, error: moodError } = await supabase
    .from('Mood_Entry')
    .select('*')
    .eq('user_id', userId)
    .order('entry_date', { ascending: true });

  if (moodError) return res.status(500).json({ error: moodError.message });

  const entriesByDate = new Map((moodEntries || []).map((e) => [e.entry_date, e.mood_level]));

  // --- Card 1: Streak ---
  if (moodEntries && moodEntries.length > 0) {
    // Current streak: consecutive days ending today
    let currentStreak = 0;
    const cursor = new Date();
    while (entriesByDate.has(toDateStr(cursor))) {
      currentStreak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }

    // Longest streak ever, scanning all logged dates
    const sortedDates = [...entriesByDate.keys()].sort();
    let longestStreak = 0;
    let running = 0;
    let prevDate = null;
    for (const dateStr of sortedDates) {
      const d = new Date(dateStr);
      if (prevDate) {
        const diffDays = Math.round((d - prevDate) / 86400000);
        running = diffDays === 1 ? running + 1 : 1;
      } else {
        running = 1;
      }
      longestStreak = Math.max(longestStreak, running);
      prevDate = d;
    }

    if (currentStreak > 0) {
      cards.push({
        type: 'streak',
        label: 'Streak',
        icon: '🔥',
        accentColor: INSIGHT_COLORS.streak,
        title: `${currentStreak}-day check-in streak`,
        subtext: currentStreak >= longestStreak
          ? 'Your longest one yet.'
          : `Best so far: ${longestStreak} days.`,
      });
    }
  }

  // --- Weekly boundaries ---
  const thisWeekStart = startOfWeek(new Date());
  const prevWeekStart = new Date(thisWeekStart);
  prevWeekStart.setDate(prevWeekStart.getDate() - 7);
  const prevWeekEnd = new Date(thisWeekStart);
  prevWeekEnd.setDate(prevWeekEnd.getDate() - 1);

  const thisWeekEntries = (moodEntries || []).filter((e) => new Date(e.entry_date) >= thisWeekStart);
  const prevWeekEntries = (moodEntries || []).filter(
    (e) => new Date(e.entry_date) >= prevWeekStart && new Date(e.entry_date) <= prevWeekEnd
  );

  // --- Card 2: Weekly trend ---
  if (thisWeekEntries.length > 0 && prevWeekEntries.length > 0) {
    const avg = (arr) => arr.reduce((sum, e) => sum + e.mood_level, 0) / arr.length;
    const thisAvg = avg(thisWeekEntries);
    const prevAvg = avg(prevWeekEntries);
    const delta = thisAvg - prevAvg;

    let title;
    let verb;
    if (delta > 0.3) {
      title = 'Calmer than last week';
      verb = 'improved';
    } else if (delta < -0.3) {
      title = 'A bit tougher than last week';
      verb = 'dipped';
    } else {
      title = 'About the same as last week';
      verb = 'stayed steady';
    }

    cards.push({
      type: 'trend',
      label: 'Weekly Trend',
      icon: '📈',
      accentColor: INSIGHT_COLORS.trend,
      title,
      subtext: `Your average mood ${verb} compared to the week before.`,
    });
  }

  // --- Card 3: Most common mood this week ---
  if (thisWeekEntries.length > 0) {
    // Grouped by the resident's actual picked label (e.g. "Sad"), not the
    // generic 1-5 bucket -- a legacy entry with no mood_label still falls
    // back to that bucket's name so it's never left unlabeled.
    const counts = {};
    thisWeekEntries.forEach((e) => {
      const key = e.mood_label || MOOD_LABELS[e.mood_level] || 'Logged';
      if (!counts[key]) counts[key] = { count: 0, level: e.mood_level, last: '' };
      counts[key].count += 1;
      if (String(e.entry_date) > counts[key].last) counts[key].last = String(e.entry_date);
    });
    // Ties go to the most recent check-in; with no repeat at all, say "lately"
    // instead of calling a one-off the "top" mood.
    const [topLabel, topInfo] = Object.entries(counts)
      .sort((a, b) => b[1].count - a[1].count || b[1].last.localeCompare(a[1].last))[0];
    const repeated = topInfo.count > 1 || thisWeekEntries.length === 1;

    cards.push({
      type: 'mood',
      label: repeated ? 'Top Mood' : 'Latest Mood',
      icon: EMOJI_BY_MOOD_LABEL[topLabel] || MOOD_EMOJI[topInfo.level] || '😐',
      accentColor: INSIGHT_COLORS.mood,
      title: repeated ? `"${topLabel}" was your top mood` : `Lately you've felt "${topLabel}"`,
      subtext: repeated
        ? `You picked it on ${topInfo.count} of your ${thisWeekEntries.length} check-in${thisWeekEntries.length === 1 ? '' : 's'} this week.`
        : `Each of your ${thisWeekEntries.length} check-ins this week was a different mood.`,
    });
  }

  // --- Card 4: Day-of-week pattern (locked until 3+ weeks of history) ---
  if (moodEntries && moodEntries.length > 0) {
    const earliestDate = new Date(moodEntries[0].entry_date);
    const daysOfHistory = Math.floor((new Date() - earliestDate) / 86400000);

    if (daysOfHistory < 21) {
      cards.push({
        type: 'locked',
        label: 'Day Pattern',
        icon: '🔒',
        accentColor: INSIGHT_COLORS.locked,
        title: 'Unlocks after 3 weeks',
        subtext: 'Keep checking in — day-of-week patterns need more history to be reliable.',
      });
    } else {
      const last21 = moodEntries.filter((e) => new Date(e.entry_date) >= new Date(Date.now() - 21 * 86400000));
      const byWeekday = {};
      last21.forEach((e) => {
        const weekday = new Date(e.entry_date).getDay();
        if (!byWeekday[weekday]) byWeekday[weekday] = [];
        byWeekday[weekday].push(e.mood_level);
      });

      const overallAvg = last21.reduce((sum, e) => sum + e.mood_level, 0) / last21.length;
      const weekdayNames = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];

      let lowestWeekday = null;
      let lowestAvg = Infinity;
      Object.entries(byWeekday).forEach(([weekday, levels]) => {
        if (levels.length < 2) return; // need at least 2 occurrences to call it a pattern
        const avg = levels.reduce((s, v) => s + v, 0) / levels.length;
        if (avg < lowestAvg) {
          lowestAvg = avg;
          lowestWeekday = weekday;
        }
      });

      if (lowestWeekday !== null && lowestAvg < overallAvg - 0.4) {
        cards.push({
          type: 'pattern',
          label: 'Day Pattern',
          icon: '📅',
          accentColor: INSIGHT_COLORS.streak,
          title: `${weekdayNames[lowestWeekday]} have been harder lately`,
          subtext: 'Based on your average mood by day of the week, over the last 3+ weeks.',
        });
      } else {
        cards.push({
          type: 'pattern',
          label: 'Day Pattern',
          icon: '📅',
          accentColor: INSIGHT_COLORS.streak,
          title: 'No strong day pattern yet',
          subtext: 'Your mood looks fairly consistent across the week so far.',
        });
      }
    }
  }

  // --- Card 5: Voice journal keyword correlation ---
  const { data: journalEntries } = await supabase
    .from('Voice_Journal')
    .select('transcript, emotion_result, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  const thisWeekJournal = (journalEntries || []).filter(
    (j) => new Date(j.created_at) >= thisWeekStart
  );

  if (thisWeekJournal.length >= 2) {
    const wordCounts = {};
    thisWeekJournal.forEach((j) => {
      const words = (j.transcript || '')
        .toLowerCase()
        .replace(/[^a-z\s]/g, '')
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !STOPWORDS.has(w));
      words.forEach((w) => {
        wordCounts[w] = (wordCounts[w] || 0) + 1;
      });
    });

    const topEntry = Object.entries(wordCounts)
      .filter(([, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1])[0];

    if (topEntry) {
      const [keyword, count] = topEntry;
      const followup = KEYWORD_FOLLOWUPS[keyword] || 'Worth noticing — want to explore this further?';

      cards.push({
        type: 'voice',
        label: 'Voice Journal',
        icon: '🎙️',
        accentColor: INSIGHT_COLORS.voice,
        title: `"${keyword}" came up ${count} times`,
        subtext: followup,
      });
    }
  }

  // --- Card 6: "What's contributing to this?" tag correlation, this week ---
  const factorCounts = {};
  thisWeekEntries.forEach((e) => {
    (e.tags || []).forEach((tag) => {
      factorCounts[tag] = (factorCounts[tag] || 0) + 1;
    });
  });
  const topFactor = Object.entries(factorCounts).sort((a, b) => b[1] - a[1])[0];

  if (topFactor && topFactor[1] >= 2) {
    const [factor, count] = topFactor;
    cards.push({
      type: 'factor',
      label: 'This Week',
      icon: '🔎',
      accentColor: INSIGHT_COLORS.mood,
      title: `"${factor}" came up ${count} times`,
      subtext: FACTOR_FOLLOWUPS[factor] || 'Worth noticing — you flagged this more than once this week.',
    });
  }

  res.json(cards);
});

server.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});