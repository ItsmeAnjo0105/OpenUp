import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  IconArrowLeft, IconSearch, IconCalendarEvent, IconChevronRight, IconUsersGroup, IconMoodSad, IconMoodEmpty,
  IconCloudRain, IconHeartHandshake, IconUsers, IconMessageCircle2, IconCircleCheck, IconInfoCircle, IconX,
  IconHeadphones, IconMapPin,
} from '@tabler/icons-react';
import Layout from '../components/Layout';
import PsychologistCard from '../components/PsychologistCard';
import PsychologistProfileModal from '../components/PsychologistProfileModal';
import BookingCalendar from '../components/BookingCalendar';
import InquiryWidget from '../components/InquiryWidget';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';
import { formatSlotRange } from '../utils/time';

const CATEGORIES = [
  { label: 'All', icon: IconUsersGroup },
  { label: 'Anxiety', icon: IconMoodEmpty },
  { label: 'Stress', icon: IconCloudRain },
  { label: 'Depression', icon: IconMoodSad },
  { label: 'Self-Esteem', icon: IconHeartHandshake },
  { label: 'Relationships', icon: IconUsers },
];

const MODE_LABEL = { online: 'Online', face_to_face: 'Face-to-Face' };

// schedule is always "YYYY-MM-DDTHH:MM:00+08:00" from BookingCalendar.
const whenLabel = (schedule, dateStyle = 'medium') => `${new Date(schedule).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', dateStyle })}, ${formatSlotRange(schedule.slice(11, 16))}`;
const STATE_ORDER = { available: 0, busy: 1, unavailable: 2 };

const MODE_INFO = {
  online: { icon: IconHeadphones, title: 'Online session', hint: "Audio call in OpenUp. You'll join from My Appointments." },
  face_to_face: { icon: IconMapPin, title: 'Face-to-face session', hint: 'Meet the psychologist in person at the agreed place.' },
};

function ModeInfo({ mode }) {
  const info = MODE_INFO[mode];
  const Icon = info.icon;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-brand-ink/10 bg-brand-bg/60 px-4 py-3">
      <span className="w-9 h-9 rounded-full bg-brand-primary/10 text-brand-primary flex items-center justify-center shrink-0"><Icon size={18} /></span>
      <div className="min-w-0">
        <p className="text-sm font-medium">{info.title}</p>
        <p className="text-xs text-brand-ink/55">{info.hint}</p>
      </div>
      <span className="ml-auto text-[11px] text-brand-ink/45 shrink-0">Only option</span>
    </div>
  );
}

