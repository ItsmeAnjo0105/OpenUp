// Resident personal subscriptions -- OpenUp Basic (free), Plus (P99/month),
// Premium (P199/month). Residents only. Separate from the barangay (LGU)
// subscription and Care Credits: nothing here reads or writes Budget,
// Care_Credit, Booking or Payment, so barangay-sponsored consultation benefits
// are never affected by a personal plan starting, changing or ending.
//
// Payments
//   'demo'      DEMO_PAYMENTS=true and no PayMongo key: clearly-labelled demo
//               payments (payment_method 'demo'); nothing is charged.
//   'paymongo'  PayMongo Checkout; access starts only after the server confirms
//               the payment with PayMongo (never from the browser redirect).
//   Premium access is granted only by applyPaid(), after a confirmed payment.
//
// Monthly auto-renewal
//   At the end of each period an auto-renewing plan is renewed for another
//   month. In demo mode the renewal is a demo payment. With PayMongo (once set
//   up) GCash/Maya cannot be charged automatically, so the renewal becomes
//   "Pending Payment" with a 3-day grace period and a pay-now link; recurring
//   card charges can be added when PayMongo Subscriptions is enabled.
//   A reminder is sent 3 days before every renewal or expiry.
//
// Ending a plan never deletes anything: journals, check-ins, assessments and
// all other records stay. Crisis help, hotlines, check-ins and booking a
// psychologist are never part of a paid plan.

// Fallback when Resident_Plan (db/plan_details.sql) is not set up; the live,
// admin-editable plans are read by getPlans().
const PLAN_DEFAULTS = { duration_months: 1, billing_type: 'recurring', suggested_for: null };
const DEFAULT_PLANS = {
  basic: { key: 'basic', name: 'OpenUp Basic', description: 'Essential mental wellness support, free for every resident.', price: 0, ai_daily: 25, features: [], is_featured: false, is_active: true, badge_label: 'Most popular', ...PLAN_DEFAULTS },
  plus: { key: 'plus', name: 'OpenUp Plus', description: 'More tools to understand your wellness and build healthy habits.', price: 99, ai_daily: 200, features: [], is_featured: true, is_active: true, badge_label: 'Most popular', ...PLAN_DEFAULTS },
  premium: { key: 'premium', name: 'OpenUp Premium', description: 'The most complete set of insights, reports and reflection tools.', price: 199, ai_daily: null, features: [], is_featured: false, is_active: true, badge_label: 'Most popular', ...PLAN_DEFAULTS }, // ai_daily null = unlimited
};
// "1 month", "3 months", "1 year"
const periodText = (m) => (m === 12 ? '1 year' : `${m} month${m === 1 ? '' : 's'}`);
// Frozen copy of the plan on each payment, so later edits never rewrite history.
const planSnapshot = (p) => ({ key: p.key, name: p.name, price: p.price, duration_months: p.duration_months, billing_type: p.billing_type, ai_daily: p.ai_daily, features: p.features, captured_at: new Date().toISOString() });
const RANK = { basic: 0, plus: 1, premium: 2 };
const REMINDER_DAYS = 3;
const GRACE_DAYS = 3;
const DAY = 86400000;
const MIGRATION = 'Subscriptions are being set up. Please try again later.';
const missing = (e) => /Resident_Subscription|schema cache|does not exist/i.test(e?.message || '');
const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const phDay = (d) => new Date(d).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'long' });

// Same day N months later (31 Jan + 1 -> 28/29 Feb).
function addMonth(date, months = 1) {
  const d = new Date(date);
  const day = d.getUTCDate();
  const r = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()));
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
}

// The plan a resident is entitled to right now.
function planOf(sub, now = Date.now()) {
  if (!sub) return 'basic';
  const end = sub.current_period_end ? new Date(sub.current_period_end).getTime() : 0;
  if (sub.status === 'active' && end > now) return sub.plan;
  if (sub.status === 'past_due' && sub.grace_until && new Date(sub.grace_until).getTime() > now) return sub.plan;
  return 'basic';
}

// What the resident sees as the status.
function displayStatus(sub, now = Date.now()) {
  if (!sub) return 'basic';
  const end = sub.current_period_end ? new Date(sub.current_period_end).getTime() : 0;
  if (sub.status === 'pending_payment') return 'pending_payment';
  if (sub.status === 'past_due') return 'pending_payment';
  if (sub.status === 'active' && end > now) {
    if (sub.cancel_at_period_end) return end - now <= REMINDER_DAYS * DAY ? 'expiring_soon' : 'cancelled';
    return 'active';
  }
  if (sub.status === 'cancelled') return 'cancelled';
  return 'expired';
}

