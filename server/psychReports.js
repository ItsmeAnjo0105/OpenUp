// Psychologist Reports: sessions, earnings and payment history for ONE
// psychologist (the signed-in one), over a chosen date range.
//
// Money rules (they follow the existing payment flow; nothing is recalculated):
//   * Each Payment row already stores amount (gross), platform_fee and
//     psychologist_payout (net), set when the appointment was accepted.
//   * A booking can have several Payment rows (an expired pending one, then a
//     new one). Exactly ONE is used per booking -- paid > refunded > pending >
//     cancelled, newest first -- so nothing is ever counted twice.
//   * Earned = the payment is 'paid' AND the session was marked completed
//     (completed_at). Paid-but-not-completed, pending, refunded and cancelled
//     payments are never counted as earnings.
//   * The platform does not record payout releases, so earned money is shown as
//     "Pending payout" (earned, not yet marked released).
//
// Sessions and earnings are grouped by the session's date in Philippine time.

const TZ = 'Asia/Manila';
const phYmd = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ });
const ymdOk = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00+08:00`));
const addDays = (s, n) => phYmd(new Date(new Date(`${s}T12:00:00+08:00`).getTime() + n * 86400000));
const MAX_RANGE_DAYS = 366 * 3;

const PAYMENT_RANK = { paid: 0, refunded: 1, pending: 2, cancelled: 3 };
function pickPayment(payments) {
  const list = Array.isArray(payments) ? payments : (payments ? [payments] : []);
  return [...list].sort((a, b) => (PAYMENT_RANK[a.status] ?? 9) - (PAYMENT_RANK[b.status] ?? 9) || b.payment_id - a.payment_id)[0] || null;
}

// Booking.status -> one of the page's filter groups + a precise label.
function appointmentStatus(b) {
  if (b.status === 'confirmed' && b.completed_at) return { group: 'completed', label: 'Completed' };
  switch (b.status) {
    case 'confirmed': return { group: 'confirmed', label: 'Confirmed' };
    case 'reschedule_accepted': return { group: 'confirmed', label: 'Confirmed' };
    case 'pending': return { group: 'pending', label: 'Awaiting approval' };
    case 'awaiting_payment': return { group: 'pending', label: 'Awaiting payment' };
    case 'reschedule_proposed': return { group: 'pending', label: 'Reschedule proposed' };
    case 'declined': return { group: 'cancelled', label: 'Declined' };
    case 'reschedule_rejected': return { group: 'cancelled', label: 'Reschedule rejected' };
    default: return { group: 'cancelled', label: 'Cancelled' };
  }
}

function financialStatus(b, payment, completed) {
  if (!payment) return 'none';
  if (payment.status === 'refunded') return 'refunded';
  if (payment.status === 'cancelled') return 'cancelled';
  if (payment.status === 'pending') return ['cancelled', 'declined', 'reschedule_rejected'].includes(b.status) ? 'cancelled' : 'pending_payment';
  if (payment.status === 'paid') return completed ? 'pending_payout' : 'paid';
  return 'none';
}

const money = (n) => Math.round(Number(n || 0) * 100) / 100;

function createPsychReports({ supabase, app, requireAuth, requireRole, getOwnPsychologistId }) {
  // GET /psychologists/me/reports?from=YYYY-MM-DD&to=YYYY-MM-DD
  // Defaults to the last 12 months (the 1st of the month 11 months ago -> today).
  app.get('/psychologists/me/reports', requireAuth, requireRole('psychologist'), async (req, res) => {
    const psychologistId = await getOwnPsychologistId(req.user.user_id);
    if (!psychologistId) return res.status(404).json({ error: 'No psychologist profile found for this account' });

    const today = phYmd(new Date());
    const [ty, tm] = today.split('-').map(Number);
    const defFrom = phYmd(new Date(Date.UTC(ty, tm - 12, 1, 4)));
    const from = req.query.from || defFrom;
    const to = req.query.to || today;
    if (!ymdOk(from) || !ymdOk(to)) return res.status(400).json({ error: 'Dates must look like YYYY-MM-DD.' });
    if (from > to) return res.status(400).json({ error: 'The start date must be on or before the end date.' });
    const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
    if (days > MAX_RANGE_DAYS) return res.status(400).json({ error: 'Choose a range of 3 years or less.' });

    const startIso = new Date(`${from}T00:00:00+08:00`).toISOString();
    const endIso = new Date(`${addDays(to, 1)}T00:00:00+08:00`).toISOString();

    const { data: bookings, error } = await supabase
      .from('Booking')
      .select('booking_id, resident_id, schedule, status, session_type, rescheduled_at, completed_at, created_at, User(name), Payment(payment_id, amount, platform_fee, psychologist_payout, status, payment_method, receipt_no, paid_at, created_at)')
      .eq('psychologist_id', psychologistId) // only this psychologist's own records
      .gte('schedule', startIso)
      .lt('schedule', endIso)
      .order('schedule', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });

    // Daily buckets for short ranges, monthly otherwise.
    const granularity = days <= 62 ? 'day' : 'month';
    const buckets = [];
    if (granularity === 'day') {
      for (let d = from; d <= to; d = addDays(d, 1)) buckets.push(d);
    } else {
      let [y, m] = from.split('-').map(Number);
      const endKey = to.slice(0, 7);
      for (;;) {
        const key = `${y}-${String(m).padStart(2, '0')}`;
        buckets.push(key);
        if (key >= endKey) break;
        m += 1; if (m > 12) { m = 1; y += 1; }
      }
    }
    const series = new Map(buckets.map((k) => [k, { key: k, earned: 0, paid_awaiting: 0, pending_payment: 0 }]));

    const totals = {
      total_sessions: 0, completed_sessions: 0,
      gross_earned: 0, platform_fees: 0, net_earned: 0,
      pending_payment: 0, pending_payment_count: 0,
      paid_awaiting: 0, paid_awaiting_count: 0,
      refunded: 0, refunded_count: 0,
    };

    const sessions = (bookings || []).map((b) => {
      const payment = pickPayment(b.Payment);
      const appt = appointmentStatus(b);
      const completed = appt.group === 'completed';
      const fin = financialStatus(b, payment, completed);
      const day = phYmd(b.schedule);
      const bucket = series.get(granularity === 'day' ? day : day.slice(0, 7));
      const net = payment ? money(payment.psychologist_payout) : null;

      totals.total_sessions += 1;
      if (completed) totals.completed_sessions += 1;
      if (fin === 'pending_payout') {
        totals.gross_earned += money(payment.amount);
        totals.platform_fees += money(payment.platform_fee);
        totals.net_earned += net;
        if (bucket) bucket.earned += net;
      } else if (fin === 'paid') {
        totals.paid_awaiting += net; totals.paid_awaiting_count += 1;
        if (bucket) bucket.paid_awaiting += net;
      } else if (fin === 'pending_payment') {
        totals.pending_payment += net; totals.pending_payment_count += 1;
        if (bucket) bucket.pending_payment += net;
      } else if (fin === 'refunded') {
        totals.refunded += net; totals.refunded_count += 1;
      }

      return {
        booking_id: b.booking_id,
        schedule: b.schedule,
        resident_id: b.resident_id,
        client_name: b.User?.name || null,
        client_code: `Anonymous #${1000 + Number(b.resident_id)}`,
        session_type: b.session_type === 'face_to_face' ? 'face_to_face' : 'online',
        status: appt.group,
        status_label: appt.label,
        rescheduled: Boolean(b.rescheduled_at) || String(b.status).startsWith('reschedule_'),
        is_client: ['confirmed', 'reschedule_accepted', 'reschedule_proposed'].includes(b.status),
        financial_status: fin,
        payment: payment ? {
          gross: money(payment.amount),
          platform_fee: money(payment.platform_fee),
          net,
          status: payment.status,
          method: payment.payment_method || null,
          receipt_no: payment.receipt_no || null,
          paid_at: payment.paid_at || null,
        } : null,
        earned: fin === 'pending_payout' ? net : 0,
        completed_at: b.completed_at || null,
      };
    });

    for (const k of Object.keys(totals)) if (!k.endsWith('_count') && !k.endsWith('_sessions')) totals[k] = money(totals[k]);

    res.json({
      range: { from, to, days, granularity },
      totals,
      series: [...series.values()].map((s) => ({ ...s, earned: money(s.earned), paid_awaiting: money(s.paid_awaiting), pending_payment: money(s.pending_payment) })),
      sessions,
      payout_tracking: false, // no payout-release records exist yet
    });
  });
}

module.exports = { createPsychReports, pickPayment, appointmentStatus, financialStatus };
