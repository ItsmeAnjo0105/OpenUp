// Privacy for Resident Messages (resident <-> psychologist inquiry threads).
//
// 1. Encryption at rest. Message text is encrypted with AES-256-GCM before it
//    is written to Inquiry_Message and decrypted only when one of the two
//    participants reads it, so the database (backups, the Supabase dashboard)
//    holds ciphertext. Key: MESSAGE_ENCRYPTION_KEY (32 bytes, hex or base64).
//    Without the key, messages are stored as before and a warning is logged.
//    This is NOT end-to-end encryption: the OpenUp server can decrypt, which it
//    needs to deliver messages, notifications and read receipts.
//
// 2. Anonymous by default. A psychologist sees "Anonymous #code" instead of the
//    resident's name, barangay and join date, unless the resident turned on
//    "Share my identity" for THAT psychologist (Inquiry_Thread.identity_shared)
//    or has booked a session with them (a booking always identifies the
//    resident to the psychologist providing the care).
//
// 3. "Delete chat for you": Inquiry_Thread.resident_cleared_at hides messages up
//    to that time from the resident only. The psychologist's copy is kept.
//
// Until db/inquiry_privacy.sql is run, privacy columns don't exist: names stay
// visible exactly as before and the new actions answer 503.
const crypto = require('crypto');

const PREFIX = 'enc:v1:';
let key = null;
let warned = false;
(() => {
  const raw = String(process.env.MESSAGE_ENCRYPTION_KEY || '').trim();
  if (!raw) return;
  const buf = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (buf.length === 32) key = buf;
  else console.warn('[messages] MESSAGE_ENCRYPTION_KEY must be 32 bytes (64 hex characters); messages will be stored unencrypted.');
})();

const encryptionEnabled = () => Boolean(key);

function encryptBody(text) {
  if (!key) {
    if (!warned) { warned = true; console.warn('[messages] MESSAGE_ENCRYPTION_KEY is not set -- new messages are stored unencrypted.'); }
    return text;
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return `${PREFIX}${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${ct.toString('base64')}`;
}

// Older, unencrypted messages pass through unchanged.
function decryptBody(stored) {
  const s = String(stored ?? '');
  if (!s.startsWith(PREFIX)) return s;
  if (!key) return '[Encrypted message — it can’t be shown right now]';
  try {
    const [iv, tag, ct] = s.slice(PREFIX.length).split(':').map((p) => Buffer.from(p, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
  } catch {
    return '[Encrypted message — it can’t be shown right now]';
  }
}

const decryptMessage = (m) => (m && 'body' in m ? { ...m, body: decryptBody(m.body) } : m);
const anonLabel = (residentId) => `Anonymous #${1000 + Number(residentId)}`;

function createInquiryPrivacy({ supabase }) {
  // { [psychologist_id or resident_id]: { identity_shared, cleared_at } } for one side's threads.
  // Returns { available:false } when the migration hasn't been run.
  async function threadPrivacy({ residentId, psychologistId, residentIds, psychologistIds }) {
    let q = supabase.from('Inquiry_Thread').select('resident_id, psychologist_id, identity_shared, identity_shared_at, resident_cleared_at');
    if (residentId != null) q = q.eq('resident_id', residentId);
    if (psychologistId != null) q = q.eq('psychologist_id', psychologistId);
    if (residentIds) q = q.in('resident_id', residentIds.length ? residentIds : [-1]);
    if (psychologistIds) q = q.in('psychologist_id', psychologistIds.length ? psychologistIds : [-1]);
    const { data, error } = await q;
    if (error) return { available: false, rows: [] };
    return { available: true, rows: data || [] };
  }

  // Which of these residents have ever booked this psychologist (identity known).
  async function bookedResidents(psychologistId, residentIds) {
    if (!residentIds.length) return new Set();
    const { data } = await supabase.from('Booking').select('resident_id')
      .eq('psychologist_id', psychologistId).in('resident_id', residentIds);
    return new Set((data || []).map((b) => b.resident_id));
  }
  async function bookedPsychologists(residentId, psychologistIds) {
    if (!psychologistIds.length) return new Set();
    const { data } = await supabase.from('Booking').select('psychologist_id')
      .eq('resident_id', residentId).in('psychologist_id', psychologistIds);
    return new Set((data || []).map((b) => b.psychologist_id));
  }

  // Psychologist side: is each resident identified to this psychologist?
  async function identifiedResidents(psychologistId, residentIds) {
    const [tp, booked] = await Promise.all([
      threadPrivacy({ psychologistId, residentIds }),
      bookedResidents(psychologistId, residentIds),
    ]);
    const out = new Map();
    for (const rid of residentIds) {
      const row = tp.rows.find((r) => r.resident_id === rid);
      // Before the migration nothing is hidden (old behaviour).
      out.set(rid, !tp.available || booked.has(rid) || Boolean(row?.identity_shared));
    }
    return out;
  }

  // What the psychologist may call this resident in a notification.
  async function residentNameFor(psychologistId, residentId, realName) {
    const ids = await identifiedResidents(psychologistId, [residentId]);
    return ids.get(residentId) ? (realName || 'a resident') : anonLabel(residentId);
  }

  return { threadPrivacy, bookedResidents, bookedPsychologists, identifiedResidents, residentNameFor };
}

module.exports = { createInquiryPrivacy, encryptBody, decryptBody, decryptMessage, anonLabel, encryptionEnabled };
