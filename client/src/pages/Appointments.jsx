import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { io } from 'socket.io-client';
import {
  IconCalendarEvent, IconClock, IconVideo, IconBuildingHospital, IconCash, IconReceipt,
  IconCalendarRepeat, IconAlertTriangle, IconWallet, IconCreditCard, IconX, IconCircleCheck, IconStar, IconFlag, IconLock,
} from '@tabler/icons-react';
import { FeedbackModal, ReportModal } from '../components/SessionFeedback';
import Layout from '../components/Layout';
import CounselingTabs from '../components/CounselingTabs';
import ConfirmDialog from '../components/ConfirmDialog';
import { confirmAction } from '../utils/confirm';
import { API_URL, authHeader } from '../config';
import { deriveStatus, STATUS_META, NEEDS_PAYMENT, CONSULTATION_MODE_LABEL, formatWhen, formatTimeRange } from '../utils/appointmentStatus';

const dateLong = (iso) => new Date(iso).toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const peso = (n) => `₱${Number(n || 0).toLocaleString()}`;

function groupOf(b) {
  const s = deriveStatus(b);
  if (NEEDS_PAYMENT.includes(s) || s === 'reschedule_proposed') return 'action';
  if (s === 'pending') return 'pending';
  if (s === 'confirmed_paid' && new Date(b.schedule) > new Date()) return 'upcoming';
  return 'past';
}

const GROUPS = [
  { key: 'action', title: 'Needs your action', empty: null },
  { key: 'pending', title: 'Pending approval', empty: null },
  { key: 'upcoming', title: 'Upcoming appointments', empty: null },
  { key: 'past', title: 'Past & closed', empty: null },
];

