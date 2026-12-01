import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { IconArrowLeft, IconSearch, IconCalendarEvent, IconChevronRight, IconUsersGroup, IconMoodSad, IconMoodEmpty, IconCloudRain, IconHeartHandshake, IconUsers, IconWallet, IconMessageCircle2, IconCircleCheck, IconAlertTriangle } from '@tabler/icons-react';
import Layout from '../components/Layout';
import PsychologistCard from '../components/PsychologistCard';
import BookingCalendar from '../components/BookingCalendar';
import ConfirmDialog from '../components/ConfirmDialog';
import InquiryWidget from '../components/InquiryWidget';
import { API_URL, authHeader } from '../config';

const CATEGORIES = [
  { label: 'All', icon: IconUsersGroup },
  { label: 'Anxiety', icon: IconMoodEmpty },
  { label: 'Stress', icon: IconCloudRain },
  { label: 'Depression', icon: IconMoodSad },
  { label: 'Self-Esteem', icon: IconHeartHandshake },
  { label: 'Relationships', icon: IconUsers },
];

function BookCounseling() {
  const [psychologists, setPsychologists] = useState([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [selected, setSelected] = useState(null);
  const [schedule, setSchedule] = useState('');
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [showSessions, setShowSessions] = useState(false);
  const [bookings, setBookings] = useState([]);
  const [bookingActionError, setBookingActionError] = useState('');
  const [reschedulingId, setReschedulingId] = useState(null);
  const [rescheduleValue, setRescheduleValue] = useState('');
  const [careCredits, setCareCredits] = useState(null);
  const [useCredit, setUseCredit] = useState(true);
  const [activeInquiry, setActiveInquiry] = useState(null);
  const [payingId, setPayingId] = useState(null);
  // Shown after a booking goes through: { name, dateLabel, coverage, note }
  const [bookingSuccess, setBookingSuccess] = useState(null);
  const user = JSON.parse(localStorage.getItem('openup_user') || 'null');

  const loadCareCredits = () => {
    fetch(`${API_URL}/care-credits/me`, { headers: authHeader() })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => { if (ok) setCareCredits(data); })
      .catch(() => {});
  };

  useEffect(() => {
    fetch(`${API_URL}/psychologists`)
      .then((res) => res.json())
      .then((data) => setPsychologists(Array.isArray(data) ? data : []))
      .catch(() => {});

    loadCareCredits();
  }, []);

  const filteredPsychologists = psychologists.filter((p) => {
    if (category !== 'All' && !(p.specialties || []).includes(category)) return false;
    if (search && !(p.User?.name || '').toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const loadBookings = () => {
    fetch(`${API_URL}/bookings/user/${user.user_id}`)
      .then((res) => res.json())
      .then((data) => setBookings(Array.isArray(data) ? data : []))
      .catch(() => setBookingActionError('Could not load your sessions.'));
  };

  const openSessionsModal = () => {
    setBookingActionError('');
    loadBookings();
    setShowSessions(true);
  };

  const handleCancelBooking = async (bookingId) => {
    setBookingActionError('');
    try {
      const res = await fetch(`${API_URL}/bookings/${bookingId}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${localStorage.getItem('openup_token')}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setBookingActionError(data.error || 'Could not cancel this booking.');
        return;
      }
      loadBookings();
    } catch {
      setBookingActionError('Could not reach the server.');
    }
  };

  // Settles a still-pending payment in-app, same as Dashboard's "Pay now"
  // (POST /payments/:id/simulate -- see that route for why this build doesn't
  // route through PayMongo). Once paid, this session's Cancel option
  // disappears on its own -- only Reschedule stays available.
  const handlePaySession = async (paymentId) => {
    setBookingActionError('');
    setPayingId(paymentId);
    try {
      const res = await fetch(`${API_URL}/payments/${paymentId}/simulate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${localStorage.getItem('openup_token')}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setBookingActionError(data.error || 'Could not complete payment.');
        setPayingId(null);
        return;
      }
      setPayingId(null);
      loadBookings();
    } catch {
      setBookingActionError('Could not reach the server.');
      setPayingId(null);
    }
  };

  const confirmCancelBooking = (bookingId) => {
    setConfirmDialog({
      title: 'Are you sure you want to cancel this booking?',
      message: "This can't be undone. Any Care Credit or payment tied to it will be released.",
      confirmLabel: 'Cancel booking',
      onConfirm: () => handleCancelBooking(bookingId),
    });
  };

  const handleReschedule = async (bookingId) => {
    if (!rescheduleValue) return;
    setBookingActionError('');
    try {
      const res = await fetch(`${API_URL}/bookings/${bookingId}/reschedule`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${localStorage.getItem('openup_token')}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ schedule: rescheduleValue }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBookingActionError(data.error || 'Could not reschedule this booking.');
        return;
      }
      setReschedulingId(null);
      setRescheduleValue('');
      loadBookings();
    } catch {
      setBookingActionError('Could not reach the server.');
    }
  };

  const openBookingModal = (psychologist) => {
    setSelected(psychologist);
    setSchedule('');
    setStatus('');
    setUseCredit((careCredits?.available_count || 0) > 0);
  };

  const closeModal = () => {
    setSelected(null);
    setStatus('');
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    const dateLabel = new Date(schedule).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' });
    const willUseCredit = useCredit && (careCredits?.available_count || 0) > 0;
    const priceLabel = `₱${Number(selected.session_price).toLocaleString()}`;
    setConfirmDialog({
      title: willUseCredit ? 'Use a Care Credit to confirm?' : `Pay ${priceLabel} to confirm?`,
      message: `${willUseCredit ? 'A Care Credit will cover the cost of' : `You're paying ${priceLabel} for`} your session with ${selected.User?.name || 'this psychologist'} on ${dateLabel}. You can reschedule afterward, but once paid this session can't be cancelled.`,
      confirmLabel: willUseCredit ? 'Use Care Credit & confirm' : 'Pay & confirm booking',
      destructive: false,
      onConfirm: submitBooking,
    });
  };

  const showBookingSuccess = (coverage, note = '') => {
    setBookingSuccess({
      name: selected.User?.name || 'your psychologist',
      dateLabel: new Date(schedule).toLocaleString('en-PH', { dateStyle: 'full', timeStyle: 'short' }),
      coverage,
      note,
    });
    setLoading(false);
    closeModal();
  };

  const submitBooking = async () => {
    setStatus('');
    setLoading(true);

    try {
      const res = await fetch(`${API_URL}/bookings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resident_id: user.user_id,
          psychologist_id: selected.psychologist_id,
          schedule,
          use_credit: useCredit,
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        setStatus(data.error || 'Something went wrong.');
        setLoading(false);
        return;
      }

      loadCareCredits();

      // Covered by a Care Credit -- nothing more to pay.
      if (data.payment?.status === 'paid') {
        showBookingSuccess('Covered by your Care Credit.');
        return;
      }

      // Not covered -- settle it in-app immediately (this build doesn't route
      // through PayMongo; see POST /payments/:id/simulate).
      if (data.payment?.status === 'pending') {
        try {
          const payRes = await fetch(`${API_URL}/payments/${data.payment.payment_id}/simulate`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${localStorage.getItem('openup_token')}` },
          });
          const payData = await payRes.json();
          if (!payRes.ok) {
            showBookingSuccess('Payment pending.', `Your payment could not be completed (${payData.error || 'unknown error'}). You can pay from View Scheduled Sessions or your Dashboard.`);
            return;
          }
          showBookingSuccess(`Paid ₱${Number(data.payment.amount ?? selected.session_price).toLocaleString()}.`);
        } catch {
          showBookingSuccess('Payment pending.', 'We could not reach the payment service. You can pay from View Scheduled Sessions or your Dashboard.');
        }
        return;
      }

      showBookingSuccess('');
    } catch {
      setStatus('Could not reach the server.');
      setLoading(false);
    }
  };

  return (
    <Layout>
      <div className="max-w-5xl mx-auto">
        <Link to="/dashboard" className="inline-flex items-center gap-1 text-xs font-medium text-brand-ink/50 hover:text-brand-ink/70 mb-3">
          <IconArrowLeft size={13} /> Book Counseling
        </Link>

        <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4 mb-6">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold mb-1">Find the right support for your journey</h1>
            <p className="text-brand-ink/60 text-sm">
              Connect with licensed psychologists and take the next step towards better mental health.
            </p>
          </div>
          <div className="flex flex-col items-stretch sm:items-end gap-2 shrink-0">
            <div className="relative">
              <IconSearch size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-ink/40" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search psychologist"
                className="border border-brand-ink/15 rounded-full pl-9 pr-4 py-2 text-sm w-full sm:w-56 bg-brand-surface"
              />
            </div>
            <button
              onClick={openSessionsModal}
              className="flex items-center justify-center gap-1.5 text-xs font-medium px-3.5 py-2 rounded-full border border-brand-ink/20 whitespace-nowrap bg-brand-surface"
            >
              <IconCalendarEvent size={14} /> View Scheduled Sessions <IconChevronRight size={13} />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 mb-6">
          {CATEGORIES.map((c) => {
            const Icon = c.icon;
            const isActive = category === c.label;
            return (
              <button
                key={c.label}
                onClick={() => setCategory(c.label)}
                className={`flex items-center gap-1.5 text-xs font-medium px-3.5 py-2 rounded-full border transition-colors ${
                  isActive
                    ? 'bg-brand-primary text-white border-brand-primary'
                    : 'border-brand-ink/15 text-brand-ink/70 hover:bg-brand-ink/5'
                }`}
              >
                <Icon size={14} /> {c.label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">
          <div className="flex items-start gap-3 bg-brand-surface rounded-2xl border border-brand-ink/10 p-4">
            <span className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-white" style={{ backgroundColor: '#2b4d3f' }}>
              <IconCalendarEvent size={17} />
            </span>
            <div>
              <p className="text-sm font-semibold">Already know your psychologist?</p>
              <p className="text-xs text-brand-ink/60 mt-0.5">
                Tap <span className="font-medium text-brand-ink/80">Book an appointment</span> to pick a time and confirm your session right away.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3 bg-brand-surface rounded-2xl border border-brand-ink/10 p-4">
            <span className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center border" style={{ borderColor: 'rgba(28,36,32,0.15)', color: '#2b4d3f' }}>
              <IconMessageCircle2 size={17} />
            </span>
            <div>
              <p className="text-sm font-semibold">Have questions first?</p>
              <p className="text-xs text-brand-ink/60 mt-0.5">
                Tap the <span className="font-medium text-brand-ink/80">message icon</span> on a psychologist&apos;s card to send an inquiry before you book.
              </p>
            </div>
          </div>
        </div>

        {psychologists.length === 0 ? (
          <p className="text-brand-ink/50 text-sm">No verified psychologists available yet.</p>
        ) : filteredPsychologists.length === 0 ? (
          <p className="text-brand-ink/50 text-sm">No psychologists match this search or category.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredPsychologists.map((p) => (
              <PsychologistCard key={p.psychologist_id} psychologist={p} onBook={openBookingModal} onMessage={setActiveInquiry} />
            ))}
          </div>
        )}

        {selected && (
          <div
            className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center px-6"
            onClick={closeModal}
          >
            <div
              className="bg-brand-surface rounded-2xl shadow-sm p-6 max-w-xl w-full max-h-[90vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-1">
                <p className="font-display text-lg font-semibold">
                  {selected.User?.name || `Psychologist #${selected.psychologist_id}`}
                </p>
                <button onClick={closeModal} className="text-brand-ink/50 text-xl">✕</button>
              </div>
              <p className="text-sm text-brand-ink/60 mb-6">
                ₱{Number(selected.session_price).toLocaleString()}/session
              </p>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="text-sm font-medium block mb-2">Pick a date & time</label>
                  <BookingCalendar psychologistId={selected.psychologist_id} onSelect={setSchedule} />
                </div>

                {careCredits?.available_count > 0 ? (
                  <div className="flex items-center justify-between gap-3 bg-brand-primary/5 rounded-xl p-4">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <IconWallet size={18} className="text-brand-primary shrink-0" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium">Use a Care Credit</p>
                        <p className="text-xs text-brand-ink/50">
                          You have {careCredits.available_count} available · ₱{careCredits.available_amount.toLocaleString()}. Covers this session in full.
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setUseCredit((v) => !v)}
                      aria-pressed={useCredit}
                      className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${useCredit ? 'bg-brand-primary' : 'bg-brand-ink/20'}`}
                    >
                      <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${useCredit ? 'translate-x-5' : ''}`} />
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-brand-ink/40 flex items-center gap-1.5">
                    <IconWallet size={14} className="shrink-0" />
                    No Care Credits available — payment is collected when you confirm.
                  </p>
                )}

                {status && <p className="text-sm text-brand-primary font-medium">{status}</p>}

                <button
                  type="submit"
                  disabled={loading || !schedule}
                  className="w-full bg-brand-primary text-white py-2.5 rounded-full font-medium hover:bg-brand-primary-dark transition-colors disabled:opacity-60"
                >
                  {loading ? 'Booking...' : schedule ? 'Confirm booking' : 'Select a time above'}
                </button>
              </form>
            </div>
          </div>
        )}

        {showSessions && (
          <div
            className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center px-6"
            onClick={() => setShowSessions(false)}
          >
            <div
              className="bg-brand-surface rounded-2xl shadow-sm p-6 max-w-xl w-full max-h-[85vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-4">
                <p className="font-display text-lg font-semibold">Scheduled Sessions</p>
                <button onClick={() => setShowSessions(false)} className="text-brand-ink/50 text-xl">✕</button>
              </div>

              {bookingActionError && <p className="text-sm text-red-600 mb-3">{bookingActionError}</p>}

              {bookings.length === 0 ? (
                <p className="text-sm text-brand-ink/50">No sessions yet.</p>
              ) : (
                <div className="space-y-3">
                  {bookings.map((b) => {
                    const canManage = b.status === 'pending' || b.status === 'confirmed';
                    const payment = b.Payment?.[0];
                    const isPaid = payment?.status === 'paid';
                    const isPending = payment?.status === 'pending';
                    return (
                      <div key={b.booking_id} className="border border-brand-ink/10 rounded-xl p-4">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <div>
                            <p className="text-sm font-semibold">
                              {b.Psychologist?.User?.name || `Psychologist #${b.psychologist_id}`}
                            </p>
                            <p className="text-xs text-brand-ink/60 mt-1">
                              {new Date(b.schedule).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}
                              {' · '}
                              <span className="capitalize">{b.status}</span>
                              {isPaid && <span className="text-green-700"> · Paid</span>}
                              {isPending && <span className="text-amber-600"> · Payment due</span>}
                            </p>
                          </div>
                          {canManage && (
                            <div className="flex items-center gap-2 shrink-0">
                              {isPending && (
                                <button
                                  onClick={() => handlePaySession(payment.payment_id)}
                                  disabled={payingId === payment.payment_id}
                                  className="text-xs font-medium px-3 py-1.5 rounded-full text-white disabled:opacity-60"
                                  style={{ backgroundColor: '#2b4d3f' }}
                                >
                                  {payingId === payment.payment_id ? 'Paying...' : `Pay ₱${Number(payment.amount).toLocaleString()}`}
                                </button>
                              )}
                              <button
                                onClick={() => {
                                  setReschedulingId(reschedulingId === b.booking_id ? null : b.booking_id);
                                  setRescheduleValue('');
                                }}
                                className="text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/20"
                              >
                                Reschedule
                              </button>
                              {!isPaid && (
                                <button
                                  onClick={() => confirmCancelBooking(b.booking_id)}
                                  className="text-xs font-medium px-3 py-1.5 rounded-full border border-red-300 text-red-600"
                                >
                                  Cancel
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {reschedulingId === b.booking_id && (
                          <div className="mt-3 flex items-center gap-2 flex-wrap">
                            <input
                              type="datetime-local"
                              value={rescheduleValue}
                              onChange={(e) => setRescheduleValue(e.target.value)}
                              className="border border-brand-ink/15 rounded-lg px-3 py-1.5 text-sm"
                            />
                            <button
                              onClick={() => handleReschedule(b.booking_id)}
                              disabled={!rescheduleValue}
                              className="text-xs font-medium px-3 py-1.5 rounded-full bg-brand-primary text-white disabled:opacity-60"
                            >
                              Confirm new time
                            </button>
                            {b.status === 'confirmed' && (
                              <p className="text-xs text-brand-ink/50 w-full">
                                Your session stays confirmed and paid -- only the time changes.
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />

      {bookingSuccess && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center px-6" onClick={() => setBookingSuccess(null)}>
          <div
            role="dialog" aria-modal="true" aria-labelledby="booking-success-title"
            className="bg-brand-surface rounded-2xl shadow-sm p-6 max-w-sm w-full text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="mx-auto mb-3 w-14 h-14 rounded-full flex items-center justify-center bg-green-50 text-green-700">
              <IconCircleCheck size={30} />
            </span>
            <p id="booking-success-title" className="font-display text-xl font-semibold">Thank you for booking!</p>
            <p className="text-sm text-brand-ink/70 mt-2">
              Your session with <span className="font-semibold text-brand-ink">{bookingSuccess.name}</span> is confirmed for
            </p>
            <p className="text-sm font-semibold text-brand-ink mt-1">{bookingSuccess.dateLabel}</p>
            {bookingSuccess.coverage && <p className="text-xs text-brand-ink/50 mt-2">{bookingSuccess.coverage}</p>}
            {bookingSuccess.note && (
              <p className="flex items-start gap-1.5 text-left text-xs text-amber-700 bg-amber-50 rounded-xl p-3 mt-3">
                <IconAlertTriangle size={14} className="shrink-0 mt-px" /> {bookingSuccess.note}
              </p>
            )}
            <p className="text-xs text-brand-ink/50 mt-3">
              You can view or reschedule it anytime under View Scheduled Sessions. Have a question for them? Tap the message icon on their card.
            </p>
            <div className="flex gap-2 mt-5">
              <button
                onClick={() => { setBookingSuccess(null); openSessionsModal(); }}
                className="flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5"
              >
                View sessions
              </button>
              <button
                onClick={() => setBookingSuccess(null)}
                className="flex-1 text-sm font-medium py-2.5 rounded-full text-white hover:opacity-90"
                style={{ backgroundColor: '#2b4d3f' }}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {activeInquiry && (
        <InquiryWidget
          psychologist={activeInquiry}
          residentId={user.user_id}
          onClose={() => setActiveInquiry(null)}
        />
      )}
    </Layout>
  );
}

export default BookCounseling;
