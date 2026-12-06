// Emergency contacts ("Local & Crisis Hotlines").
//
// Who sees what
//  - Platform-wide contacts (barangay_id NULL): everyone (public endpoint).
//  - Barangay contacts: only signed-in users of THAT barangay
//    (GET /me/emergency-contacts). Never through the public endpoint.
//  - Residents only ever see VERIFIED and ACTIVE contacts. While an edit to a
//    verified contact waits for approval, they keep seeing the verified details.
//
// Who manages what
//  - Barangay Admin (lgu): only their own barangay's contacts. New contacts and
//    edits to verified ones need Super Admin verification; deactivating takes
//    effect at once (safety), reactivating a verified contact too.
//  - Super Admin: every barangay; their own changes are verified at once, and
//    they approve or reject Barangay Admin submissions.
// Every change is written to Emergency_Contact_Change and the audit log, and
// residents' dashboards / AI Companion update live ('emergency-contacts-updated').

const CATEGORIES = {
  health_center: 'Barangay Health Center',
  emergency_team: 'Local Emergency Team',
  barangay_hall: 'Barangay Hall',
  mental_health: 'Mental health support',
  police: 'Police',
  fire: 'Fire',
  hospital: 'Hospital',
  other: 'Other',
};
const MIGRATION = 'Barangay emergency contacts need the db/emergency_contacts_lgu.sql migration. Please run it in Supabase.';
const isMissing = (e) => /status|category|is_active|pending_changes|updated_by|Emergency_Contact_Change/.test(e?.message || '');

// "0917 123 4567 / (032) 123 4567 / 911": each number must be a Philippine
// mobile or landline (with area code), or a short hotline (3-5 digits).
function cleanPhones(value) {
  const parts = String(value || '').split('/').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return { error: 'Enter at least one phone number.' };
  if (parts.length > 3) return { error: 'Add up to 3 numbers, separated by "/".' };
  for (const p of parts) {
    if (!/^[0-9+()\-\s]+$/.test(p)) return { error: `"${p}" has characters a phone number can't have.` };
    let d = p.replace(/[^0-9+]/g, '');
    if (d.startsWith('+63')) d = `0${d.slice(3)}`;
    const ok = /^09\d{9}$/.test(d) || /^0[2-8]\d{7,8}$/.test(d) || /^\d{3,5}$/.test(d) || /^1800\d{7,8}$/.test(d);
    if (!ok) return { error: `"${p}" is not a valid Philippine number (e.g. 0917 123 4567, (032) 123 4567 or 911).` };
  }
  return { value: parts.join(' / ') };
}
function readFields(b, { partial }) {
  const out = {};
  if (b.name !== undefined || !partial) {
    const name = String(b.name || '').trim();
    if (name.length < 2 || name.length > 80) return { error: 'Contact name must be 2–80 characters.' };
    out.name = name;
  }
  if (b.phone !== undefined || !partial) {
    const p = cleanPhones(b.phone);
    if (p.error) return { error: p.error };
    out.phone = p.value;
  }
  if (b.category !== undefined || !partial) {
    const c = b.category || 'other';
    if (!CATEGORIES[c]) return { error: 'Choose a category.' };
    out.category = c;
  }
  if (b.description !== undefined) out.description = String(b.description || '').trim().slice(0, 200) || null;
  return { fields: out };
}

