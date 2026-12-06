import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Layout from '../components/Layout';
import { useT } from '../utils/i18n';
import { deriveStatus, STATUS_META } from '../utils/appointmentStatus';
import ConfirmDialog from '../components/ConfirmDialog';
import EmotionPicker from '../components/EmotionPicker';
import MoodGate from '../components/MoodGate';
import HotlinesCard from '../components/HotlinesCard';
import WeeklyMoodChart from '../components/WeeklyMoodChart';
import { IconArrowRight, IconCalendarEvent } from '@tabler/icons-react';
import { API_URL, authHeader } from '../config';
import { useMessageEvents } from '../utils/messageStream';

function Dashboard() {
  const t = useT();
  const navigate = useNavigate();
  const [bookings, setBookings] = useState([]);
  const [moodEntries, setMoodEntries] = useState([]);
  const [moodLoaded, setMoodLoaded] = useState(false);
  const [moodGateDismissed, setMoodGateDismissed] = useState(false);
  const [savingMood, setSavingMood] = useState(false);
  const [emergencyContacts, setEmergencyContacts] = useState([]);
  const [barangayName, setBarangayName] = useState('');
  const user = JSON.parse(localStorage.getItem('openup_user') || 'null');

  const loadMoodEntries = () => {
    fetch(`${API_URL}/mood-entries/user/${user.user_id}`)
      .then((res) => res.json())
      .then((data) => {
        setMoodEntries(Array.isArray(data) ? data : []);
        setMoodLoaded(true);
      })
      // Leave moodLoaded false on failure -- the popup just won't show rather
      // than risk nagging someone who already answered.
      .catch(() => {});
  };

  const loadBookings = () => {
    fetch(`${API_URL}/bookings/user/${user.user_id}`)
      .then((res) => res.json())
      .then((data) => setBookings(Array.isArray(data) ? data : []))
      .catch(() => {});
  };

  // Platform hotlines + this resident's own barangay's verified contacts (the
  // server decides the barangay from the signed-in account). Refreshes live
  // when the barangay's contacts change.
  const loadEmergencyContacts = () => {
    fetch(`${API_URL}/me/emergency-contacts`, { headers: authHeader() })
      .then((res) => res.json())
      .then((data) => setEmergencyContacts(Array.isArray(data) ? data : []))
      .catch(() => {});
  };

  const loadBarangayName = () => {
    fetch(`${API_URL}/barangays`)
      .then((res) => res.json())
      .then((data) => {
        const match = Array.isArray(data) && data.find((b) => b.barangay_id === user.barangay_id);
        if (match) setBarangayName(match.name);
      })
      .catch(() => {});
  };

  useEffect(() => {
    if (!user) {
      navigate('/', { state: { authMode: 'login' } });
      return;
    }

    loadBookings();
    loadMoodEntries();
    loadEmergencyContacts();
    loadBarangayName();
  }, [user, navigate]);

  // Hotlines updated by the Barangay Admin / Super Admin: refresh without a reload.
  useMessageEvents((e) => {
    if (e.type === 'contacts' && (e.payload?.barangay_id == null || e.payload.barangay_id === user?.barangay_id)) loadEmergencyContacts();
  });

  const [bookingActionError, setBookingActionError] = useState('');
  const [reschedulingId, setReschedulingId] = useState(null);
  const [rescheduleValue, setRescheduleValue] = useState('');
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [sessionTab, setSessionTab] = useState('upcoming');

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

  const confirmCancelBooking = (bookingId) => {
    setConfirmDialog({
      title: t('Cancel Appointment'),
      message: t('The psychologist will be notified and the time slot will be released. Any Care Credit or payment tied to it will be released.'),
      question: t('Are you sure you want to cancel this appointment?'),
      cancelLabel: t('Keep Appointment'), confirmLabel: t('Yes, Cancel Appointment'), tone: 'warning',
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


  const handleLogMood = async (emotion) => {
    setSavingMood(true);
    try {
      await fetch(`${API_URL}/mood-entries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: user.user_id, mood_level: emotion.level, mood_label: emotion.label }),
      });
      loadMoodEntries();
    } catch {
      // silent fail is fine here; the chart just won't update
    } finally {
      setSavingMood(false);
    }
  };

  if (!user) return null;

  const firstName = user.name.split(' ')[0];
  const today = new Date().toISOString().split('T')[0];
  const todayEntry = moodEntries.find((e) => e.entry_date === today);
  const showMoodGate = moodLoaded && !todayEntry && !moodGateDismissed;

  // Upcoming = still-active bookings in the future; everything else is history.
  const ENDED = ['cancelled', 'declined', 'reschedule_rejected', 'completed'];
  const now = new Date();
  const upcoming = bookings
    .filter((b) => !ENDED.includes(deriveStatus(b)) && new Date(b.schedule) >= now)
    .sort((a, b) => new Date(a.schedule) - new Date(b.schedule));
  const past = bookings
    .filter((b) => !upcoming.includes(b))
    .sort((a, b) => new Date(b.schedule) - new Date(a.schedule));
  // The green "Join" card: the next confirmed (paid) session only, never a cancelled one.
  const nextSession = upcoming.find((b) => deriveStatus(b) === 'confirmed_paid');
  const shownUpcoming = upcoming.filter((b) => b !== nextSession);
  const sessionList = sessionTab === 'upcoming' ? shownUpcoming : past;

  return (
    <Layout>
      <div className="max-w-5xl mx-auto grid lg:grid-cols-[1fr_280px] gap-6 items-start">
        <div className="max-w-2xl space-y-6">
        <div>
          <h1 className="font-display text-2xl font-semibold">{t('Hi, {name}', { name: firstName })} 🌿</h1>
          <p className="text-brand-ink/60 text-sm">{t('How are you feeling today?')}</p>
        </div>

        <div className="bg-brand-primary rounded-2xl p-6">
          <p className="text-white font-medium mb-4">{t('How are you right now?')}</p>
          <EmotionPicker
            selectedLabel={todayEntry?.mood_label}
            onPick={handleLogMood}
            disabled={savingMood}
            variant="dark"
            compact
          />
        </div>

        <Link
          to="/assessment"
          className="flex items-center justify-between bg-brand-primary/10 rounded-2xl p-5 hover:bg-brand-primary/15 transition-colors"
        >
          <div>
            <p className="font-medium text-sm">{t('Not sure how you feel?')}</p>
            <p className="text-brand-ink/60 text-sm">{t('Take your monthly wellness check-in')}</p>
          </div>
          <span className="bg-brand-primary text-white text-sm font-medium px-4 py-2 rounded-full">
            {t('Start')}
          </span>
        </Link>

        <div className="grid grid-cols-3 gap-3">
          <Link
            to="/crisis-companion"
            className="bg-brand-surface rounded-2xl shadow-sm p-4 flex flex-col items-center gap-2 hover:shadow-md transition-shadow"
          >
            <span className="text-2xl">💬</span>
            <span className="text-sm font-medium">{t('Talk')}</span>
          </Link>
          <Link
            to="/booking"
            className="bg-brand-surface rounded-2xl shadow-sm p-4 flex flex-col items-center gap-2 hover:shadow-md transition-shadow"
          >
            <span className="text-2xl">📅</span>
            <span className="text-sm font-medium">{t('Book')}</span>
          </Link>
          <Link
            to="/voice-journal"
            className="bg-brand-surface rounded-2xl shadow-sm p-4 flex flex-col items-center gap-2 hover:shadow-md transition-shadow"
          >
            <span className="text-2xl">🎙️</span>
            <span className="text-sm font-medium">{t('Journal')}</span>
          </Link>
        </div>

        {nextSession && (
          <div className="bg-brand-primary rounded-2xl p-5 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="w-11 h-11 rounded-full bg-white/20 text-white font-semibold flex items-center justify-center shrink-0">
                {(nextSession.Psychologist?.User?.name || '?')
                  .split(' ')
                  .map((w) => w[0])
                  .join('')
                  .slice(0, 2)}
              </span>
              <div>
                <p className="text-white font-medium text-sm">
                  {nextSession.Psychologist?.User?.name || t('Your psychologist')}
                </p>
                <p className="text-white/70 text-sm">
                  {new Date(nextSession.schedule).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}
                </p>
              </div>
            </div>
            <Link
              to={`/session/${nextSession.booking_id}`}
              className="bg-white text-brand-primary text-sm font-medium px-5 py-2 rounded-full hover:bg-white/90"
            >
              {t('Join')}
            </Link>
          </div>
        )}

        {bookings.length > 0 && (
          <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
            <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
              <p className="font-display text-lg font-semibold flex items-center gap-2"><IconCalendarEvent size={20} className="text-brand-primary" /> {t('Your sessions')}</p>
              <div className="inline-flex rounded-full bg-brand-bg p-1" role="tablist">
                {[['upcoming', 'Upcoming', shownUpcoming.length], ['past', 'Past', past.length]].map(([k, l, n]) => (
                  <button key={k} type="button" role="tab" aria-selected={sessionTab === k} onClick={() => setSessionTab(k)}
                    className={`text-xs font-medium px-3.5 py-1.5 rounded-full transition-colors ${sessionTab === k ? 'bg-white shadow-sm text-brand-ink' : 'text-brand-ink/55 hover:text-brand-ink'}`}>
                    {t(l)} <span className="text-brand-ink/40">{n}</span>
                  </button>
                ))}
              </div>
            </div>
            {bookingActionError && <p className="text-sm text-red-600 mb-3">{bookingActionError}</p>}
            {sessionList.length === 0 ? (
              <p className="text-sm text-brand-ink/55 py-3">
                {t(sessionTab === 'upcoming' ? (nextSession ? 'No other upcoming sessions.' : 'No upcoming sessions.') : 'No past sessions yet.')}
                {sessionTab === 'upcoming' && <> <Link to="/booking" className="font-medium text-brand-primary hover:underline">{t('Book a session')}</Link></>}
              </p>
            ) : (
              <div className="space-y-2.5">
              {sessionList.slice(0, 3).map((b) => {
                const payment = b.Payment?.[0];
                const isPaid = payment?.status === 'paid';
                const canManage = b.status === 'pending' || b.status === 'confirmed';
                return (
                  <div key={b.booking_id} className="border border-brand-ink/10 rounded-xl p-3 hover:border-brand-primary/25 transition-colors">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-12 h-12 rounded-xl bg-brand-primary/10 text-brand-primary flex flex-col items-center justify-center shrink-0 leading-none">
                          <span className="text-[10px] font-semibold uppercase">{new Date(b.schedule).toLocaleDateString('en-PH', { month: 'short' })}</span>
                          <span className="text-lg font-semibold">{new Date(b.schedule).getDate()}</span>
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold truncate">
                            {b.Psychologist?.User?.name || `Psychologist #${b.psychologist_id}`}
                          </p>
                          <p className="text-xs text-brand-ink/60 mt-0.5 flex items-center gap-1.5 flex-wrap">
                            <span>{new Date(b.schedule).toLocaleString('en-PH', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}{sessionTab === 'past' ? `, ${new Date(b.schedule).getFullYear()}` : ''}</span>
                            <span className="inline-flex items-center gap-1"><span className={`w-1.5 h-1.5 rounded-full ${STATUS_META[deriveStatus(b)]?.dot || 'bg-slate-400'}`} />{t(STATUS_META[deriveStatus(b)]?.label || b.status)}</span>
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {payment && payment.status === 'pending' && ['awaiting_payment', 'reschedule_accepted', 'confirmed'].includes(b.status) && (
                          <Link
                            to={`/appointments?id=${b.booking_id}`}
                            className="text-xs font-medium px-3 py-1.5 rounded-full bg-brand-primary text-white"
                          >
                            {t('Pay')} ₱{Number(payment.amount).toLocaleString()}
                          </Link>
                        )}
                        {isPaid && (
                          <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-green-100 text-green-700">
                            {t('Paid')}
                          </span>
                        )}
                        {canManage && (
                          <>
                            <button
                              onClick={() => {
                                setReschedulingId(reschedulingId === b.booking_id ? null : b.booking_id);
                                setRescheduleValue('');
                              }}
                              className="text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/20 hover:bg-brand-primary/5 hover:border-brand-primary/40 transition-colors"
                            >
                              {t('Reschedule')}
                            </button>
                            {!isPaid && (
                              <button
                                onClick={() => confirmCancelBooking(b.booking_id)}
                                className="text-xs font-medium px-3 py-1.5 rounded-full border border-red-300 text-red-600 hover:bg-red-50 transition-colors"
                              >
                                {t('Cancel')}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    {reschedulingId === b.booking_id && (
                      <div className="mt-3 flex items-center gap-2">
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
                          {t('Confirm new time')}
                        </button>
                      </div>
                    )}
                    {reschedulingId === b.booking_id && b.status === 'confirmed' && (
                      <p className="text-xs text-brand-ink/50 mt-2">
                        {t('Your session stays confirmed and paid — only the time changes.')}
                      </p>
                    )}
                  </div>
                );
              })}
              </div>
            )}
            <Link to="/appointments" className="mt-4 flex items-center justify-center gap-1.5 text-sm font-medium text-brand-primary rounded-full py-2 hover:bg-brand-primary/5 transition-colors">
              {sessionList.length > 3 ? t('View all {count} sessions', { count: sessionList.length }) : t('Open My Appointments')} <IconArrowRight size={15} />
            </Link>
          </div>
        )}

        <WeeklyMoodChart entries={moodEntries} />
        </div>

        <HotlinesCard barangayName={barangayName} emergencyContacts={emergencyContacts} />
      </div>

      <ConfirmDialog dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />
      {showMoodGate && (
        <MoodGate
          user={user}
          onLogged={() => { setMoodGateDismissed(true); loadMoodEntries(); }}
          onSkip={() => setMoodGateDismissed(true)}
        />
      )}
    </Layout>
  );
}

export default Dashboard;
