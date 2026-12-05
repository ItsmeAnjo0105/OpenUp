// Super Admin finances: subscription earnings (Resident + Barangay/LGU), Care
// Credit allocations, psychologist session earnings, trends, transaction
// history and PDF / Excel reports. Every number is computed here, on the
// server, from the real payment records, by ONE function (computeFinance) that
// the dashboard, the Reports page and the exports all use -- so they always match.
//
// Rules
//  - Received = verified/paid only. Pending, failed, cancelled and refunded are
//    shown separately and never counted as earnings.
//  - LGU subscription: Care Credit allocation = plan Care Credits x peso value
//    per credit (setting). Platform earnings = gross - allocation - other
//    deductions (setting %). It can be negative when a plan gives more credits
//    than it costs; that is shown, not hidden.
//  - Resident subscription: no Care Credits are included in resident plans, so
//    allocation is 0; other deductions as configured.
//  - Sessions: the stored split on each payment (platform_fee / payout) is used,
//    so a commission change never rewrites history. Sessions paid with a Care
//    Credit are funded by the LGU allocation already collected, so they are
//    NOT added again to gross collections (no double counting) -- their
//    commission is still platform earnings.
//  - Amounts are rounded to centavos once, at the end of each sum.

const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');

const SETTINGS = {
  session_commission_pct: { def: 20, min: 0, max: 100, label: 'Session commission (%)' },
  care_credit_peso_value: { def: 1, min: 0, max: 1000, label: 'Peso value of one Care Credit' },
  subscription_other_deduction_pct: { def: 0, min: 0, max: 100, label: 'Other subscription deductions (%)' },
  session_other_deduction_pct: { def: 0, min: 0, max: 100, label: 'Other session deductions (%)' },
};
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pct = (part, whole) => (whole > 0 ? r2((part / whole) * 100) : 0);
const peso = (n) => `₱${r2(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ymd = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
const periodKey = (d, g) => {
  const s = ymd(d); const y = s.slice(0, 4); const m = Number(s.slice(5, 7));
  if (g === 'year') return y;
  if (g === 'quarter') return `${y}-Q${Math.ceil(m / 3)}`;
  return s.slice(0, 7);
};

function createFinance({ supabase, app, requireAuth, requireRole, writeAudit, fetchAllRows }) {
  const admin = [requireAuth, requireRole('admin')];

  async function getSettings() {
    const { data } = await supabase.from('Platform_Setting').select('key, value, updated_at').in('key', Object.keys(SETTINGS));
    const out = {};
    for (const [k, s] of Object.entries(SETTINGS)) {
      const row = (data || []).find((x) => x.key === k);
      const v = row ? Number(row.value) : NaN;
      out[k] = Number.isFinite(v) ? v : s.def;
    }
    return out;
  }

  const all = (build) => (fetchAllRows ? fetchAllRows(build) : build().then((r) => r.data || []));

  // ---------------------------------------------------------------- core
  async function computeFinance({ from, to, accountType = 'all', granularity = 'month' } = {}) {
    const settings = await getSettings();
    const fromMs = from ? new Date(`${from}T00:00:00+08:00`).getTime() : -Infinity;
    const toMs = to ? new Date(`${to}T23:59:59.999+08:00`).getTime() : Infinity;
    const inRange = (d) => { const t = new Date(d).getTime(); return t >= fromMs && t <= toMs; };

    const [lguReqs, resPays, sessPays, residentSubs, lguSubs, barangays, users] = await Promise.all([
      all(() => supabase.from('Subscription_Request').select('request_id, barangay_id, plan_name, price, care_credits, kind, status, payment_status, payment_amount, payment_reference, payment_verified_at, requested_at, approved_at, cancelled_at')).catch(() => []),
      all(() => supabase.from('Resident_Subscription_Payment').select('payment_id, resident_id, plan, kind, amount, status, payment_method, reference, created_at, paid_at, failure_reason')).catch(() => []),
      all(() => supabase.from('Payment').select('payment_id, booking_id, amount, platform_fee, psychologist_payout, status, payment_method, receipt_no, created_at, paid_at, Booking(psychologist_id, Psychologist(User(name)))')).catch(() => []),
      all(() => supabase.from('Resident_Subscription').select('plan, status')).catch(() => []),
      all(() => supabase.from('Subscription').select('barangay_id, plan_name, status, price')).catch(() => []),
      supabase.from('Barangay').select('barangay_id, name').then((r) => r.data || []),
      Promise.resolve(null),
    ]);
    void users;
    const brgy = new Map(barangays.map((b) => [b.barangay_id, b.name]));
    const residentIds = [...new Set(resPays.map((p) => p.resident_id))];
    const { data: resUsers } = residentIds.length ? await supabase.from('User').select('user_id, name').in('user_id', residentIds) : { data: [] };
    const resName = new Map((resUsers || []).map((u) => [u.user_id, u.name]));
    const { data: resPlans } = await supabase.from('Resident_Plan').select('plan_key, name');
    const resPlanName = new Map((resPlans || []).map((p) => [p.plan_key, p.name]));

    // ----- subscription transactions (one row per payment)
    const tx = [];
    for (const q of lguReqs) {
      const verified = q.payment_status === 'verified';
      let status;
      if (q.payment_status === 'not_required') continue; // free plans: no payment
      if (verified && q.status === 'cancelled') status = 'cancelled'; // paid then cancelled before activation: refunded outside the app
      else if (verified) status = 'paid';
      else if (q.status === 'rejected') status = 'failed';
      else if (q.status === 'cancelled') status = 'cancelled';
      else status = 'pending';
      const gross = r2(verified ? (q.payment_amount ?? q.price) : q.price);
      const date = q.payment_verified_at || q.approved_at || q.requested_at;
      const counted = status === 'paid';
      const alloc = r2((Number(q.care_credits) || 0) * settings.care_credit_peso_value);
      const other = r2(gross * settings.subscription_other_deduction_pct / 100);
      tx.push({
        reference: q.payment_reference || `SUB-REQ-${q.request_id}`, id: `lgu-${q.request_id}`, account_type: 'lgu',
        account_name: `Barangay ${brgy.get(q.barangay_id) || q.barangay_id}`, plan: q.plan_name || 'LGU plan', kind: q.kind || 'subscription',
        gross, care_credit_allocation: counted ? alloc : 0, other_deductions: counted ? other : 0,
        platform_earnings: counted ? r2(gross - alloc - other) : 0, earnings_pct: counted ? pct(gross - alloc - other, gross) : 0,
        allocation_planned: alloc, payment_method: 'Bank / manual transfer (verified by admin)', status, date,
      });
    }
    for (const p of resPays) {
      const status = p.status; // paid | pending | failed | cancelled
      const counted = status === 'paid';
      const gross = r2(p.amount);
      const other = r2(gross * settings.subscription_other_deduction_pct / 100);
      tx.push({
        reference: p.reference || `RSP-${p.payment_id}`, id: `res-${p.payment_id}`, account_type: 'resident',
        account_name: resName.get(p.resident_id) || `Resident #${p.resident_id}`, plan: resPlanName.get(p.plan) || p.plan, kind: p.kind,
        gross, care_credit_allocation: 0, other_deductions: counted ? other : 0,
        platform_earnings: counted ? r2(gross - other) : 0, earnings_pct: counted ? pct(gross - other, gross) : 0,
        allocation_planned: 0, payment_method: p.payment_method === 'paymongo' ? 'PayMongo' : p.payment_method === 'demo' ? 'Demo payment' : (p.payment_method || '—'),
        status, date: p.paid_at || p.created_at,
      });
    }
    // De-duplicate by reference (a payment recorded twice is counted once).
    const seen = new Set();
    const transactions = tx.filter((t) => (seen.has(t.reference) ? false : (seen.add(t.reference), true)))
      .filter((t) => inRange(t.date) && (accountType === 'all' || t.account_type === accountType))
      .sort((a, b) => new Date(b.date) - new Date(a.date));

    const subSummary = (rows) => {
      const paid = rows.filter((t) => t.status === 'paid');
      const gross = r2(paid.reduce((s, t) => s + t.gross, 0));
      const alloc = r2(paid.reduce((s, t) => s + t.care_credit_allocation, 0));
      const other = r2(paid.reduce((s, t) => s + t.other_deductions, 0));
      const earn = r2(gross - alloc - other);
      const by = (st) => rows.filter((t) => t.status === st);
      const plans = {};
      for (const t of paid) { const p = (plans[t.plan] ||= { plan: t.plan, transactions: 0, gross: 0, earnings: 0 }); p.transactions += 1; p.gross = r2(p.gross + t.gross); p.earnings = r2(p.earnings + t.platform_earnings); }
      return {
        gross, care_credit_allocation: alloc, other_deductions: other, platform_earnings: earn,
        earnings_pct: pct(earn, gross), allocation_pct: pct(alloc, gross),
        successful_transactions: paid.length,
        pending: { count: by('pending').length, amount: r2(by('pending').reduce((s, t) => s + t.gross, 0)) },
        failed: { count: by('failed').length, amount: r2(by('failed').reduce((s, t) => s + t.gross, 0)) },
        refunded: { count: by('refunded').length, amount: r2(by('refunded').reduce((s, t) => s + t.gross, 0)) },
        cancelled: { count: by('cancelled').length, amount: r2(by('cancelled').reduce((s, t) => s + t.gross, 0)) },
        plans: Object.values(plans).sort((a, b) => b.gross - a.gross),
      };
    };
    const residentTx = transactions.filter((t) => t.account_type === 'resident');
    const lguTx = transactions.filter((t) => t.account_type === 'lgu');
    const countStatus = (rows, key = 'status') => rows.reduce((m, r) => { m[r[key]] = (m[r[key]] || 0) + 1; return m; }, {});

    // ----- sessions
    const sessions = sessPays.filter((p) => inRange(p.paid_at || p.created_at));
    const paidS = sessions.filter((p) => p.status === 'paid');
    const cashS = paidS.filter((p) => p.payment_method !== 'care_credit');
    const creditS = paidS.filter((p) => p.payment_method === 'care_credit');
    const sum = (rows, k) => r2(rows.reduce((s, p) => s + (Number(p[k]) || 0), 0));
    const sGross = sum(paidS, 'amount');
    const sCommission = sum(paidS, 'platform_fee');
    const sPayout = sum(paidS, 'psychologist_payout');
    const sOther = r2(sPayout * settings.session_other_deduction_pct / 100);
    const byPsych = {};
    for (const p of paidS) {
      const name = p.Booking?.Psychologist?.User?.name || 'Psychologist';
      const e = (byPsych[name] ||= { psychologist: name, sessions: 0, gross: 0, commission: 0, net: 0 });
      e.sessions += 1; e.gross = r2(e.gross + Number(p.amount)); e.commission = r2(e.commission + Number(p.platform_fee));
      e.net = r2(e.net + Number(p.psychologist_payout) * (1 - settings.session_other_deduction_pct / 100));
    }
    const sBy = (st) => sessions.filter((p) => p.status === st);
    const sessionSummary = {
      successful_payments: paidS.length,
      gross: sGross,
      paid_by_resident: sum(cashS, 'amount'),
      paid_by_care_credit: sum(creditS, 'amount'),
      commission_pct_configured: settings.session_commission_pct,
      commission_pct_effective: pct(sCommission, sGross),
      platform_commission: sCommission,
      other_deductions: sOther,
      psychologist_net: r2(sPayout - sOther),
      pending: { count: sBy('pending').length, amount: sum(sBy('pending'), 'amount') },
      failed: { count: sBy('failed').length, amount: sum(sBy('failed'), 'amount') },
      refunded: { count: sBy('refunded').length, amount: sum(sBy('refunded'), 'amount') },
      cancelled: { count: sBy('cancelled').length, amount: sum(sBy('cancelled'), 'amount') },
      by_psychologist: Object.values(byPsych).sort((a, b) => b.gross - a.gross),
    };

    const resident = subSummary(residentTx);
    const lgu = subSummary(lguTx);
    const subscriptions = subSummary(transactions);
    const includeSessions = accountType === 'all' || accountType === 'sessions';
    const combined = {
      resident_subscription_earnings: resident.platform_earnings,
      lgu_subscription_earnings: lgu.platform_earnings,
      session_commission: includeSessions ? sessionSummary.platform_commission : 0,
      care_credit_allocations: subscriptions.care_credit_allocation,
      other_deductions: r2(subscriptions.other_deductions + (includeSessions ? sessionSummary.other_deductions : 0)),
      // New money received: subscription payments + sessions paid by residents (not Care Credit-funded ones).
      gross_collections: r2(subscriptions.gross + (includeSessions ? sessionSummary.paid_by_resident : 0)),
      platform_earnings: r2(subscriptions.platform_earnings + (includeSessions ? sessionSummary.platform_commission : 0)),
      psychologist_net: includeSessions ? sessionSummary.psychologist_net : 0,
    };
    combined.platform_earnings_pct = pct(combined.platform_earnings, combined.gross_collections);

    // ----- trends
    const trend = {};
    const bucket = (k) => (trend[k] ||= { period: k, resident_gross: 0, lgu_gross: 0, care_credit_allocation: 0, subscription_earnings: 0, session_revenue: 0, session_commission: 0, platform_earnings: 0 });
    for (const t of transactions.filter((x) => x.status === 'paid')) {
      const b = bucket(periodKey(t.date, granularity));
      b[t.account_type === 'lgu' ? 'lgu_gross' : 'resident_gross'] = r2(b[t.account_type === 'lgu' ? 'lgu_gross' : 'resident_gross'] + t.gross);
      b.care_credit_allocation = r2(b.care_credit_allocation + t.care_credit_allocation);
      b.subscription_earnings = r2(b.subscription_earnings + t.platform_earnings);
      b.platform_earnings = r2(b.platform_earnings + t.platform_earnings);
    }
    if (includeSessions) {
      for (const p of paidS) {
        const b = bucket(periodKey(p.paid_at || p.created_at, granularity));
        b.session_revenue = r2(b.session_revenue + Number(p.amount));
        b.session_commission = r2(b.session_commission + Number(p.platform_fee));
        b.platform_earnings = r2(b.platform_earnings + Number(p.platform_fee));
      }
    }
    const trends = Object.values(trend).sort((a, b) => a.period.localeCompare(b.period));

    const renewals = transactions.filter((t) => t.status === 'paid' && /renewal/.test(t.kind)).length;
    return {
      period: { from: from || null, to: to || null, account_type: accountType, granularity },
      generated_at: new Date().toISOString(),
      settings,
      subscriptions, resident, lgu,
      subscription_status: {
        resident: countStatus(residentSubs),
        lgu: countStatus(lguSubs),
        renewals,
        cancellations: transactions.filter((t) => t.status === 'cancelled').length,
      },
      sessions: includeSessions ? sessionSummary : null,
      combined, trends, transactions,
    };
  }

  const params = (q) => ({
    from: /^\d{4}-\d{2}-\d{2}$/.test(q.from || '') ? q.from : undefined,
    to: /^\d{4}-\d{2}-\d{2}$/.test(q.to || '') ? q.to : undefined,
    accountType: ['all', 'resident', 'lgu', 'sessions'].includes(q.account_type) ? q.account_type : 'all',
    granularity: ['month', 'quarter', 'year'].includes(q.granularity) ? q.granularity : 'month',
  });

  // ---------------------------------------------------------------- routes
  app.get('/admin/finance/overview', ...admin, async (req, res) => {
    try {
      const f = await computeFinance(params(req.query));
      const { transactions, ...rest } = f;
      res.json({ ...rest, transaction_count: transactions.length });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // Transaction history with search / filters / sort / paging.
  app.get('/admin/finance/transactions', ...admin, async (req, res) => {
    try {
      const f = await computeFinance(params(req.query));
      let rows = f.transactions;
      const q = String(req.query.q || '').trim().toLowerCase();
      if (q) rows = rows.filter((t) => `${t.reference} ${t.account_name} ${t.plan}`.toLowerCase().includes(q));
      if (req.query.plan) rows = rows.filter((t) => t.plan === req.query.plan);
      if (req.query.status) rows = rows.filter((t) => t.status === req.query.status);
      const sortKey = ['date', 'gross', 'platform_earnings', 'account_name'].includes(req.query.sort) ? req.query.sort : 'date';
      const dir = req.query.dir === 'asc' ? 1 : -1;
      rows = [...rows].sort((a, b) => (sortKey === 'account_name' ? a.account_name.localeCompare(b.account_name) : sortKey === 'date' ? new Date(a.date) - new Date(b.date) : a[sortKey] - b[sortKey]) * dir);
      const size = Math.min(100, Number(req.query.page_size) || 20);
      const page = Math.max(1, Number(req.query.page) || 1);
      res.json({ total: rows.length, page, page_size: size, rows: rows.slice((page - 1) * size, page * size), plans: [...new Set(f.transactions.map((t) => t.plan))].sort() });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  app.get('/admin/finance/settings', ...admin, async (req, res) => {
    const settings = await getSettings();
    const { data: changes } = await supabase.from('Financial_Setting_Change').select('*, User:changed_by(name)').order('changed_at', { ascending: false }).limit(20);
    res.json({ settings, meta: SETTINGS, changes: changes || [] });
  });

  app.patch('/admin/finance/settings', ...admin, async (req, res) => {
    const reason = String(req.body?.reason || '').trim().slice(0, 300);
    if (reason.length < 5) return res.status(400).json({ error: 'Give a short reason for this change (at least 5 characters).' });
    const current = await getSettings();
    const changes = [];
    for (const [k, s] of Object.entries(SETTINGS)) {
      if (req.body?.[k] === undefined) continue;
      const v = Number(req.body[k]);
      if (!Number.isFinite(v) || v < s.min || v > s.max) return res.status(400).json({ error: `${s.label} must be between ${s.min} and ${s.max}.` });
      if (r2(v) !== r2(current[k])) changes.push([k, r2(v)]);
    }
    if (!changes.length) return res.status(400).json({ error: 'Nothing changed.' });
    for (const [k, v] of changes) {
      const { error } = await supabase.from('Platform_Setting').upsert({ key: k, value: String(v), description: SETTINGS[k].label, updated_at: new Date().toISOString() });
      if (error) return res.status(500).json({ error: error.message });
      const { error: logErr } = await supabase.from('Financial_Setting_Change').insert([{ key: k, old_value: String(current[k]), new_value: String(v), changed_by: req.user.user_id, reason }]);
      if (logErr && /Financial_Setting_Change/.test(logErr.message)) return res.status(503).json({ error: 'Financial settings need the db/items_11_15.sql migration.' });
      writeAudit({ actor: req.user, action: `Changed ${SETTINGS[k].label} from ${current[k]} to ${v}`, resourceType: 'platform_setting', resourceId: k });
    }
    res.json({ settings: await getSettings() });
  });

  // ---------------------------------------------------------------- exports
  app.get('/admin/finance/report', ...admin, async (req, res) => {
    const format = req.query.format === 'xlsx' ? 'xlsx' : 'pdf';
    let f;
    try { f = await computeFinance(params(req.query)); } catch (e) { return res.status(500).json({ error: e.message }); }
    const label = `${f.period.from || 'start'}_to_${f.period.to || ymd(new Date())}`;
    const name = `openup-financial-report_${f.period.account_type}_${label}.${format}`;
    writeAudit({ actor: req.user, action: `Generated financial report (${format.toUpperCase()}, ${f.period.from || 'all time'} – ${f.period.to || 'today'}, ${f.period.account_type})`, resourceType: 'report', resourceId: null });
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.setHeader('Cache-Control', 'no-store');
    if (format === 'xlsx') {
      const wb = await buildWorkbook(f);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      await wb.xlsx.write(res);
      return res.end();
    }
    res.setHeader('Content-Type', 'application/pdf');
    const doc = buildPdf(f, req.user);
    doc.pipe(res);
    doc.end();
    return undefined;
  });

  function periodText(f) {
    return `${f.period.from ? ymd(`${f.period.from}T12:00:00+08:00`) : 'All records'} – ${f.period.to || ymd(new Date())}`;
  }

  async function buildWorkbook(f) {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'OpenUp'; wb.created = new Date();
    const money = '"₱"#,##0.00';
    const sum = wb.addWorksheet('Summary');
    sum.columns = [{ width: 46 }, { width: 22 }, { width: 14 }];
    sum.addRow(['OpenUp Financial Report']).font = { bold: true, size: 14 };
    sum.addRow(['Reporting period', periodText(f)]);
    sum.addRow(['Account type', f.period.account_type]);
    sum.addRow(['Generated', new Date(f.generated_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })]);
    sum.addRow([]);
    const sec = (title, rows) => {
      sum.addRow([title]).font = { bold: true };
      for (const [k, v, isPct] of rows) { const r = sum.addRow([k, v]); r.getCell(2).numFmt = isPct ? '0.00"%"' : money; }
      sum.addRow([]);
    };
    sec('Combined', [
      ['Gross collections', f.combined.gross_collections], ['Care Credit allocations', f.combined.care_credit_allocations],
      ['Other deductions', f.combined.other_deductions], ['Platform earnings', f.combined.platform_earnings],
      ['Platform earnings %', f.combined.platform_earnings_pct, true], ['Psychologist net earnings', f.combined.psychologist_net],
    ]);
    for (const [t, s] of [['Resident subscriptions', f.resident], ['Barangay/LGU subscriptions', f.lgu]]) {
      sec(t, [['Gross payments (received)', s.gross], ['Care Credit allocation', s.care_credit_allocation], ['Other deductions', s.other_deductions],
        ['Platform earnings', s.platform_earnings], ['Platform earnings %', s.earnings_pct, true], ['Care Credit allocation %', s.allocation_pct, true]]);
    }
    if (f.sessions) {
      sec('Psychologist sessions', [['Gross session revenue', f.sessions.gross], ['Paid by residents', f.sessions.paid_by_resident], ['Paid with Care Credits', f.sessions.paid_by_care_credit],
        ['Platform commission', f.sessions.platform_commission], ['Commission % (configured)', f.sessions.commission_pct_configured, true], ['Other deductions', f.sessions.other_deductions], ['Psychologist net earnings', f.sessions.psychologist_net]]);
    }
    const tx = wb.addWorksheet('Subscription transactions');
    tx.columns = [
      { header: 'Reference', key: 'reference', width: 22 }, { header: 'Account', key: 'account_name', width: 28 }, { header: 'Type', key: 'account_type', width: 12 },
      { header: 'Plan', key: 'plan', width: 18 }, { header: 'Gross', key: 'gross', width: 14, style: { numFmt: money } },
      { header: 'Care Credit allocation', key: 'care_credit_allocation', width: 20, style: { numFmt: money } }, { header: 'Other deductions', key: 'other_deductions', width: 16, style: { numFmt: money } },
      { header: 'Platform earnings', key: 'platform_earnings', width: 18, style: { numFmt: money } }, { header: 'Earnings %', key: 'earnings_pct', width: 12 },
      { header: 'Payment method', key: 'payment_method', width: 30 }, { header: 'Status', key: 'status', width: 12 }, { header: 'Date', key: 'date', width: 14 },
    ];
    tx.getRow(1).font = { bold: true };
    for (const t of f.transactions) tx.addRow({ ...t, account_type: t.account_type === 'lgu' ? 'Barangay/LGU' : 'Resident', date: ymd(t.date) });
    const tr = wb.addWorksheet('Trends');
    tr.columns = ['period', 'resident_gross', 'lgu_gross', 'care_credit_allocation', 'subscription_earnings', 'session_revenue', 'session_commission', 'platform_earnings']
      .map((k) => ({ header: k.replace(/_/g, ' '), key: k, width: 20, style: k === 'period' ? {} : { numFmt: money } }));
    tr.getRow(1).font = { bold: true };
    for (const t of f.trends) tr.addRow(t);
    if (f.sessions) {
      const ps = wb.addWorksheet('Psychologist earnings');
      ps.columns = [{ header: 'Psychologist', key: 'psychologist', width: 28 }, { header: 'Sessions', key: 'sessions', width: 10 }, { header: 'Gross', key: 'gross', width: 14, style: { numFmt: money } }, { header: 'Platform commission', key: 'commission', width: 18, style: { numFmt: money } }, { header: 'Net earnings', key: 'net', width: 14, style: { numFmt: money } }];
      ps.getRow(1).font = { bold: true };
      for (const p of f.sessions.by_psychologist) ps.addRow(p);
    }
    return wb;
  }

  function buildPdf(f, user) {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: 'OpenUp Financial Report', Author: 'OpenUp' } });
    const ink = '#1c2420'; const muted = '#5b6660'; const brand = '#2f5d50';
    doc.fillColor(brand).font('Helvetica-Bold').fontSize(18).text('OpenUp Financial Report');
    doc.fillColor(muted).font('Helvetica').fontSize(10)
      .text(`Reporting period: ${periodText(f)}   ·   Account type: ${f.period.account_type}`)
      .text(`Generated: ${new Date(f.generated_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })} by ${user?.name || 'Super Admin'}`);
    doc.moveDown(0.8);
    const table = (title, rows) => {
      if (doc.y > 700) doc.addPage();
      doc.fillColor(ink).font('Helvetica-Bold').fontSize(12).text(title).moveDown(0.3);
      for (const [k, v] of rows) {
        const y = doc.y;
        doc.font('Helvetica').fontSize(10).fillColor(muted).text(k, 48, y, { width: 300 });
        doc.fillColor(ink).text(v, 350, y, { width: 197, align: 'right' });
        doc.moveDown(0.25);
      }
      doc.moveDown(0.6);
    };
    table('Combined platform overview', [
      ['Gross collections', peso(f.combined.gross_collections)], ['Care Credit allocations', peso(f.combined.care_credit_allocations)],
      ['Other deductions', peso(f.combined.other_deductions)], ['Actual platform earnings', peso(f.combined.platform_earnings)],
      ['Platform earnings %', `${f.combined.platform_earnings_pct}%`], ['Psychologist net earnings', peso(f.combined.psychologist_net)],
    ]);
    for (const [t, s] of [['Resident subscriptions', f.resident], ['Barangay/LGU subscriptions', f.lgu]]) {
      table(t, [['Gross payments received', peso(s.gross)], ['Care Credit allocation', `${peso(s.care_credit_allocation)} (${s.allocation_pct}%)`], ['Other deductions', peso(s.other_deductions)],
        ['Actual platform earnings', `${peso(s.platform_earnings)} (${s.earnings_pct}%)`], ['Successful transactions', String(s.successful_transactions)],
        ['Pending / failed / cancelled', `${s.pending.count} / ${s.failed.count} / ${s.cancelled.count}`]]);
    }
    if (f.sessions) {
      table('Psychologist sessions', [['Successful session payments', String(f.sessions.successful_payments)], ['Gross session revenue', peso(f.sessions.gross)],
        ['  paid by residents', peso(f.sessions.paid_by_resident)], ['  paid with Care Credits', peso(f.sessions.paid_by_care_credit)],
        ['Platform commission', `${peso(f.sessions.platform_commission)} (configured ${f.sessions.commission_pct_configured}%)`], ['Other deductions', peso(f.sessions.other_deductions)],
        ['Psychologist net earnings', peso(f.sessions.psychologist_net)], ['Pending / refunded / cancelled', `${f.sessions.pending.count} / ${f.sessions.refunded.count} / ${f.sessions.cancelled.count}`]]);
    }
    if (f.trends.length) {
      table(`Trend by ${f.period.granularity}`, f.trends.map((t) => [t.period, `gross ${peso(t.resident_gross + t.lgu_gross + t.session_revenue)} · earnings ${peso(t.platform_earnings)}`]));
    }
    doc.addPage();
    doc.fillColor(ink).font('Helvetica-Bold').fontSize(12).text(`Subscription transactions (${f.transactions.length})`).moveDown(0.4);
    const cols = [[48, 80, 'Reference'], [130, 120, 'Account'], [252, 70, 'Plan'], [324, 60, 'Gross'], [386, 60, 'Credits'], [448, 60, 'Earnings'], [510, 45, 'Status']];
    const header = () => { const y = doc.y; doc.font('Helvetica-Bold').fontSize(8).fillColor(muted); for (const [x, w, h] of cols) doc.text(h, x, y, { width: w }); doc.moveDown(0.4); };
    header();
    doc.font('Helvetica').fontSize(8).fillColor(ink);
    for (const t of f.transactions) {
      if (doc.y > 770) { doc.addPage(); header(); doc.font('Helvetica').fontSize(8).fillColor(ink); }
      const y = doc.y;
      const vals = [t.reference, `${t.account_name} (${t.account_type === 'lgu' ? 'LGU' : 'Resident'})`, t.plan, peso(t.gross), peso(t.care_credit_allocation), peso(t.platform_earnings), t.status];
      cols.forEach(([x, w], i) => doc.text(String(vals[i]), x, y, { width: w, ellipsis: true, lineBreak: false }));
      doc.moveDown(0.55);
    }
    doc.moveDown(1).fillColor(muted).fontSize(8).text('Only verified/paid payments are counted as received. Care Credit allocations are not platform earnings. Sessions paid with Care Credits are funded by LGU allocations and are not counted again in gross collections.', 48, doc.y, { width: 500 });
    return doc;
  }

  return { computeFinance, getSettings };
}

module.exports = { createFinance };
