import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  IconArrowLeft, IconSearch, IconCalendarEvent, IconChevronRight, IconUsersGroup, IconMoodSad, IconMoodEmpty,
  IconCloudRain, IconHeartHandshake, IconUsers, IconMessageCircle2, IconCircleCheck, IconInfoCircle, IconX,
} from '@tabler/icons-react';
import Layout from '../components/Layout';
import PsychologistCard from '../components/PsychologistCard';
import BookingCalendar from '../components/BookingCalendar';
import InquiryWidget from '../components/InquiryWidget';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';

const CATEGORIES = [
  { label: 'All', icon: IconUsersGroup },
  { label: 'Anxiety', icon: IconMoodEmpty },
  { label: 'Stress', icon: IconCloudRain },
  { label: 'Depression', icon: IconMoodSad },
  { label: 'Self-Esteem', icon: IconHeartHandshake },
  { label: 'Relationships', icon: IconUsers },
];

const MODE_LABEL = { online: 'Online', face_to_face: 'Face-to-Face' };

const REQUEST_SUCCESS_MESSAGE =
  'Your appointment request has been submitted successfully! Please wait while the psychologist reviews your request. You will receive a notification once a decision has been made.';

function BookCounseling() {
  const navigate = useNavigate();
  const [psychologists, setPsychologists] = useState([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [selected, setSelected] = useState(null);
  const [schedule, setSchedule] = useState('');
  const [mode, setMode] = useState('online');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [activeInquiry, setActiveInquiry] = useState(null);
  const [submitted, setSubmitted] = useState(null); // { name, when }
  const user = JSON.parse(localStorage.getItem('openup_user') || 'null');

  useEffect(() => {
    fetch(`${API_URL}/psychologists`)
      .then((res) => res.json())
      .then((data) => setPsychologists(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, []);

  const filteredPsychologists = psychologists.filter((p) => {
    if (category !== 'All' && !(p.specialties || []).includes(category)) return false;
    if (search && !(p.User?.name || '').toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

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
        when: new Date(schedule).toLocaleString('en-PH', { dateStyle: 'full', timeStyle: 'short' }),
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
        { label: 'Date & time', value: new Date(schedule).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) },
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
          <p className="text-brand-ink/50 text-sm">No psychologists match this search or category.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredPsychologists.map((p) => (
              <PsychologistCard key={p.psychologist_id} psychologist={p} onBook={openBookingModal} onMessage={setActiveInquiry} />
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
                  <label className="text-sm font-medium block mb-2">Consultation type</label>
                  <div className="flex gap-2">
                    {modesFor(selected).map((m) => (
                      <button
                        type="button" key={m} onClick={() => setMode(m)}
                        className={`flex-1 text-sm font-medium py-2.5 rounded-full border transition-colors ${mode === m ? 'bg-brand-primary text-white border-brand-primary' : 'border-brand-ink/15 text-brand-ink/70 hover:bg-brand-ink/5'}`}
                      >
                        {MODE_LABEL[m]}
                      </button>
                    ))}
                  </div>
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