function createResidentSubscriptions({ supabase, app, requireAuth, requireRole, sendNotifications, writeAudit, paymentMode, paymongoRequest, frontendUrl }) {
  const resident = [requireAuth, requireRole('resident')];

  // Admin-editable plans (Resident_Plan), cached for 30 s.
  let planCache = { at: 0, value: null };
  async function getPlans(force = false) {
    if (!force && planCache.value && Date.now() - planCache.at < 30000) return planCache.value;
    const { data, error } = await supabase.from('Resident_Plan').select('*');
    if (error || !data?.length) { planCache = { at: Date.now(), value: DEFAULT_PLANS }; return DEFAULT_PLANS; }
    const value = { ...DEFAULT_PLANS };
    for (const p of data) {
      value[p.plan_key] = {
        key: p.plan_key, name: p.name, description: p.description || '', price: Number(p.price),
        ai_daily: p.ai_daily_limit == null ? null : Number(p.ai_daily_limit), features: p.features || [],
        is_featured: Boolean(p.is_featured), is_active: p.plan_key === 'basic' ? true : Boolean(p.is_active),
        duration_months: Number(p.duration_months) || 1, billing_type: p.billing_type === 'one_time' ? 'one_time' : 'recurring',
        badge_label: p.badge_label ?? DEFAULT_PLANS[p.plan_key]?.badge_label ?? null, suggested_for: p.suggested_for || null,
      };
    }
    planCache = { at: Date.now(), value };
    return value;
  }
  const notify = (userId, title, body) => sendNotifications([{ user_id: userId, type: 'system', title, body, link: '/resident/subscription', read: false }]).catch(() => {});
  const event = (residentId, ev, fromPlan, toPlan, note) => supabase.from('Resident_Subscription_Event').insert([{ resident_id: residentId, event: ev, from_plan: fromPlan || null, to_plan: toPlan || null, note: note || null }]).then(() => {});

  async function insertPayment(row) {
    const r = await supabase.from('Resident_Subscription_Payment').insert([row]).select('*').single();
    if (r.error && /plan_snapshot|schema cache/i.test(r.error.message)) {
      const { plan_snapshot: _omit, ...slim } = row;
      return supabase.from('Resident_Subscription_Payment').insert([slim]).select('*').single();
    }
    return r;
  }

  async function getSub(residentId) {
    const { data, error } = await supabase.from('Resident_Subscription').select('*').eq('resident_id', residentId).maybeSingle();
    if (error) throw error;
    return data;
  }
  async function updateSub(residentId, patch) {
    const { data, error } = await supabase.from('Resident_Subscription').update({ ...patch, updated_at: new Date().toISOString() }).eq('resident_id', residentId).select('*').maybeSingle();
    if (error) throw error;
    return data;
  }

  // Marks a pending payment paid (once) and grants exactly what it paid for.
  async function applyPaid(paymentId, method) {
    const PLANS = await getPlans();
    const now = new Date();
    const reference = `OPS-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${String(paymentId).padStart(5, '0')}`;
    const { data: pay, error } = await supabase.from('Resident_Subscription_Payment')
      .update({ status: 'paid', paid_at: now.toISOString(), reference, payment_method: method })
      .eq('payment_id', paymentId).eq('status', 'pending').select('*').maybeSingle();
    if (error) throw error;
    if (!pay) return null; // already handled
    const sub = await getSub(pay.resident_id);
    const before = planOf(sub);
    const plan = PLANS[pay.plan];
    let patch;
    if (pay.kind === 'upgrade') {
      patch = { plan: pay.plan, price: plan.price, status: 'active', pending_plan: null, cancel_at_period_end: false, auto_renew: true, cancelled_at: null, payment_method: method };
    } else if (pay.kind === 'renewal') {
      patch = { plan: pay.plan, price: Number(pay.amount) || plan.price, status: 'active', current_period_start: pay.period_start, current_period_end: pay.period_end, next_billing_date: pay.period_end, pending_plan: null, grace_until: null, payment_method: method };
    } else {
      const months = pay.plan_snapshot?.duration_months || plan.duration_months || 1;
      const recurring = (pay.plan_snapshot?.billing_type || plan.billing_type) !== 'one_time';
      const end = addMonth(now, months);
      await supabase.from('Resident_Subscription_Payment').update({ period_start: now.toISOString(), period_end: end.toISOString() }).eq('payment_id', paymentId);
      patch = {
        plan: pay.plan, price: Number(pay.amount) || plan.price, status: 'active', auto_renew: recurring, cancel_at_period_end: false, pending_plan: null,
        started_at: sub?.started_at && sub.status === 'active' ? sub.started_at : now.toISOString(),
        current_period_start: now.toISOString(), current_period_end: end.toISOString(), next_billing_date: end.toISOString(),
        grace_until: null, cancelled_at: null, renewal_reminder_for: null, payment_method: method,
      };
    }
    const updated = await updateSub(pay.resident_id, patch);
    const demo = ''; // residents are not shown that a payment was a demo one
    if (pay.kind === 'renewal') {
      await event(pay.resident_id, 'renewed', before, pay.plan, `${peso(pay.amount)} · ${reference}${demo}`);
      notify(pay.resident_id, `Your ${plan.name} membership was renewed`, `Renewed until ${phDay(updated.current_period_end)} for ${peso(pay.amount)}${demo}.`);
    } else {
      await event(pay.resident_id, pay.kind === 'upgrade' ? 'upgraded' : 'subscribed', before, pay.plan, `${peso(pay.amount)} · ${reference}${demo}`);
      notify(pay.resident_id, `Your ${plan.name} membership is now active`, `Congratulations! Your ${plan.name} membership is now active. Enjoy your additional wellness features!`);
    }
    return { payment: { ...pay }, subscription: updated };
  }

  // Renewals, reminders, grace periods and expiry for one subscription. Runs
  // whenever the resident opens their plan and every 15 minutes for everyone.
  async function process(sub) {
    if (!sub) return sub;
    const PLANS = await getPlans();
    const now = Date.now();
    const mode = paymentMode();
    const end = sub.current_period_end ? new Date(sub.current_period_end).getTime() : 0;
    let current = sub;

    if (current.status === 'active' && end && end <= now) {
      if (current.cancel_at_period_end || !current.auto_renew) {
        current = await updateSub(current.resident_id, { status: 'expired' });
        await event(current.resident_id, 'expired', current.plan, 'basic', 'Plan ended; back to OpenUp Basic. All personal records kept.');
        notify(current.resident_id, 'Your premium membership has ended', 'Your premium membership has expired. You are now using OpenUp Basic. Your personal wellness records remain safe.');
        return current;
      }
      // Monthly auto-renewal.
      const plan = current.pending_plan || current.plan;
      const nextEnd = addMonth(new Date(end), PLANS[plan].duration_months || 1);
      const { data: pay } = await insertPayment({
        resident_id: current.resident_id, plan, kind: 'renewal', amount: PLANS[plan].price, status: 'pending',
        period_start: new Date(end).toISOString(), period_end: nextEnd.toISOString(), plan_snapshot: planSnapshot(PLANS[plan]),
      });
      if (mode === 'demo') {
        const r = await applyPaid(pay.payment_id, 'demo');
        return r?.subscription || current;
      }
      current = await updateSub(current.resident_id, { status: 'past_due', grace_until: new Date(end + GRACE_DAYS * DAY).toISOString() });
      notify(current.resident_id, 'Your membership renewal is due', `Please complete your ${peso(PLANS[plan].price)} renewal by ${phDay(current.grace_until)} to keep ${PLANS[plan].name}. Your records stay safe either way.`);
      return current;
    }

    if (current.status === 'past_due' && current.grace_until && new Date(current.grace_until).getTime() <= now) {
      await supabase.from('Resident_Subscription_Payment').update({ status: 'cancelled', failure_reason: 'Renewal not paid in time' })
        .eq('resident_id', current.resident_id).eq('status', 'pending').eq('kind', 'renewal');
      current = await updateSub(current.resident_id, { status: 'expired', grace_until: null });
      await event(current.resident_id, 'expired', current.plan, 'basic', 'Renewal was not paid; back to OpenUp Basic. All personal records kept.');
      notify(current.resident_id, 'Your premium membership has ended', 'Your premium membership has expired. You are now using OpenUp Basic. Your personal wellness records remain safe.');
      return current;
    }

    // Reminder 3 days before a renewal or an expiry (once per period).
    if (current.status === 'active' && end > now && end - now <= REMINDER_DAYS * DAY && current.renewal_reminder_for !== current.current_period_end) {
      const plan = PLANS[current.pending_plan || current.plan];
      if (current.cancel_at_period_end || !current.auto_renew) {
        notify(current.resident_id, `Your ${PLANS[current.plan].name} membership ends soon`, `Your ${PLANS[current.plan].name} subscription will expire on ${phDay(end)}. You can renew to continue enjoying your premium features.`);
      } else {
        notify(current.resident_id, `${plan.name} renews on ${phDay(end)}`, `Your membership renews automatically for ${peso(plan.price)} (${periodText(plan.duration_months || 1)}). You can cancel anytime before then from Subscription Plans.`);
      }
      current = await updateSub(current.resident_id, { renewal_reminder_for: current.current_period_end });
    }
    return current;
  }

  async function processAll() {
    try {
      const soon = new Date(Date.now() + REMINDER_DAYS * DAY).toISOString();
      const { data } = await supabase.from('Resident_Subscription').select('*').in('status', ['active', 'past_due']).lte('current_period_end', soon);
      for (const s of data || []) { try { await process(s); } catch (e) { console.error('[subscriptions]', e.message); } }
    } catch { /* table not created yet */ }
  }
  const timer = setInterval(processAll, 15 * 60 * 1000);
  timer.unref?.();
  setTimeout(processAll, 20000).unref?.();

  // Exposed for the AI companion's daily limit.
  async function entitlement(residentId) {
    try { return planOf(await process(await getSub(residentId))); } catch { return 'basic'; }
  }

  async function aiUsedToday(userId) {
    const startPh = new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })}T00:00:00+08:00`).toISOString();
    const { count } = await supabase.from('Crisis_Message')
      .select('message_id, Crisis_Conversation!inner(user_id)', { count: 'exact', head: true })
      .eq('Crisis_Conversation.user_id', userId).eq('role', 'user').gte('created_at', startPh);
    return count || 0;
  }

  // ---------------------------------------------------------------------------
  // Resident routes
  // ---------------------------------------------------------------------------
  app.get('/resident/subscription', ...resident, async (req, res) => {
    const PLANS = await getPlans();
    const uid = req.user.user_id;
    let sub;
    try { sub = await process(await getSub(uid)); } catch (e) {
      if (missing(e)) return res.json({ available: false, mode: paymentMode(), plan: 'basic', plans: PLANS });
      return res.status(500).json({ error: e.message });
    }
    const [{ data: payments }, { data: events }, { count: credits }, used] = await Promise.all([
      supabase.from('Resident_Subscription_Payment').select('payment_id, plan, kind, amount, status, period_start, period_end, payment_method, reference, failure_reason, created_at, paid_at').eq('resident_id', uid).order('created_at', { ascending: false }).limit(24),
      supabase.from('Resident_Subscription_Event').select('event, from_plan, to_plan, note, created_at').eq('resident_id', uid).order('created_at', { ascending: false }).limit(24),
      supabase.from('Care_Credit').select('credit_id', { count: 'exact', head: true }).eq('resident_id', uid).eq('status', 'available'),
      aiUsedToday(uid).catch(() => 0),
    ]);
    const plan = planOf(sub);
    const pendingPayment = (payments || []).find((p) => p.status === 'pending') || null;
    res.json({
      available: true,
      mode: paymentMode(),
      plan,
      status: displayStatus(sub),
      subscription: sub ? {
        plan: sub.plan, price: Number(sub.price), status: sub.status, auto_renew: sub.auto_renew, cancel_at_period_end: sub.cancel_at_period_end,
        pending_plan: sub.pending_plan, started_at: sub.started_at, current_period_start: sub.current_period_start,
        current_period_end: sub.current_period_end, next_billing_date: sub.auto_renew && !sub.cancel_at_period_end ? sub.next_billing_date : null,
        grace_until: sub.grace_until, cancelled_at: sub.cancelled_at, payment_method: sub.payment_method,
      } : null,
      pending_payment: pendingPayment,
      payments: payments || [],
      events: events || [],
      plans: PLANS,
      ai: { limit: PLANS[plan].ai_daily, used_today: used },
      barangay_benefits: { available_care_credits: credits || 0 },
    });
  });

  // POST /resident/subscription/checkout { plan, accept_terms: true }
  app.post('/resident/subscription/checkout', ...resident, async (req, res) => {
    const PLANS = await getPlans();
    const uid = req.user.user_id;
    const target = req.body?.plan;
    if (!['plus', 'premium'].includes(target)) return res.status(400).json({ error: 'Choose OpenUp Plus or Premium.' });
    if (req.body?.accept_terms !== true) return res.status(400).json({ error: 'Please agree to the plan terms first.' });
    if (!PLANS[target].is_active) return res.status(409).json({ error: `${PLANS[target].name} is not available right now.` });
    const mode = paymentMode();
    if (mode === 'none') return res.status(503).json({ error: 'Online payment is not set up yet.' });
    let sub;
    try { sub = await process(await getSub(uid)); } catch (e) { return res.status(missing(e) ? 503 : 500).json({ error: missing(e) ? MIGRATION : e.message }); }
    const current = planOf(sub);
    if (RANK[target] <= RANK[current]) {
      return res.status(409).json({ error: current === target ? `You already have ${PLANS[target].name}.` : 'To move to a lower plan, use Change plan — it takes effect at the end of your paid month.' });
    }

    // Any older unpaid checkout is replaced by this one.
    await supabase.from('Resident_Subscription_Payment').update({ status: 'cancelled', failure_reason: 'Replaced by a new checkout' }).eq('resident_id', uid).eq('status', 'pending');

    let kind = 'new';
    let amount = PLANS[target].price;
    if (current === 'plus' && target === 'premium') {
      // Fair upgrade: pay only the price difference for the days left this month.
      kind = 'upgrade';
      const start = new Date(sub.current_period_start).getTime();
      const end = new Date(sub.current_period_end).getTime();
      const left = Math.max(0, end - Date.now()) / Math.max(1, end - start);
      amount = Math.max(1, Math.round((PLANS.premium.price - PLANS.plus.price) * left));
    } else if (!sub) {
      const { error } = await supabase.from('Resident_Subscription').insert([{ resident_id: uid, plan: target, price: PLANS[target].price, status: 'pending_payment' }]);
      if (error) return res.status(missing(error) ? 503 : 500).json({ error: missing(error) ? MIGRATION : error.message });
    } else {
      await updateSub(uid, { plan: target, price: PLANS[target].price, status: 'pending_payment', pending_plan: null, cancel_at_period_end: false, grace_until: null });
    }

    const { data: pay, error } = await insertPayment({
      resident_id: uid, plan: target, kind, amount, status: 'pending',
      period_start: kind === 'upgrade' ? sub.current_period_start : null, period_end: kind === 'upgrade' ? sub.current_period_end : null,
      plan_snapshot: planSnapshot(PLANS[target]),
    });
    if (error) return res.status(500).json({ error: error.message });

    if (mode === 'demo') return res.status(201).json({ payment_id: pay.payment_id, amount: Number(pay.amount), kind, mode });
    try {
      const session = await paymongoRequest('POST', '/checkout_sessions', { data: { attributes: {
        send_email_receipt: true, show_description: true, show_line_items: true,
        line_items: [{ currency: 'PHP', amount: Math.round(Number(pay.amount) * 100), name: `${PLANS[target].name} — ${kind === 'upgrade' ? 'upgrade for the rest of this period' : periodText(PLANS[target].duration_months)}`, quantity: 1 }],
        payment_method_types: ['card', 'gcash', 'paymaya'],
        success_url: `${frontendUrl()}/resident/subscription?payment=${pay.payment_id}`,
        cancel_url: `${frontendUrl()}/resident/subscription?payment=${pay.payment_id}&cancelled=1`,
      } } });
      await supabase.from('Resident_Subscription_Payment').update({ paymongo_checkout_session_id: session.data.id }).eq('payment_id', pay.payment_id);
      res.status(201).json({ payment_id: pay.payment_id, amount: Number(pay.amount), kind, mode, checkout_url: session.data.attributes.checkout_url });
    } catch (e) {
      res.status(502).json({ error: e.message });
    }
  });

  async function ownPendingPayment(req, res) {
    const id = Number(req.params.id);
    const { data: pay } = await supabase.from('Resident_Subscription_Payment').select('*').eq('payment_id', id).maybeSingle();
    if (!pay || pay.resident_id !== req.user.user_id) { res.status(404).json({ error: 'Payment not found.' }); return null; }
    return pay;
  }

  // Demo payments only (never with a real payment provider configured).
  app.post('/resident/subscription/payments/:id/demo-pay', ...resident, async (req, res) => {
    if (paymentMode() !== 'demo') return res.status(403).json({ error: 'Demo payments are not enabled.' });
    const pay = await ownPendingPayment(req, res); if (!pay) return undefined;
    if (pay.status !== 'pending') return res.status(409).json({ error: 'This payment is no longer pending.' });
    if (req.body?.outcome === 'fail') {
      await supabase.from('Resident_Subscription_Payment').update({ status: 'failed', failure_reason: 'Demo: the payment was declined' }).eq('payment_id', pay.payment_id);
      await event(pay.resident_id, 'payment_failed', null, pay.plan, `${peso(pay.amount)} (demo)`);
      return res.json({ status: 'failed', error: 'The payment was declined (demo). You were not upgraded. You can try again.' });
    }
    const r = await applyPaid(pay.payment_id, 'demo');
    res.json({ status: 'paid', demo: true, plan: r?.subscription?.plan, reference: r?.payment?.reference });
  });

  // After returning from PayMongo: ask PayMongo (the source of truth) whether it was paid.
  app.get('/resident/subscription/payments/:id/sync', ...resident, async (req, res) => {
    const pay = await ownPendingPayment(req, res); if (!pay) return undefined;
    if (pay.status !== 'pending' || !pay.paymongo_checkout_session_id) return res.json({ status: pay.status });
    try {
      const session = await paymongoRequest('GET', `/checkout_sessions/${pay.paymongo_checkout_session_id}`);
      const paid = (session.data.attributes.payments || []).some((p) => p.attributes?.status === 'paid');
      if (!paid) return res.json({ status: 'pending' });
      await applyPaid(pay.payment_id, 'paymongo');
      res.json({ status: 'paid' });
    } catch (e) {
      res.status(502).json({ error: e.message });
    }
  });

  // A pay-now link for a pending renewal (PayMongo mode).
  app.post('/resident/subscription/payments/:id/checkout', ...resident, async (req, res) => {
    const PLANS = await getPlans();
    const pay = await ownPendingPayment(req, res); if (!pay) return undefined;
    if (pay.status !== 'pending') return res.status(409).json({ error: 'This payment is no longer pending.' });
    if (paymentMode() === 'demo') return res.json({ payment_id: pay.payment_id, amount: Number(pay.amount), mode: 'demo' });
    if (paymentMode() !== 'paymongo') return res.status(503).json({ error: 'Online payment is not set up yet.' });
    try {
      const session = await paymongoRequest('POST', '/checkout_sessions', { data: { attributes: {
        send_email_receipt: true, show_line_items: true,
        line_items: [{ currency: 'PHP', amount: Math.round(Number(pay.amount) * 100), name: `${PLANS[pay.plan].name} — renewal (${periodText(PLANS[pay.plan].duration_months)})`, quantity: 1 }],
        payment_method_types: ['card', 'gcash', 'paymaya'],
        success_url: `${frontendUrl()}/resident/subscription?payment=${pay.payment_id}`,
        cancel_url: `${frontendUrl()}/resident/subscription?payment=${pay.payment_id}&cancelled=1`,
      } } });
      await supabase.from('Resident_Subscription_Payment').update({ paymongo_checkout_session_id: session.data.id }).eq('payment_id', pay.payment_id);
      res.json({ checkout_url: session.data.attributes.checkout_url });
    } catch (e) { res.status(502).json({ error: e.message }); }
  });

  // Give up on an unpaid first checkout (back to Basic; nothing charged).
  app.post('/resident/subscription/cancel-pending', ...resident, async (req, res) => {
    const uid = req.user.user_id;
    await supabase.from('Resident_Subscription_Payment').update({ status: 'cancelled', failure_reason: 'Cancelled before paying' }).eq('resident_id', uid).eq('status', 'pending').neq('kind', 'renewal');
    const sub = await getSub(uid).catch(() => null);
    if (sub?.status === 'pending_payment') {
      if (sub.current_period_end && new Date(sub.current_period_end) > new Date()) await updateSub(uid, { status: 'active' });
      else await updateSub(uid, { status: 'cancelled' });
    }
    res.json({ ok: true });
  });

  // Downgrade or cancel: takes effect at the end of the paid month -- paid access is kept until then.
  app.post('/resident/subscription/change', ...resident, async (req, res) => {
    const PLANS = await getPlans();
    const uid = req.user.user_id;
    const to = req.body?.to;
    if (!['plus', 'basic'].includes(to)) return res.status(400).json({ error: 'Choose OpenUp Plus or Basic.' });
    if (req.body?.confirm !== true) return res.status(400).json({ error: 'Please confirm the change.' });
    let sub;
    try { sub = await process(await getSub(uid)); } catch (e) { return res.status(missing(e) ? 503 : 500).json({ error: missing(e) ? MIGRATION : e.message }); }
    const current = planOf(sub);
    if (current === 'basic') return res.status(409).json({ error: 'You are already on OpenUp Basic.' });
    if (RANK[to] >= RANK[current]) return res.status(409).json({ error: 'That is not a lower plan.' });
    const until = phDay(sub.current_period_end);
    if (to === 'basic') {
      await updateSub(uid, { cancel_at_period_end: true, auto_renew: false, pending_plan: null, cancelled_at: new Date().toISOString() });
      await event(uid, 'cancelled', current, 'basic', `Access continues until ${until}; it will not renew.`);
      notify(uid, `${PLANS[current].name} cancelled`, `Your membership will not renew. You keep ${PLANS[current].name} features until ${until}, then move to OpenUp Basic. Your records stay safe.`);
    } else {
      await updateSub(uid, { pending_plan: 'plus', cancel_at_period_end: false, auto_renew: true });
      await event(uid, 'downgrade_scheduled', current, 'plus', `Premium until ${until}, then Plus at ${peso(PLANS.plus.price)}/month.`);
      notify(uid, 'Plan change scheduled', `You keep OpenUp Premium until ${until}. After that your plan becomes OpenUp Plus at ${peso(PLANS.plus.price)}/month.`);
    }
    writeAudit({ actor: req.user, action: to === 'basic' ? 'Cancelled personal subscription' : 'Scheduled personal plan downgrade', resourceType: 'resident_subscription', resourceId: uid });
    res.json({ ok: true, effective: sub.current_period_end });
  });

  // Undo a cancellation or a scheduled downgrade before the period ends.
  app.post('/resident/subscription/resume', ...resident, async (req, res) => {
    const uid = req.user.user_id;
    let sub;
    try { sub = await process(await getSub(uid)); } catch (e) { return res.status(missing(e) ? 503 : 500).json({ error: missing(e) ? MIGRATION : e.message }); }
    if (planOf(sub) === 'basic' || sub.status !== 'active') return res.status(409).json({ error: 'There is no active membership to keep.' });
    if ((await getPlans())[sub.plan]?.billing_type === 'one_time') return res.status(409).json({ error: 'This plan is a one-time payment and does not renew automatically. You can subscribe again when it ends.' });
    await updateSub(uid, { cancel_at_period_end: false, auto_renew: true, pending_plan: null, cancelled_at: null });
    await event(uid, 'resumed', sub.plan, sub.plan, 'Auto-renewal turned back on.');
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // Super Admin: read-only view of plans and transactions (no wellness data).
  // ---------------------------------------------------------------------------
  app.get('/admin/resident-subscriptions', requireAuth, requireRole('admin'), async (req, res) => {
    const [subs, pays] = await Promise.all([
      supabase.from('Resident_Subscription').select('resident_id, plan, price, status, auto_renew, cancel_at_period_end, pending_plan, current_period_end, payment_method, User(name)').order('updated_at', { ascending: false }).limit(200),
      supabase.from('Resident_Subscription_Payment').select('payment_id, resident_id, plan, kind, amount, status, payment_method, reference, created_at, paid_at, User(name)').order('created_at', { ascending: false }).limit(100),
    ]);
    if (subs.error) return missing(subs.error) ? res.json({ available: false }) : res.status(500).json({ error: subs.error.message });
    const now = Date.now();
    const rows = (subs.data || []).map((s) => ({ ...s, entitled_plan: planOf(s, now), display_status: displayStatus(s, now), name: s.User?.name, User: undefined }));
    const monthStart = new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }).slice(0, 7)}-01T00:00:00+08:00`).getTime();
    const paidThisMonth = (pays.data || []).filter((p) => p.status === 'paid' && new Date(p.paid_at).getTime() >= monthStart);
    writeAudit({ actor: req.user, action: 'Viewed resident subscription transactions', resourceType: 'resident_subscription' });
    res.json({
      available: true,
      mode: paymentMode(),
      summary: {
        plus: rows.filter((r) => r.entitled_plan === 'plus').length,
        premium: rows.filter((r) => r.entitled_plan === 'premium').length,
        pending: rows.filter((r) => r.display_status === 'pending_payment').length,
        cancelling: rows.filter((r) => ['cancelled', 'expiring_soon'].includes(r.display_status)).length,
        collected_this_month: paidThisMonth.filter((p) => p.payment_method !== 'demo').reduce((a, p) => a + Number(p.amount), 0),
        demo_this_month: paidThisMonth.filter((p) => p.payment_method === 'demo').reduce((a, p) => a + Number(p.amount), 0),
      },
      subscriptions: rows,
      payments: (pays.data || []).map((p) => ({ ...p, name: p.User?.name, User: undefined })),
    });
  });

  app.get('/admin/resident-plans', requireAuth, requireRole('admin'), async (req, res) => {
    const { error } = await supabase.from('Resident_Plan').select('plan_key').limit(1);
    const { error: colErr } = await supabase.from('Resident_Plan').select('duration_months, billing_type, badge_label, suggested_for').limit(1);
    res.json({ editable: !error, full_editing: !colErr, plans: await getPlans(true) });
  });

  // PATCH /admin/resident-plans/:key -- name, description, price, AI daily limit,
  // benefits, Most popular, availability. Basic always stays free and available.
  // A new price applies to new subscriptions and the next renewal only.
  app.patch('/admin/resident-plans/:key', requireAuth, requireRole('admin'), async (req, res) => {
    const key = req.params.key;
    if (!['basic', 'plus', 'premium'].includes(key)) return res.status(404).json({ error: 'Plan not found.' });
    const b = req.body || {};
    const patch = { updated_at: new Date().toISOString() };
    if (b.name !== undefined) {
      const name = String(b.name).trim();
      if (name.length < 3 || name.length > 40) return res.status(400).json({ error: 'Name must be 3–40 characters.' });
      patch.name = name;
    }
    if (b.description !== undefined) patch.description = String(b.description).trim().slice(0, 200) || null;
    if (b.price !== undefined) {
      const price = Number(b.price);
      if (key === 'basic' ? price !== 0 : !(price >= 1 && price <= 100000)) return res.status(400).json({ error: key === 'basic' ? 'OpenUp Basic must stay free.' : 'Price must be between ₱1 and ₱100,000.' });
      patch.price = Math.round(price * 100) / 100;
    }
    if (b.ai_daily_limit !== undefined) {
      if (b.ai_daily_limit === null) patch.ai_daily_limit = null;
      else {
        const n = Number(b.ai_daily_limit);
        if (!Number.isInteger(n) || n < 1 || n > 10000) return res.status(400).json({ error: 'AI daily limit must be 1–10,000 messages, or unlimited.' });
        patch.ai_daily_limit = n;
      }
    }
    if (b.features !== undefined) {
      if (!Array.isArray(b.features)) return res.status(400).json({ error: 'Benefits must be a list.' });
      patch.features = b.features.map((x) => String(x).trim().slice(0, 80)).filter(Boolean).slice(0, 12);
    }
    if (b.duration_months !== undefined && key !== 'basic') {
      const m = Number(b.duration_months);
      if (!Number.isInteger(m) || m < 1 || m > 12) return res.status(400).json({ error: 'Duration must be 1–12 months.' });
      patch.duration_months = m;
    }
    if (b.billing_type !== undefined && key !== 'basic') {
      if (!['recurring', 'one_time'].includes(b.billing_type)) return res.status(400).json({ error: 'Payment type must be recurring or one-time.' });
      patch.billing_type = b.billing_type;
    }
    if (b.badge_label !== undefined) patch.badge_label = String(b.badge_label || '').trim().slice(0, 24) || null;
    if (b.suggested_for !== undefined) patch.suggested_for = String(b.suggested_for || '').trim().slice(0, 120) || null;
    if (b.is_featured !== undefined) patch.is_featured = Boolean(b.is_featured);
    if (b.is_active !== undefined) {
      if (key === 'basic' && !b.is_active) return res.status(400).json({ error: 'OpenUp Basic must stay available.' });
      patch.is_active = Boolean(b.is_active);
    }
    const { data, error } = await supabase.from('Resident_Plan').update(patch).eq('plan_key', key).select('*').maybeSingle();
    if (error) {
      if (/duration_months|billing_type|badge_label|suggested_for|schema cache/i.test(error.message)) return res.status(503).json({ error: 'Run db/subscription_plan_management.sql in Supabase to save duration, payment type, badge and "Suggested for".' });
      return res.status(missing(error) || /Resident_Plan/.test(error.message) ? 503 : 500).json({ error: /Resident_Plan/.test(error.message) ? 'Run db/plan_details.sql to make resident plans editable.' : error.message });
    }
    if (!data) return res.status(404).json({ error: 'Plan not found.' });
    // Only one "Most popular" resident plan at a time.
    if (patch.is_featured) await supabase.from('Resident_Plan').update({ is_featured: false }).neq('plan_key', key);
    planCache = { at: 0, value: null };
    writeAudit({ actor: req.user, action: `Edited resident plan ${key}`, resourceType: 'resident_plan', resourceId: key });
    const { error: colErr } = await supabase.from('Resident_Plan').select('duration_months').limit(1);
    res.set('X-Plan-Columns', colErr ? 'missing' : 'ok');
    res.json({ plans: await getPlans(true) });
  });

  return { entitlement, aiUsedToday, getPlans, planOf, process, processAll };
}

module.exports = { createResidentSubscriptions, DEFAULT_PLANS, planOf, displayStatus, addMonth };
