// AI Crisis Companion support:
//  - "Connect to Psychologist": only psychologists who are ONLINE right now
//    (live presence, never appointment slots). A request opens (or reuses) the
//    private conversation with that psychologist, notifies them in real time,
//    and has a status: pending -> accepted | declined (or cancelled by the resident).
//  - Critical distress incidents (one per conversation within 6 hours, so the
//    same situation is never alerted twice) and trusted-person notifications.
//  - Trusted people are notified only with the resident's consent, with the
//    minimum information (no conversation text), and each attempt is recorded
//    as sent / failed from the real delivery result.

const INCIDENT_WINDOW_MS = 6 * 60 * 60 * 1000;
const isMissing = (e) => /does not exist|schema cache|Could not find|column/i.test(e?.message || '');
const MIGRATION = 'This needs the db/items_11_15.sql migration. Please run it in Supabase.';
const drName = (n) => (/^dr\.?\s/i.test(n || '') ? n : `Dr. ${n}`);

function createCompanionSupport({
  supabase, app, io, requireAuth, requireRole, isOnline, getOwnPsychologistId, sendNotifications,
  postInquiryMessage, writeAudit, sendEmail, photoUrl,
}) {
  // ------------------------------------------------------------ psychologists
  async function onlinePsychologists() {
    const { data: ps } = await supabase.from('Psychologist')
      .select('psychologist_id, user_id, specialties, profile_photo_url, professional_title, User(name, status)')
      .eq('is_verified', true);
    const online = (ps || []).filter((p) => p.user_id && isOnline(p.user_id) && String(p.User?.status || 'active').toLowerCase() === 'active');
    if (!online.length) return [];
    const ids = online.map((p) => p.psychologist_id);
    const now = Date.now();
    const [{ data: live }, { data: pending }] = await Promise.all([
      supabase.from('Booking').select('psychologist_id').in('psychologist_id', ids).eq('status', 'confirmed')
        .lte('schedule', new Date(now).toISOString()).gt('schedule', new Date(now - 60 * 60000).toISOString()),
      supabase.from('Assistance_Request').select('psychologist_id').in('psychologist_id', ids).eq('status', 'pending'),
    ]);
    const busy = new Set((live || []).map((b) => b.psychologist_id));
    const load = new Map(); for (const r of pending || []) load.set(r.psychologist_id, (load.get(r.psychologist_id) || 0) + 1);
    return online.map((p) => ({
      psychologist_id: p.psychologist_id,
      name: p.User?.name || 'Psychologist',
      title: p.professional_title || null,
      specialties: (p.specialties || []).slice(0, 3),
      photo: p.profile_photo_url ? photoUrl(p.profile_photo_url) : null,
      online: true,
      in_session: busy.has(p.psychologist_id),
      pending_requests: load.get(p.psychologist_id) || 0,
    }))
      // Free first, then whoever has the fewest waiting requests.
      .sort((a, b) => Number(a.in_session) - Number(b.in_session) || a.pending_requests - b.pending_requests || a.name.localeCompare(b.name));
  }

  app.get('/crisis-companion/online-psychologists', requireAuth, requireRole('resident'), async (req, res) => {
    try { res.json({ psychologists: await onlinePsychologists(), checked_at: new Date().toISOString() }); } catch (e) { res.status(500).json({ error: e.message }); }
  });

  const publicRequest = (r, psych) => ({
    request_id: r.request_id, status: r.status, urgency: r.urgency, created_at: r.created_at, responded_at: r.responded_at,
    psychologist_id: r.psychologist_id, psychologist_name: psych?.User?.name || psych?.name || null,
  });

  // Resident asks an online psychologist for help.
  app.post('/assistance-requests', requireAuth, requireRole('resident'), async (req, res) => {
    const pid = Number(req.body?.psychologist_id);
    if (!pid) return res.status(400).json({ error: 'Choose a psychologist.' });
    const { data: psych } = await supabase.from('Psychologist').select('psychologist_id, user_id, is_verified, User(name)').eq('psychologist_id', pid).maybeSingle();
    if (!psych?.is_verified) return res.status(404).json({ error: 'Psychologist not found.' });
    if (!isOnline(psych.user_id)) return res.status(409).json({ error: `${drName(psych.User?.name)} just went offline. Please choose someone else, or use the hotlines below.`, code: 'OFFLINE' });
    const urgency = req.body?.urgency === 'critical' ? 'critical' : 'normal';

    // Reuse a request that is still waiting (no duplicates).
    const { data: existing, error: exErr } = await supabase.from('Assistance_Request').select('*')
      .eq('resident_id', req.user.user_id).eq('psychologist_id', pid).eq('status', 'pending').maybeSingle();
    if (exErr && isMissing(exErr)) return res.status(503).json({ error: MIGRATION });
    let request = existing;
    if (!request) {
      const { data, error } = await supabase.from('Assistance_Request').insert([{ resident_id: req.user.user_id, psychologist_id: pid, urgency }]).select('*').single();
      if (error) return res.status(isMissing(error) ? 503 : 500).json({ error: isMissing(error) ? MIGRATION : error.message });
      request = data;
      // The private conversation with this psychologist: the existing thread for
      // this pair is reused (one thread per resident + psychologist), so no
      // duplicate conversations. The first message says why they're writing.
      const note = String(req.body?.note || '').trim().slice(0, 500);
      const body = note || "Hi, I was talking with the OpenUp AI Companion and I'd like to talk with a psychologist, please.";
      const posted = await postInquiryMessage({ residentId: req.user.user_id, psychologistId: pid, senderRole: 'resident', body, senderName: req.user.name });
      if (posted?.error) {
        await supabase.from('Assistance_Request').delete().eq('request_id', request.request_id);
        return res.status(500).json({ error: 'Could not start the conversation. Please try again.' });
      }
      await sendNotifications([{
        user_id: psych.user_id, type: 'system', read: false, topic: 'messages', category: urgency === 'critical' ? 'urgent' : 'action_required', priority: 'high',
        title: urgency === 'critical' ? 'Urgent: a resident needs help now' : 'A resident is asking for help',
        body: 'A resident asked to talk with you from the AI Companion. Accept to reply in Resident Inquiries.',
        link: `/psychologist/inquiries?resident=${req.user.user_id}`,
      }]).catch(() => {});
      io.to(`user-${psych.user_id}`).emit('assistance-request', { ...publicRequest(request, psych), resident_id: req.user.user_id });
      writeAudit({ actor: req.user, action: 'Asked a psychologist for help from the AI Companion', resourceType: 'assistance_request', resourceId: request.request_id });
    }
    return res.status(existing ? 200 : 201).json({ request: publicRequest(request, psych), reused: Boolean(existing), conversation_link: `/messages?psychologist=${pid}` });
  });

  // Resident: my latest requests (to show the status).
  app.get('/assistance-requests/mine', requireAuth, requireRole('resident'), async (req, res) => {
    const { data, error } = await supabase.from('Assistance_Request').select('*, Psychologist(User(name))')
      .eq('resident_id', req.user.user_id).order('created_at', { ascending: false }).limit(5);
    if (error) return res.json({ requests: [], available: !isMissing(error) });
    return res.json({ requests: data.map((r) => publicRequest(r, r.Psychologist)), available: true });
  });

  app.post('/assistance-requests/:id/cancel', requireAuth, requireRole('resident'), async (req, res) => {
    const { data } = await supabase.from('Assistance_Request').update({ status: 'cancelled', responded_at: new Date().toISOString() })
      .eq('request_id', Number(req.params.id)).eq('resident_id', req.user.user_id).eq('status', 'pending').select('*, Psychologist(user_id)').maybeSingle();
    if (!data) return res.status(404).json({ error: 'No waiting request to cancel.' });
    if (data.Psychologist?.user_id) io.to(`user-${data.Psychologist.user_id}`).emit('assistance-request-updated', { request_id: data.request_id, status: 'cancelled' });
    return res.json({ status: 'cancelled' });
  });

  // Psychologist: requests waiting for me.
  app.get('/psychologists/me/assistance-requests', requireAuth, requireRole('psychologist'), async (req, res) => {
    const pid = await getOwnPsychologistId(req.user.user_id);
    const { data, error } = await supabase.from('Assistance_Request').select('*').eq('psychologist_id', pid).eq('status', 'pending').order('created_at', { ascending: true });
    if (error) return res.json({ requests: [] });
    return res.json({ requests: data.map((r) => ({ ...publicRequest(r), resident_id: r.resident_id })) });
  });

  app.post('/assistance-requests/:id/respond', requireAuth, requireRole('psychologist'), async (req, res) => {
    const pid = await getOwnPsychologistId(req.user.user_id);
    const accept = req.body?.accept === true;
    const { data, error } = await supabase.from('Assistance_Request')
      .update({ status: accept ? 'accepted' : 'declined', responded_at: new Date().toISOString() })
      .eq('request_id', Number(req.params.id)).eq('psychologist_id', pid).eq('status', 'pending').select('*').maybeSingle();
    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(409).json({ error: 'This request was already answered or cancelled.' });
    const name = req.user.name || 'The psychologist';
    io.to(`user-${data.resident_id}`).emit('assistance-request-updated', { request_id: data.request_id, status: data.status, psychologist_id: pid, psychologist_name: name });
    await sendNotifications([{
      user_id: data.resident_id, type: 'system', read: false, topic: 'messages', category: accept ? 'success' : 'update', priority: accept ? 'high' : 'normal',
      title: accept ? `${drName(name)} accepted your request` : `${drName(name)} can't take your request right now`,
      body: accept ? 'Open Messages to talk with them now.' : 'You can ask another online psychologist from the AI Companion, or use the hotlines there.',
      link: accept ? `/messages?psychologist=${pid}` : '/crisis-companion',
    }]).catch(() => {});
    return res.json({ request: publicRequest(data), conversation_link: `/psychologist/inquiries?resident=${data.resident_id}` });
  });

  // ------------------------------------------------------------ incidents
  // Records a concern / critical incident for this conversation (deduplicated)
  // and sends any automatic trusted-person alerts the resident agreed to.
  async function recordIncident(user, conversationId, level) {
    const since = new Date(Date.now() - INCIDENT_WINDOW_MS).toISOString();
    let q = supabase.from('Crisis_Incident').select('*').eq('user_id', user.user_id).gte('detected_at', since).order('detected_at', { ascending: false }).limit(1);
    if (conversationId) q = q.eq('conversation_id', conversationId);
    const { data: recent, error } = await q;
    if (error) return { incident: null, available: false, alerts: [] };
    let incident = recent?.[0];
    let escalated = false;
    if (incident) {
      const patch = { last_seen_at: new Date().toISOString() };
      if (level === 'critical' && incident.level !== 'critical') { patch.level = 'critical'; escalated = true; }
      await supabase.from('Crisis_Incident').update(patch).eq('incident_id', incident.incident_id);
      incident = { ...incident, ...patch };
    } else {
      const { data } = await supabase.from('Crisis_Incident').insert([{ user_id: user.user_id, conversation_id: conversationId || null, level }]).select('*').single();
      incident = data;
      escalated = level === 'critical';
    }
    let alerts = [];
    if (incident && escalated) {
      // Automatic alerts only for contacts the resident set to "notify automatically".
      const { data: contacts } = await supabase.from('Trusted_Contact').select('*').eq('user_id', user.user_id).eq('notify_consent', true).eq('auto_notify_critical', true);
      for (const c of contacts || []) alerts.push(await alertContact(user, c, incident.incident_id, true));
    }
    return { incident, available: true, alerts };
  }

  // One alert per contact per incident. Minimum information: who, that they
  // may need support now, and emergency numbers. Never conversation content.
  async function alertContact(user, contact, incidentId, automatic) {
    if (incidentId) {
      const { data: dup } = await supabase.from('Crisis_Alert').select('alert_id, status').eq('contact_id', contact.contact_id).eq('incident_id', incidentId).in('status', ['sent', 'pending']).limit(1);
      if (dup?.length) return { contact_id: contact.contact_id, name: contact.name, status: dup[0].status, duplicate: true };
    }
    const { data: row, error } = await supabase.from('Crisis_Alert')
      .insert([{ user_id: user.user_id, contact_id: contact.contact_id, delivered: false, status: 'pending', incident_id: incidentId || null, automatic, channel: contact.email ? 'email' : (contact.phone ? 'sms' : null) }])
      .select('*').single();
    if (error) return { contact_id: contact.contact_id, name: contact.name, status: 'failed', error: isMissing(error) ? MIGRATION : error.message };
    const first = String(user.name || 'Someone you know').split(' ')[0];
    let result;
    if (contact.email) {
      const text = `Hi ${contact.name || ''},\n\n${first} listed you as a trusted person on OpenUp and asked us to let you know that they are going through a very difficult time right now and may need support.\n\nPlease reach out to ${first} as soon as you can. If you believe they are in immediate danger, call 911 or the NCMH Crisis Hotline 1553 (free, 24/7).\n\nThis message does not include anything they wrote. OpenUp sent it because ${first} agreed that you may be contacted.\n\n— OpenUp`;
      result = await sendEmail({ to: contact.email, toName: contact.name, subject: `${first} may need your support`, text });
    } else {
      result = { ok: false, error: 'Text messages (SMS) are not available yet, so this contact could not be notified automatically. Please call them directly.' };
    }
    const patch = result.ok
      ? { status: 'sent', delivered: true, sent_at: new Date().toISOString(), error: null }
      : { status: 'failed', delivered: false, error: String(result.error).slice(0, 300) };
    await supabase.from('Crisis_Alert').update(patch).eq('alert_id', row.alert_id);
    writeAudit({ actor: user, action: `Trusted-person alert ${patch.status}${automatic ? ' (automatic)' : ''}`, resourceType: 'crisis_alert', resourceId: row.alert_id, outcome: result.ok ? 'success' : 'failure' });
    return { alert_id: row.alert_id, contact_id: contact.contact_id, name: contact.name, status: patch.status, channel: row.channel, error: result.ok ? null : patch.error };
  }

  // Resident-triggered alert (needs the contact's notification consent).
  app.post('/trusted-contacts/:id/alert', requireAuth, async (req, res) => {
    const { data: contact } = await supabase.from('Trusted_Contact').select('*').eq('contact_id', Number(req.params.id)).maybeSingle();
    if (!contact) return res.status(404).json({ error: 'Contact not found' });
    if (contact.user_id !== req.user.user_id) return res.status(403).json({ error: 'This is not your contact' });
    if ('notify_consent' in contact && !contact.notify_consent) {
      return res.status(409).json({ error: `Turn on "May notify ${contact.name}" for this contact first (Profile → Trusted contacts).`, code: 'NO_CONSENT' });
    }
    let incidentId = Number(req.body?.incident_id) || null;
    if (incidentId) {
      const { data: inc } = await supabase.from('Crisis_Incident').select('incident_id').eq('incident_id', incidentId).eq('user_id', req.user.user_id).maybeSingle();
      if (!inc) incidentId = null;
    }
    const out = await alertContact(req.user, contact, incidentId, false);
    return res.status(out.status === 'failed' && !out.alert_id ? 500 : 201).json({ ...out, contact_name: contact.name });
  });

  // Update a contact, including the notification consent.
  app.patch('/trusted-contacts/:id', requireAuth, async (req, res) => {
    const { data: contact } = await supabase.from('Trusted_Contact').select('*').eq('contact_id', Number(req.params.id)).maybeSingle();
    if (!contact) return res.status(404).json({ error: 'Contact not found' });
    if (contact.user_id !== req.user.user_id) return res.status(403).json({ error: 'This is not your contact' });
    const b = req.body || {};
    const u = {};
    for (const k of ['name', 'relationship', 'phone', 'email']) if (b[k] !== undefined) u[k] = String(b[k] || '').trim().slice(0, 160) || null;
    if (u.name === null) return res.status(400).json({ error: 'Name is required' });
    if (u.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u.email)) return res.status(400).json({ error: 'Enter a valid email address' });
    const phone = u.phone !== undefined ? u.phone : contact.phone; const email = u.email !== undefined ? u.email : contact.email;
    if (!phone && !email) return res.status(400).json({ error: 'Add a phone number or an email' });
    if (b.notify_consent !== undefined) { u.notify_consent = b.notify_consent === true; u.notify_consent_at = u.notify_consent ? new Date().toISOString() : null; if (!u.notify_consent) u.auto_notify_critical = false; }
    if (b.auto_notify_critical !== undefined) {
      if (b.auto_notify_critical === true && !(u.notify_consent ?? contact.notify_consent)) return res.status(400).json({ error: 'Allow notifications for this contact first.' });
      u.auto_notify_critical = b.auto_notify_critical === true;
    }
    const { data, error } = await supabase.from('Trusted_Contact').update(u).eq('contact_id', contact.contact_id).select('*').single();
    if (error) return res.status(isMissing(error) ? 503 : 500).json({ error: isMissing(error) ? MIGRATION : error.message });
    writeAudit({ actor: req.user, action: 'Updated a trusted contact', resourceType: 'trusted_contact', resourceId: contact.contact_id });
    return res.json(data);
  });

  // Recent alert attempts and their real status (for the resident).
  app.get('/trusted-contacts/alerts', requireAuth, async (req, res) => {
    const { data, error } = await supabase.from('Crisis_Alert').select('alert_id, contact_id, status, channel, error, created_at, sent_at, automatic, Trusted_Contact(name)')
      .eq('user_id', req.user.user_id).order('created_at', { ascending: false }).limit(10);
    if (error) return res.json({ alerts: [] });
    return res.json({ alerts: data });
  });

  return { recordIncident, alertContact, onlinePsychologists };
}

module.exports = { createCompanionSupport };