function ModeOption({ mode, checked, onSelect }) {
  const info = MODE_INFO[mode];
  const Icon = info.icon;
  return (
    <button
      type="button" role="radio" aria-checked={checked} onClick={onSelect}
      className={`flex items-center gap-3 text-left rounded-xl border px-4 py-3 transition-colors ${checked ? 'border-brand-primary bg-brand-primary/5 ring-1 ring-brand-primary' : 'border-brand-ink/15 hover:bg-brand-ink/[0.03]'}`}
    >
      <span className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${checked ? 'border-brand-primary' : 'border-brand-ink/30'}`}>
        {checked && <span className="w-2 h-2 rounded-full bg-brand-primary" />}
      </span>
      <Icon size={18} className={checked ? 'text-brand-primary shrink-0' : 'text-brand-ink/45 shrink-0'} />
      <span className="min-w-0">
        <span className="block text-sm font-medium">{info.title}</span>
        <span className="block text-xs text-brand-ink/55">{info.hint}</span>
      </span>
    </button>
  );
}

const REQUEST_SUCCESS_MESSAGE =
  'Your appointment request has been submitted successfully! Please wait while the psychologist reviews your request. You will receive a notification once a decision has been made.';

function BookCounseling() {
  const navigate = useNavigate();
  const [psychologists, setPsychologists] = useState([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [selected, setSelected] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [schedule, setSchedule] = useState('');
  const [mode, setMode] = useState('online');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [activeInquiry, setActiveInquiry] = useState(null);
  const [submitted, setSubmitted] = useState(null); // { name, when }
  const user = JSON.parse(localStorage.getItem('openup_user') || 'null');

  // Today's open slots and the Available/Unavailable tag change as people book,
  // cancel or edit hours, so refresh every 30 s and whenever the tab is focused.
  useEffect(() => {
    const load = () => fetch(`${API_URL}/psychologists`)
      .then((res) => res.json())
      .then((data) => { if (Array.isArray(data)) setPsychologists(data); })
      .catch(() => {});
    load();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30000);
    const onFocus = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onFocus);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onFocus); };
  }, []);

  const availableCount = psychologists.filter((p) => p.availability_status?.state === 'available').length;
  const filteredPsychologists = psychologists.filter((p) => {
    if (category !== 'All' && !(p.specialties || []).includes(category)) return false;
    if (search && !(p.User?.name || '').toLowerCase().includes(search.toLowerCase())) return false;
    if (availableOnly && p.availability_status?.state !== 'available') return false;
    return true;
  }).sort((a, b) => (STATE_ORDER[a.availability_status?.state] ?? 3) - (STATE_ORDER[b.availability_status?.state] ?? 3));

  const modesFor = (p) => {
    const offered = (p?.consultation_types || []).filter((m) => MODE_LABEL[m]);
    return offered.length ? offered : ['online'];
  };

  const openBookingModal = (psychologist) => {
    setSelected(psychologist);
    setSchedule('');
    setReason('');
    setError('');
    setMode(modesFor(psychologist)[0]);
  };

  const closeModal = () => {
    if (loading) return;
    setSelected(null);
    setError('');
  };

  // Saves a Pending Approval request. No payment and no Care Credit are taken now.
  const submitRequest = async () => {
    setError('');
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/bookings`, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ psychologist_id: selected.psychologist_id, schedule, consultation_mode: mode, reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not submit your request. Please try again.');
      setSubmitted({
        name: selected.User?.name || 'the psychologist',
        when: whenLabel(schedule, 'full'),
      });
      setSelected(null);
    } catch (err) {
      throw new Error(err.message === 'Failed to fetch' ? 'Could not reach the server.' : err.message, { cause: err });
    } finally {
      setLoading(false);
    }
  };

  const requestAppointment = (e) => {
    e.preventDefault();
    if (!schedule) return;
    confirmAction({
      title: 'Request Appointment',
      message: 'Your request will be sent to the psychologist for review. No payment is taken now.',
      details: [
        { label: 'Psychologist', value: selected.User?.name },
        { label: 'Date & time', value: whenLabel(schedule) },
        { label: 'Consultation', value: MODE_LABEL[mode] },
        { label: 'Consultation fee', value: `₱${Number(selected.session_price).toLocaleString()}` },
      ],
      question: 'Are you sure you want to request this appointment?',
      cancelLabel: 'Go Back',
      confirmLabel: 'Yes, Request Appointment',
      tone: 'important',
      onConfirm: submitRequest,
    });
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
            <Link
              to="/appointments"
              className="flex items-center justify-center gap-1.5 text-xs font-medium px-3.5 py-2 rounded-full border border-brand-ink/20 whitespace-nowrap bg-brand-surface"
            >
              <IconCalendarEvent size={14} /> My Appointments <IconChevronRight size={13} />
            </Link>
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
          <button
            type="button" onClick={() => setAvailableOnly((v) => !v)} aria-pressed={availableOnly}
            className={`flex items-center gap-1.5 text-xs font-medium px-3.5 py-2 rounded-full border transition-colors sm:ml-auto ${
              availableOnly ? 'bg-emerald-600 text-white border-emerald-600' : 'border-emerald-300 text-emerald-800 bg-emerald-50 hover:bg-emerald-100'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${availableOnly ? 'bg-white' : 'bg-emerald-500'}`} /> Available today
            <span className={availableOnly ? 'text-white/75' : 'text-emerald-700/70'}>{availableCount}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">
          <div className="flex items-start gap-3 bg-brand-surface rounded-2xl border border-brand-ink/10 p-4">
            <span className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-white" style={{ backgroundColor: '#2b4d3f' }}>
              <IconCalendarEvent size={17} />
            </span>
            <div>
              <p className="text-sm font-semibold">Already know your psychologist?</p>
              <p className="text-xs text-brand-ink/60 mt-0.5">
                Tap <span className="font-medium text-brand-ink/80">Book an appointment</span> to request a time. You'll pay only after the psychologist accepts.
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
          <p className="text-brand-ink/50 text-sm">{availableOnly ? 'No psychologist has an open time left today. Turn off "Available today" to see their next openings.' : 'No psychologists match this search or category.'}</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredPsychologists.map((p) => (
              <PsychologistCard key={p.psychologist_id} psychologist={p} onBook={openBookingModal} onMessage={setActiveInquiry} onView={setViewing} />
            ))}
          </div>
        )}

        {selected && (
          <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center px-4 py-6" onClick={closeModal}>
            <div
              className="bg-brand-surface rounded-2xl shadow-sm p-6 max-w-xl w-full max-h-[92vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-1">
                <p className="font-display text-lg font-semibold">
                  {selected.User?.name || `Psychologist #${selected.psychologist_id}`}
                </p>
                <button onClick={closeModal} aria-label="Close" className="text-brand-ink/50 hover:text-brand-ink/80"><IconX size={20} /></button>
              </div>
              <p className="text-sm text-brand-ink/60 mb-6">
                ₱{Number(selected.session_price).toLocaleString()}/session
              </p>

              <form onSubmit={requestAppointment} className="space-y-4">
                <div>
                  <label className="text-sm font-medium block mb-2">Pick a date &amp; time</label>
                  <BookingCalendar psychologistId={selected.psychologist_id} onSelect={setSchedule} />
                </div>

                <div>
                  <p id="consult-type-label" className="text-sm font-medium mb-2">Consultation type</p>
                  {modesFor(selected).length === 1 ? (
                    // Only one option: show it as information, not as a button.
                    <ModeInfo mode={modesFor(selected)[0]} />
                  ) : (
                    <div role="radiogroup" aria-labelledby="consult-type-label" className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {modesFor(selected).map((m) => (
                        <ModeOption key={m} mode={m} checked={mode === m} onSelect={() => setMode(m)} />
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor="appt-reason" className="text-sm font-medium block mb-2">
                    Reason for consultation <span className="text-brand-ink/40 font-normal">(optional)</span>
                  </label>
                  <textarea
                    id="appt-reason" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)}
                    placeholder="Share anything that helps the psychologist prepare, e.g. what you'd like to talk about."
                    className="w-full border border-brand-ink/15 rounded-xl px-3 py-2 text-sm bg-white resize-none"
                  />
                </div>

                <p className="flex items-start gap-2 text-xs text-brand-ink/60 bg-brand-primary/5 rounded-xl p-3">
                  <IconInfoCircle size={15} className="shrink-0 mt-px text-brand-primary" />
                  No payment is taken now. The psychologist reviews your request first. Once they accept, you'll be asked to pay
                  (with a Care Credit or online) to confirm the appointment.
                </p>

                {error && <p className="text-sm text-red-600">{error}</p>}

                <button
                  type="submit"
                  disabled={loading || !schedule}
                  className="w-full bg-brand-primary text-white py-2.5 rounded-full font-medium hover:bg-brand-primary-dark transition-colors disabled:opacity-60"
                >
                  {loading ? 'Submitting request…' : schedule ? 'Request Appointment' : 'Select a time above'}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>

      {submitted && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center px-6" onClick={() => setSubmitted(null)}>
          <div
            role="dialog" aria-modal="true" aria-labelledby="request-success-title"
            className="bg-brand-surface rounded-2xl shadow-sm p-6 max-w-sm w-full text-center"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="mx-auto mb-3 w-14 h-14 rounded-full flex items-center justify-center bg-green-50 text-green-700">
              <IconCircleCheck size={30} />
            </span>
            <p id="request-success-title" className="font-display text-xl font-semibold">Request submitted</p>
            <p className="text-sm text-brand-ink/70 mt-2 leading-relaxed">{REQUEST_SUCCESS_MESSAGE}</p>
            <p className="text-xs text-brand-ink/50 mt-3">
              {submitted.name} · {submitted.when} · <span className="font-medium text-brand-ink/70">Pending Approval</span>
            </p>
            <div className="flex gap-2 mt-5">
              <button
                onClick={() => navigate('/appointments')}
                className="flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5"
              >
                My Appointments
              </button>
              <button
                onClick={() => setSubmitted(null)}
                className="flex-1 text-sm font-medium py-2.5 rounded-full text-white hover:opacity-90"
                style={{ backgroundColor: '#2b4d3f' }}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {viewing && (
        <PsychologistProfileModal
          psychologist={psychologists.find((x) => x.psychologist_id === viewing.psychologist_id) || viewing}
          onClose={() => setViewing(null)}
          onBook={(p) => { setViewing(null); openBookingModal(p); }}
          onMessage={(p) => { setViewing(null); setActiveInquiry(p); }}
        />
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