function createEmergencyContacts({ supabase, app, io, requireAuth, requireRole, writeAudit, sendNotifications }) {
  const broadcast = (barangayId) => io.emit('emergency-contacts-updated', { barangay_id: barangayId ?? null });
  async function log(contact, action, user, details) {
    const { error } = await supabase.from('Emergency_Contact_Change').insert([{
      contact_id: contact?.contact_id ?? null, barangay_id: contact?.barangay_id ?? null, action,
      actor_id: user.user_id, actor_role: user.role, details: details || null,
    }]);
    if (error && !isMissing(error)) console.warn('[contacts] change log failed:', error.message);
    writeAudit({ actor: user, action: `Emergency contact ${action}: ${contact?.name || ''}`.trim(), resourceType: 'emergency_contact', resourceId: contact?.contact_id ?? null });
  }
  async function myBarangay(userId) {
    const { data } = await supabase.from('User').select('barangay_id').eq('user_id', userId).maybeSingle();
    return data?.barangay_id ?? null;
  }
  // What residents see: verified + active (older rows without the new columns count as verified).
  const publicView = (rows) => (rows || [])
    .filter((c) => (c.status || 'verified') === 'verified' && c.is_active !== false)
    .map((c) => ({
      contact_id: c.contact_id, name: c.name, phone: c.phone, description: c.description, barangay_id: c.barangay_id,
      category: c.category || 'other', category_label: CATEGORIES[c.category || 'other'], verified: true,
    }));

  async function visibleFor(barangayId) {
    let q = supabase.from('Emergency_Contact').select('*').order('created_at', { ascending: true });
    q = barangayId != null ? q.or(`barangay_id.is.null,barangay_id.eq.${Number(barangayId)}`) : q.is('barangay_id', null);
    const { data, error } = await q;
    if (error) throw error;
    return publicView(data);
  }

  // Public: platform-wide hotlines only (never another barangay's contacts).
  app.get('/emergency-contacts', async (req, res) => {
    try { res.json(await visibleFor(null)); } catch (e) { res.status(500).json({ error: e.message }); }
  });
  // Signed in: platform-wide + my own barangay's verified contacts.
  app.get('/me/emergency-contacts', requireAuth, async (req, res) => {
    try { res.json(await visibleFor(await myBarangay(req.user.user_id))); } catch (e) { res.status(500).json({ error: e.message }); }
  });
  app.get('/emergency-contacts/categories', (req, res) => res.json(CATEGORIES));

  // ---------------------------------------------------------------- Barangay Admin
  const lgu = [requireAuth, requireRole('lgu')];
  async function ownContact(req, res) {
    const brgy = await myBarangay(req.user.user_id);
    const { data: c } = await supabase.from('Emergency_Contact').select('*').eq('contact_id', Number(req.params.id)).maybeSingle();
    if (!c) { res.status(404).json({ error: 'Contact not found' }); return null; }
    if (brgy == null || c.barangay_id !== brgy) { res.status(403).json({ error: "You can only manage your own barangay's contacts." }); return null; }
    return c;
  }

  app.get('/lgu/me/emergency-contacts', ...lgu, async (req, res) => {
    const brgy = await myBarangay(req.user.user_id);
    const { data, error } = await supabase.from('Emergency_Contact').select('*, Creator:created_by(name), Editor:updated_by(name), Verifier:verified_by(name)')
      .eq('barangay_id', brgy).order('created_at', { ascending: true });
    if (error) return res.status(isMissing(error) ? 503 : 500).json({ error: isMissing(error) ? MIGRATION : error.message });
    return res.json({ barangay_id: brgy, categories: CATEGORIES, contacts: data });
  });

  app.post('/lgu/me/emergency-contacts', ...lgu, async (req, res) => {
    const brgy = await myBarangay(req.user.user_id);
    if (brgy == null) return res.status(400).json({ error: 'Your account has no barangay.' });
    const f = readFields(req.body || {}, { partial: false });
    if (f.error) return res.status(400).json({ error: f.error });
    const now = new Date().toISOString();
    const { data, error } = await supabase.from('Emergency_Contact').insert([{
      ...f.fields, barangay_id: brgy, status: 'pending', is_active: true, created_by: req.user.user_id, updated_by: req.user.user_id, updated_at: now,
    }]).select('*').single();
    if (error) return res.status(isMissing(error) ? 503 : 500).json({ error: isMissing(error) ? MIGRATION : error.message });
    await log(data, 'created', req.user, f.fields);
    notifyAdmins(`New emergency contact for verification: ${data.name}`, data);
    return res.status(201).json(data);
  });

  app.patch('/lgu/me/emergency-contacts/:id', ...lgu, async (req, res) => {
    const c = await ownContact(req, res); if (!c) return undefined;
    const f = readFields(req.body || {}, { partial: true });
    if (f.error) return res.status(400).json({ error: f.error });
    if (!Object.keys(f.fields).length) return res.status(400).json({ error: 'Nothing to update.' });
    const now = new Date().toISOString();
    let patch;
    if (c.status === 'verified') {
      // Keep the verified details live; the edit waits for approval.
      patch = { pending_changes: { ...(c.pending_changes || {}), ...f.fields, submitted_at: now, submitted_by: req.user.user_id }, updated_by: req.user.user_id, updated_at: now };
    } else {
      patch = { ...f.fields, status: 'pending', rejection_reason: null, updated_by: req.user.user_id, updated_at: now };
    }
    const { data, error } = await supabase.from('Emergency_Contact').update(patch).eq('contact_id', c.contact_id).select('*').single();
    if (error) return res.status(isMissing(error) ? 503 : 500).json({ error: isMissing(error) ? MIGRATION : error.message });
    await log(data, c.status === 'verified' ? 'edit_submitted' : 'edited', req.user, f.fields);
    notifyAdmins(`Emergency contact update for verification: ${data.name}`, data);
    return res.json(data);
  });

  app.post('/lgu/me/emergency-contacts/:id/active', ...lgu, async (req, res) => {
    const c = await ownContact(req, res); if (!c) return undefined;
    const active = req.body?.active === true;
    const { data, error } = await supabase.from('Emergency_Contact').update({ is_active: active, updated_by: req.user.user_id, updated_at: new Date().toISOString() })
      .eq('contact_id', c.contact_id).select('*').single();
    if (error) return res.status(500).json({ error: error.message });
    await log(data, active ? 'activated' : 'deactivated', req.user, null);
    if (data.status === 'verified') broadcast(data.barangay_id);
    return res.json(data);
  });

  app.get('/lgu/me/emergency-contacts/:id/history', ...lgu, async (req, res) => {
    const c = await ownContact(req, res); if (!c) return undefined;
    const { data } = await supabase.from('Emergency_Contact_Change').select('*, Actor:actor_id(name)').eq('contact_id', c.contact_id).order('created_at', { ascending: false }).limit(30);
    return res.json({ contact: c, history: data || [] });
  });

  async function notifyAdmins(title, contact) {
    const { data: admins } = await supabase.from('User').select('user_id').eq('role', 'admin');
    const { data: b } = await supabase.from('Barangay').select('name').eq('barangay_id', contact.barangay_id).maybeSingle();
    if (admins?.length) {
      await sendNotifications(admins.map((a) => ({
        user_id: a.user_id, type: 'system', read: false, topic: 'requests', category: 'action_required',
        title, body: `Barangay ${b?.name || contact.barangay_id} submitted a hotline for verification. Review it in Settings → Emergency Contacts.`,
        link: '/settings?section=contacts',
      }))).catch(() => {});
    }
  }
  async function notifyBarangay(contact, title, body) {
    const { data: lgus } = await supabase.from('User').select('user_id').eq('role', 'lgu').eq('barangay_id', contact.barangay_id);
    if (lgus?.length) await sendNotifications(lgus.map((u) => ({ user_id: u.user_id, type: 'system', read: false, topic: 'requests', category: 'update', title, body, link: '/settings?section=contacts' }))).catch(() => {});
  }

  // ---------------------------------------------------------------- Super Admin
  const admin = [requireAuth, requireRole('admin')];
  app.get('/admin/emergency-contacts', ...admin, async (req, res) => {
    let q = supabase.from('Emergency_Contact').select('*, Barangay(name), Creator:created_by(name), Editor:updated_by(name), Verifier:verified_by(name)').order('created_at', { ascending: true });
    if (req.query.barangay_id === 'platform') q = q.is('barangay_id', null);
    else if (req.query.barangay_id) q = q.eq('barangay_id', Number(req.query.barangay_id));
    let { data, error } = await q;
    if (error && isMissing(error)) ({ data, error } = await supabase.from('Emergency_Contact').select('*, Barangay(name)').order('created_at', { ascending: true }));
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ categories: CATEGORIES, contacts: data, pending: (data || []).filter((c) => c.status === 'pending' || c.pending_changes).length });
  });

  app.post('/admin/emergency-contacts', ...admin, async (req, res) => {
    const f = readFields(req.body || {}, { partial: false });
    if (f.error) return res.status(400).json({ error: f.error });
    const now = new Date().toISOString();
    const row = { ...f.fields, barangay_id: req.body?.barangay_id ? Number(req.body.barangay_id) : null };
    let { data, error } = await supabase.from('Emergency_Contact').insert([{ ...row, status: 'verified', is_active: true, created_by: req.user.user_id, updated_by: req.user.user_id, updated_at: now, verified_by: req.user.user_id, verified_at: now }]).select('*').single();
    if (error && isMissing(error)) ({ data, error } = await supabase.from('Emergency_Contact').insert([{ name: row.name, phone: row.phone, description: row.description || null, barangay_id: row.barangay_id }]).select('*').single());
    if (error) return res.status(500).json({ error: error.message });
    await log(data, 'created', req.user, f.fields);
    broadcast(data.barangay_id);
    return res.status(201).json(data);
  });

  app.patch('/admin/emergency-contacts/:id', ...admin, async (req, res) => {
    const f = readFields(req.body || {}, { partial: true });
    if (f.error) return res.status(400).json({ error: f.error });
    const updates = { ...f.fields };
    if (req.body?.barangay_id !== undefined) updates.barangay_id = req.body.barangay_id ? Number(req.body.barangay_id) : null;
    if (req.body?.is_active !== undefined) updates.is_active = req.body.is_active === true;
    if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });
    const now = new Date().toISOString();
    let { data, error } = await supabase.from('Emergency_Contact').update({ ...updates, updated_by: req.user.user_id, updated_at: now }).eq('contact_id', Number(req.params.id)).select('*').maybeSingle();
    if (error && isMissing(error)) ({ data, error } = await supabase.from('Emergency_Contact').update(f.fields).eq('contact_id', Number(req.params.id)).select('*').maybeSingle());
    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: 'Contact not found' });
    await log(data, 'edited', req.user, updates);
    broadcast(data.barangay_id);
    return res.json(data);
  });

  // Approve or reject a new contact or a pending edit.
  app.post('/admin/emergency-contacts/:id/verify', ...admin, async (req, res) => {
    const approve = req.body?.approve === true;
    const reason = String(req.body?.reason || '').trim().slice(0, 300);
    if (!approve && reason.length < 5) return res.status(400).json({ error: 'Give the barangay a reason (at least 5 characters).' });
    const { data: c } = await supabase.from('Emergency_Contact').select('*').eq('contact_id', Number(req.params.id)).maybeSingle();
    if (!c) return res.status(404).json({ error: 'Contact not found' });
    const now = new Date().toISOString();
    let patch;
    if (c.pending_changes) {
      const { submitted_at, submitted_by, ...changes } = c.pending_changes;
      void submitted_at; void submitted_by;
      patch = approve
        ? { ...changes, pending_changes: null, status: 'verified', verified_by: req.user.user_id, verified_at: now, rejection_reason: null }
        : { pending_changes: null, rejection_reason: reason };
    } else if (c.status === 'pending') {
      patch = approve ? { status: 'verified', verified_by: req.user.user_id, verified_at: now, rejection_reason: null } : { status: 'rejected', rejection_reason: reason };
    } else return res.status(409).json({ error: 'Nothing is waiting for verification on this contact.' });
    const { data, error } = await supabase.from('Emergency_Contact').update(patch).eq('contact_id', c.contact_id).select('*').single();
    if (error) return res.status(500).json({ error: error.message });
    await log(data, approve ? 'approved' : 'rejected', req.user, approve ? null : { reason });
    if (approve) broadcast(data.barangay_id);
    if (data.barangay_id) {
      await notifyBarangay(data, approve ? `Hotline verified: ${data.name}` : `Hotline not approved: ${c.name}`,
        approve ? 'It now shows on residents\' dashboards and in the AI Companion.' : `Reason: ${reason}`);
    }
    return res.json(data);
  });

  app.delete('/admin/emergency-contacts/:id', ...admin, async (req, res) => {
    const { data: c } = await supabase.from('Emergency_Contact').select('*').eq('contact_id', Number(req.params.id)).maybeSingle();
    if (!c) return res.status(404).json({ error: 'Contact not found' });
    const { error } = await supabase.from('Emergency_Contact').delete().eq('contact_id', c.contact_id);
    if (error) return res.status(500).json({ error: error.message });
    await log(c, 'deleted', req.user, { name: c.name, phone: c.phone });
    broadcast(c.barangay_id);
    return res.json({ deleted: true });
  });

  return { visibleFor, myBarangay, CATEGORIES };
}

module.exports = { createEmergencyContacts };