function PaymentModal({ booking, credits, paymentMode, onClose, onPaid }) {
  const demo = paymentMode === 'demo';
  const onlineOff = paymentMode === 'none';
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  // On by default whenever the resident has a Care Credit to use.
  const [useCredit, setUseCredit] = useState(credits > 0);
  const pending = (booking.Payment || []).find((p) => p.status === 'pending');
  const amount = pending?.amount ?? booking.Psychologist?.session_price;

  // Review step before any payment is processed.
  const reviewPayment = () => {
    const method = useCredit ? 'Care Credit' : demo ? 'Online payment' : 'Online (GCash, Maya or card via PayMongo)';
    confirmAction({
      title: useCredit ? 'Confirm Care Credit Payment' : 'Confirm Payment',
      message: useCredit
        ? 'One of your Care Credits will be used to cover this consultation, and your appointment will be confirmed.'
        : `You're about to pay ${peso(amount)} for this consultation.`,
      details: [
        { label: 'Service', value: 'Counseling consultation' },
        { label: 'Psychologist', value: booking.Psychologist?.User?.name },
        { label: 'Date & time', value: formatWhen(booking.schedule) },
        { label: 'Total amount', value: useCredit ? `${peso(amount)} (covered by Care Credit)` : peso(amount) },
        { label: 'Payment method', value: method },
      ],
      question: useCredit
        ? 'Please review your payment details. Are you sure you want to use a Care Credit for this appointment?'
        : `Please review your payment details. Are you sure you want to proceed with this payment of ${peso(amount)}?`,
      cancelLabel: 'Cancel',
      confirmLabel: useCredit ? 'Yes, Use Care Credit' : 'Yes, Proceed to Payment',
      tone: 'important',
      onConfirm: useCredit ? payWithCredit : payOnline,
    });
  };

  const payWithCredit = async () => {
    setBusy('credit'); setError('');
    try {
      const res = await fetch(`${API_URL}/bookings/${booking.booking_id}/pay-with-credit`, { method: 'POST', headers: authHeader() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || 'Could not use your Care Credit.'); return; }
      onPaid(data.payment?.receipt_no);
    } catch {
      setError('Could not reach the server.');
    } finally {
      setBusy('');
    }
  };

  const payOnline = async () => {
    if (!pending) { setError('There is no payment due for this appointment.'); return; }
    setBusy('online'); setError('');
    if (demo) {
      try {
        const res = await fetch(`${API_URL}/payments/${pending.payment_id}/demo-pay`, { method: 'POST', headers: authHeader() });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { setError(data.error || 'Could not complete the payment.'); return; }
        onPaid(data.receipt_no);
      } catch {
        setError('Could not reach the server.');
      } finally {
        setBusy('');
      }
      return;
    }
    try {
      const res = await fetch(`${API_URL}/payments/${pending.payment_id}/checkout`, { method: 'POST', headers: authHeader() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.checkout_url) { setError(data.error || 'Could not open the payment page.'); setBusy(''); return; }
      window.location.assign(data.checkout_url); // PayMongo's secure checkout page
    } catch {
      setError('Could not reach the server.');
      setBusy('');
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center px-4" onClick={() => !busy && onClose()}>
      <div className="bg-white rounded-3xl shadow-xl w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <p className="font-display text-xl font-semibold">Complete your payment</p>
          <button onClick={onClose} disabled={Boolean(busy)} aria-label="Close" className="text-brand-ink/40 hover:text-brand-ink/70"><IconX size={20} /></button>
        </div>
        <div className="mt-4 rounded-2xl bg-brand-bg p-4 text-sm space-y-1.5">
          <div className="flex justify-between"><span className="text-brand-ink/60">Psychologist</span><span className="font-medium">{booking.Psychologist?.User?.name}</span></div>
          <div className="flex justify-between"><span className="text-brand-ink/60">Schedule</span><span className="font-medium text-right">{formatWhen(booking.schedule)}</span></div>
          <div className="flex justify-between"><span className="text-brand-ink/60">Consultation</span><span className="font-medium">{CONSULTATION_MODE_LABEL[booking.consultation_mode] || 'Online'}</span></div>
          <div className="flex justify-between border-t border-brand-ink/10 pt-2 mt-2"><span className="font-semibold">Total consultation fee</span><span className="font-semibold">{peso(amount)}</span></div>
        </div>
        {booking.payment_due_at && (
          <p className="text-xs text-amber-800 bg-amber-50 rounded-xl px-3 py-2 mt-3">Pay before {formatWhen(booking.payment_due_at)} to keep this time slot.</p>
        )}
        {/* Care Credit toggle: always shown, so residents know the option exists */}
        <div className={`flex items-center justify-between gap-3 rounded-2xl p-4 mt-3 ${credits > 0 ? 'bg-brand-primary/5' : 'bg-brand-ink/3'}`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <IconWallet size={20} className={`shrink-0 ${credits > 0 ? 'text-brand-primary' : 'text-brand-ink/30'}`} />
            <div className="min-w-0">
              <p className={`text-sm font-medium ${credits > 0 ? 'text-brand-ink' : 'text-brand-ink/45'}`}>Use a Care Credit</p>
              <p className="text-xs text-brand-ink/50">
                {credits > 0
                  ? `You have ${credits} available. Covers this session in full.`
                  : 'No Care Credits available. Your barangay can issue them if it funds the program.'}
              </p>
            </div>
          </div>
          <button
            type="button" role="switch" aria-checked={useCredit} aria-label="Use a Care Credit"
            onClick={() => credits > 0 && setUseCredit((v) => !v)} disabled={credits === 0 || Boolean(busy)}
            className={`relative w-11 h-6 rounded-full transition-colors shrink-0 disabled:cursor-not-allowed ${useCredit ? 'bg-brand-primary' : 'bg-brand-ink/20'} ${credits === 0 ? 'opacity-50' : ''}`}
          >
            <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${useCredit ? 'translate-x-5' : ''}`} />
          </button>
        </div>

        {error && <p className="text-sm text-red-600 mt-3">{error}</p>}
        <div className="flex justify-between items-center text-sm mt-4 px-1">
          <span className="text-brand-ink/60">Amount to pay now</span>
          <span className="font-semibold">{useCredit ? `${peso(0)} (covered by Care Credit)` : peso(amount)}</span>
        </div>
        <button
          onClick={reviewPayment} disabled={Boolean(busy) || (!useCredit && onlineOff)}
          className="w-full inline-flex items-center justify-center gap-2 text-sm font-semibold py-3 rounded-full mt-3 bg-brand-primary text-white hover:bg-brand-primary-dark disabled:opacity-60"
        >
          {useCredit
            ? <><IconWallet size={17} /> {busy === 'credit' ? 'Applying Care Credit…' : 'Use Care Credit & confirm'}</>
            : <><IconCreditCard size={17} /> {busy === 'online' ? (demo ? 'Processing payment…' : 'Opening secure payment…') : demo ? `Pay ${peso(amount)}` : `Pay ${peso(amount)} online (GCash, Maya or card)`}</>}
        </button>
        <p className="text-[11px] text-brand-ink/45 text-center mt-3">
          {useCredit
            ? 'Your Care Credit is used only when you confirm. The appointment is confirmed right away.'
            : demo
              ? 'Your appointment is confirmed as soon as the payment is complete.'
              : onlineOff
                ? 'Online payment is not available yet. Please use a Care Credit.'
                : 'Online payments are processed securely by PayMongo. Your appointment is confirmed only after the payment succeeds.'}
        </p>
      </div>
    </div>
  );
}

// Live payment countdown for an accepted appointment. The server cancels it
// automatically at the deadline (even with this page closed); this only shows
// the time left and asks the list to refresh when it runs out.
const pad2 = (n) => String(n).padStart(2, '0');
function PaymentCountdown({ dueAt, onExpired }) {
  const due = new Date(dueAt).getTime();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const left = Math.max(0, due - now);
  const expired = left === 0;
  useEffect(() => {
    if (!expired) return undefined;
    const id = setTimeout(() => onExpired?.(), 4000); // give the server a moment to release it
    return () => clearTimeout(id);
  }, [expired, onExpired]);
  const h = Math.floor(left / 3600000); const m = Math.floor((left % 3600000) / 60000); const sec = Math.floor((left % 60000) / 1000);
  const urgent = left <= 10 * 60000;
  if (expired) {
    return <p role="status" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2.5 mt-3 flex items-start gap-1.5"><IconAlertTriangle size={16} className="shrink-0 mt-px" /> The payment time is up. This appointment is being cancelled and the time slot released.</p>;
  }
  return (
    <div role="timer" aria-live="off" className={`rounded-xl px-3.5 py-3 mt-3 border ${urgent ? 'bg-red-50 border-red-200 text-red-800' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
      <p className="text-sm">
        Complete your payment within <span className="font-bold tabular-nums text-base">{pad2(h)}:{pad2(m)}:{pad2(sec)}</span> to secure your appointment.
      </p>
      <p className="text-xs mt-1 opacity-80">Payment deadline: {formatWhen(dueAt)} (Philippine time). Unpaid appointments are cancelled automatically.</p>
      {urgent && <p className="text-xs font-semibold mt-1.5 flex items-center gap-1"><IconAlertTriangle size={13} /> Less than 10 minutes left — pay now to keep this time slot.</p>}
    </div>
  );
}

// A report needs a session that took place (or should have): completed, or
// confirmed and its time has passed (e.g. the psychologist did not attend).
const canReport = (b, status) => status === 'completed' || (status === 'confirmed_paid' && new Date(b.schedule) <= new Date());

function AppointmentCard({ b, highlighted, onPay, onAction, onRefresh, fb, onFeedback, onReport }) {
  const status = deriveStatus(b);
  const responded = fb?.responded.has(b.booking_id);
  const report = fb?.reported.get(b.booking_id);
  const meta = STATUS_META[status];
  const paid = (b.Payment || []).find((p) => p.status === 'paid');
  const pending = (b.Payment || []).find((p) => p.status === 'pending');
  const fee = (paid || pending)?.amount ?? b.Psychologist?.session_price;
  const name = b.Psychologist?.User?.name || 'Psychologist';

  return (
    <div id={`appt-${b.booking_id}`} className={`bg-brand-surface rounded-2xl shadow-sm p-5 border-2 transition-colors ${highlighted ? 'border-brand-primary' : 'border-transparent'}`}>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0 flex items-start gap-3">
          {b.Psychologist?.profile_photo_url
            ? <img src={b.Psychologist.profile_photo_url} alt="" className="w-11 h-11 rounded-full object-cover shrink-0" />
            : <span className="w-11 h-11 rounded-full bg-brand-primary text-white flex items-center justify-center text-sm font-semibold shrink-0">{name.replace(/^Dr\.?\s+/i, '').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>}
          <div className="min-w-0">
          <p className="font-semibold text-brand-ink">{name}</p>
          <p className="text-sm text-brand-ink/70 mt-1 flex items-center gap-1.5"><IconCalendarEvent size={15} /> {dateLong(b.schedule)}</p>
          <p className="text-sm text-brand-ink/70 flex items-center gap-1.5"><IconClock size={15} /> {formatTimeRange(b.schedule)}</p>
          <p className="text-sm text-brand-ink/70 flex items-center gap-1.5">
            {b.consultation_mode === 'face_to_face' ? <IconBuildingHospital size={15} /> : <IconVideo size={15} />}
            {CONSULTATION_MODE_LABEL[b.consultation_mode] || 'Online'} · <IconCash size={15} /> {peso(fee)}
          </p>
          </div>
        </div>
        <span className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${meta.card}`}>
          {status === 'cancelled' && b.cancellation_reason === 'payment_deadline' ? 'Cancelled – Payment Deadline Expired'
            : paid && ['booked', 'confirmed'].includes(status) ? 'Confirmed – Paid' : meta.label}
        </span>
      </div>

      {status === 'pending' && (
        <p className="text-xs text-brand-ink/60 mt-3">Waiting for {name} to review your request. You'll be notified once a decision is made.</p>
      )}
      {NEEDS_PAYMENT.includes(status) && (
        <>
          <p className="text-xs text-brand-ink/65 mt-3">
            {status === 'reschedule_accepted' ? 'You accepted the new schedule.' : `${name} accepted your request.`} Pay to officially confirm it.
          </p>
          {b.payment_due_at && <PaymentCountdown dueAt={b.payment_due_at} onExpired={onRefresh} />}
        </>
      )}
      {status === 'reschedule_proposed' && b.proposed_schedule && (
        <div className="text-sm bg-violet-50 border border-violet-200 rounded-xl px-3 py-2.5 mt-3">
          <p className="font-semibold text-violet-900 flex items-center gap-1.5"><IconCalendarRepeat size={15} /> New schedule proposed</p>
          <p className="text-violet-900 mt-1">{dateLong(b.proposed_schedule)}, {formatTimeRange(b.proposed_schedule)}</p>
          {b.proposed_note && <p className="text-xs text-violet-800/80 mt-1">“{b.proposed_note}”</p>}
        </div>
      )}
      {status === 'declined' && b.decline_reason && (
        <p className="text-xs text-red-700 bg-red-50 rounded-xl px-3 py-2 mt-3">Reason: {b.decline_reason}</p>
      )}
      {status === 'cancelled' && b.cancellation_reason === 'payment_deadline' && (
        <p className="text-xs text-red-700 bg-red-50 rounded-xl px-3 py-2 mt-3 flex items-start gap-1.5"><IconAlertTriangle size={14} className="shrink-0 mt-px" /> The payment deadline passed, so this time slot was released.</p>
      )}
      {paid?.receipt_no && (
        <p className="text-xs text-emerald-800 bg-emerald-50 rounded-xl px-3 py-2 mt-3 flex items-center gap-1.5">
          <IconReceipt size={14} /> Paid{paid.payment_method === 'care_credit' ? ' with Care Credit' : ''} · Reference <span className="font-semibold">{paid.receipt_no}</span>
        </p>
      )}
      {b.reason && <p className="text-xs text-brand-ink/50 mt-2">Your note: {b.reason}</p>}

      {/* Private post-session feedback (never shown back) and, separately, reporting. */}
      {fb && status === 'completed' && !responded && (
        <div className="mt-3 rounded-xl bg-amber-50/70 border border-amber-200/70 px-3 py-2.5 flex items-center gap-3 flex-wrap">
          <p className="text-sm text-brand-ink/80 flex-1 min-w-[12rem]"><span className="font-medium">How was your session?</span> Rate it privately — only the OpenUp admin team sees your answer.</p>
          <button onClick={() => onFeedback(b)} className="text-sm font-semibold px-4 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark inline-flex items-center gap-1.5"><IconStar size={15} /> Rate session</button>
        </div>
      )}
      {fb && status === 'completed' && responded && (
        <p className="text-xs text-brand-ink/55 mt-3 flex items-center gap-1.5"><IconLock size={13} /> Thank you — your response for this session was shared privately.</p>
      )}
      {fb && report && (
        <p className="text-xs text-red-800 bg-red-50 rounded-xl px-3 py-2 mt-2 flex items-center gap-1.5 flex-wrap">
          <IconFlag size={13} /> You reported this session · Reference <span className="font-semibold">{report.reference_no}</span> · {report.status_label}
        </p>
      )}

      <div className="flex flex-wrap gap-2 mt-4">
        {NEEDS_PAYMENT.includes(status) && (
          <button onClick={() => onPay(b)} className="text-sm font-semibold px-5 py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">
            Proceed to Payment
          </button>
        )}
        {status === 'reschedule_proposed' && (
          <>
            <button onClick={() => onAction('accept-proposal', b)} className="text-sm font-semibold px-5 py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">Accept new schedule</button>
            <button onClick={() => onAction('reject-proposal', b)} className="text-sm font-medium px-5 py-2.5 rounded-full border border-red-300 text-red-600 hover:bg-red-50">Reject</button>
          </>
        )}
        {['pending', 'awaiting_payment', 'reschedule_accepted', 'reschedule_proposed'].includes(status) && !paid && (
          <button onClick={() => onAction('cancel', b)} className="text-sm font-medium px-4 py-2.5 rounded-full border border-brand-ink/20 text-brand-ink/70 hover:bg-brand-ink/5">
            Cancel request
          </button>
        )}
        {['declined', 'reschedule_rejected', 'cancelled'].includes(status) && (
          <Link to="/booking" className="text-sm font-medium px-4 py-2.5 rounded-full border border-brand-ink/20 text-brand-ink/80 hover:bg-brand-ink/5">
            Choose another schedule
          </Link>
        )}
        {fb && canReport(b, status) && !report && (
          <button onClick={() => onReport(b)} className="text-sm font-medium px-4 py-2.5 rounded-full border border-red-200 text-red-600 hover:bg-red-50 inline-flex items-center gap-1.5">
            <IconFlag size={15} /> Report psychologist
          </button>
        )}
        {status === 'confirmed_paid' && new Date(b.schedule) > new Date() && (
          <Link to={`/session/${b.booking_id}`} className="text-sm font-medium px-4 py-2.5 rounded-full border border-brand-ink/20 text-brand-ink/80 hover:bg-brand-ink/5">
            Session details
          </Link>
        )}
      </div>
    </div>
  );
}

// Resident: every appointment request and its status, with the next step for each.
function Appointments() {
  const [searchParams] = useSearchParams();
  const highlightId = Number(searchParams.get('id')) || null;
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [paying, setPaying] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = () => setReloadKey((k) => k + 1);
  const [fb, setFb] = useState(null); // { responded: Set, reported: Map, reasons }
  const [rating, setRating] = useState(null);   // booking being rated
  const [reporting, setReporting] = useState(null); // booking being reported
  const autoOpened = useRef(false);

  useEffect(() => {
    fetch(`${API_URL}/residents/me/session-feedback`, { headers: authHeader() })
      .then((res) => (res.ok ? res.json() : null))
      .then((d) => d && setFb({ responded: new Set(d.responded), reported: new Map(d.reported.map((r) => [r.booking_id, r])), reasons: d.reasons }))
      .catch(() => {});
  }, [reloadKey]);

  // Opened from the "How was your session?" notification: show the form once.
  useEffect(() => {
    if (autoOpened.current || !fb || !data || searchParams.get('feedback') !== '1' || !highlightId) return;
    autoOpened.current = true;
    const b = data.appointments.find((x) => x.booking_id === highlightId);
    if (b && deriveStatus(b) === 'completed' && !fb.responded.has(b.booking_id)) setTimeout(() => setRating(b), 0);
  }, [fb, data, searchParams, highlightId]);

  useEffect(() => {
    fetch(`${API_URL}/residents/me/appointments`, { headers: authHeader() })
      .then((res) => res.json().then((d) => ({ ok: res.ok, d })))
      .then(({ ok, d }) => (ok ? setData(d) : setError(d.error || 'Could not load your appointments.')))
      .catch(() => setError('Could not reach the server.'));
  }, [reloadKey]);

  // Live updates when the psychologist accepts, declines or proposes a time.
  useEffect(() => {
    const socket = io(API_URL);
    socket.on('connect', () => socket.emit('join-user-channel', { token: localStorage.getItem('openup_token') })); // re-join after reconnects
    socket.on('booking-updated', () => setReloadKey((k) => k + 1));
    return () => socket.disconnect();
  }, []);

  useEffect(() => {
    if (!highlightId || !data) return;
    document.getElementById(`appt-${highlightId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [highlightId, data]);

  const post = async (url, body) => {
    setError(''); setNotice('');
    try {
      const res = await fetch(`${API_URL}${url}`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setError(d.error || 'Something went wrong.'); return false; }
      reload();
      return true;
    } catch {
      setError('Could not reach the server.');
      return false;
    }
  };

  const onAction = (kind, b) => {
    const name = b.Psychologist?.User?.name || 'the psychologist';
    const when = `${new Date(b.schedule).toLocaleDateString('en-PH', { dateStyle: 'long' })} at ${new Date(b.schedule).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}`;
    if (kind === 'accept-proposal') {
      setDialog({
        title: 'Accept New Schedule',
        message: `Your appointment will move to the new time. You'll then complete payment to confirm it.`,
        details: [{ label: 'Psychologist', value: name }, { label: 'Current time', value: formatWhen(b.schedule) }, { label: 'New time', value: formatWhen(b.proposed_schedule) }],
        question: 'Are you sure you want to accept the proposed schedule?',
        cancelLabel: 'Go Back', confirmLabel: 'Yes, Accept Schedule', tone: 'important',
        onConfirm: async () => { if (await post(`/bookings/${b.booking_id}/reschedule-response`, { accept: true })) setNotice('You accepted the new schedule.'); },
      });
    } else if (kind === 'reject-proposal') {
      setDialog({
        title: 'Reject Proposed Schedule',
        message: `${name} will be notified and this request will close. You can request another schedule anytime.`,
        details: [{ label: 'Proposed time', value: formatWhen(b.proposed_schedule) }],
        question: 'Are you sure you want to reject the proposed schedule?',
        cancelLabel: 'Go Back', confirmLabel: 'Yes, Reject Schedule', tone: 'warning',
        onConfirm: async () => { if (await post(`/bookings/${b.booking_id}/reschedule-response`, { accept: false })) setNotice('You rejected the proposed schedule.'); },
      });
    } else if (kind === 'cancel') {
      setDialog({
        title: 'Cancel Appointment',
        message: `${name} will be notified and the time slot will be released. No payment has been taken.`,
        question: `Are you sure you want to cancel this appointment with ${name} scheduled for ${when}?`,
        cancelLabel: 'Keep Appointment', confirmLabel: 'Yes, Cancel Appointment', tone: 'warning',
        onConfirm: async () => { if (await post(`/bookings/${b.booking_id}/cancel`)) setNotice('Your appointment was cancelled.'); },
      });
    }
  };

  const groups = {};
  for (const b of data?.appointments || []) (groups[groupOf(b)] ||= []).push(b);
  groups.past?.sort((a, b) => new Date(b.schedule) - new Date(a.schedule));

  return (
    <Layout>
      <div className="max-w-5xl mx-auto">
        <CounselingTabs />
        <h1 className="font-display text-2xl sm:text-3xl font-semibold">My Appointments</h1>
        <p className="text-brand-ink/60 text-sm mt-1 mb-6">Track your requests, pay for accepted appointments, and see what's coming up.</p>

        {notice && <p className="text-sm text-emerald-800 bg-emerald-50 rounded-xl px-4 py-2.5 mb-4 flex items-center gap-2"><IconCircleCheck size={16} /> {notice}</p>}
        {error && <p className="text-sm text-red-600 bg-red-50 rounded-xl px-4 py-2.5 mb-4">{error}</p>}
        {!data && !error && <p className="text-sm text-brand-ink/50">Loading…</p>}

        {data && data.appointments.length === 0 && (
          <div className="bg-brand-surface rounded-2xl shadow-sm p-8 text-center">
            <p className="text-sm text-brand-ink/60">You have no appointments yet.</p>
            <Link to="/booking" className="inline-block mt-4 text-sm font-semibold px-5 py-2.5 rounded-full bg-brand-primary text-white">Book an appointment</Link>
          </div>
        )}

        {GROUPS.filter((g) => groups[g.key]?.length).map((g) => (
          <section key={g.key} className="mb-8">
            <h2 className="font-display text-lg font-semibold mb-3">{g.title} <span className="text-brand-ink/40 font-normal text-sm">({groups[g.key].length})</span></h2>
            <div className="space-y-3">
              {groups[g.key].map((b) => (
                <AppointmentCard key={b.booking_id} b={b} highlighted={b.booking_id === highlightId} onPay={setPaying} onAction={onAction} onRefresh={reload} fb={fb} onFeedback={setRating} onReport={setReporting} />
              ))}
            </div>
          </section>
        ))}
      </div>

      {paying && (
        <PaymentModal
          booking={paying}
          credits={data?.available_credits || 0}
          paymentMode={data?.payment_mode}
          onClose={() => setPaying(null)}
          onPaid={(receipt) => { setPaying(null); setNotice(`Your appointment is officially confirmed!${receipt ? ` Reference: ${receipt}` : ''}`); reload(); }}
        />
      )}
      {rating && (
        <FeedbackModal
          booking={rating}
          psychologistName={rating.Psychologist?.User?.name || 'your psychologist'}
          onClose={() => setRating(null)}
          onDone={(skipped) => { const id = rating.booking_id; setFb((f) => (f ? { ...f, responded: new Set([...f.responded, id]) } : f)); setRating(null); setNotice(skipped ? "Okay — we won't ask again for this session." : 'Thank you! Your feedback was shared privately with the OpenUp team.'); reload(); }}
          onReport={canReport(rating, deriveStatus(rating)) && !fb?.reported.has(rating.booking_id) ? () => { setReporting(rating); setRating(null); } : null}
        />
      )}
      {reporting && (
        <ReportModal
          booking={reporting}
          psychologistName={reporting.Psychologist?.User?.name || 'your psychologist'}
          reasons={fb?.reasons || []}
          onClose={() => setReporting(null)}
          onDone={(ref) => { setReporting(null); setNotice(`Your report was submitted (reference ${ref}). The OpenUp team will review it confidentially.`); reload(); }}
        />
      )}
      <ConfirmDialog dialog={dialog} onClose={() => setDialog(null)} />
    </Layout>
  );
}

export default Appointments;
