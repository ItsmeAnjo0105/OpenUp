import { useState } from 'react';
import {
  IconX, IconUser, IconMail, IconMapPin, IconCalendarEvent, IconClock, IconVideo, IconBuildingHospital,
  IconCash, IconNotes, IconCheck, IconBan, IconCalendarRepeat, IconReceipt,
} from '@tabler/icons-react';
import ConfirmDialog from '../ConfirmDialog';
import BookingCalendar from '../BookingCalendar';
import { API_URL, authHeader } from '../../config';
import { playHover, playClick } from '../../utils/sound';
import {
  deriveStatus, STATUS_META, formatTimeRange, residentName, CONSULTATION_MODE_LABEL, formatWhen,
} from '../../utils/appointmentStatus';

function Row({ icon: Icon, label, children }) {
  return (
    <div className="flex items-start gap-3 py-2">
      <Icon size={17} className="text-brand-primary shrink-0 mt-0.5" />
      <div className="min-w-0">
        <p className="text-xs text-brand-ink/50">{label}</p>
        <div className="text-sm font-medium text-brand-ink wrap-break-word">{children}</div>
      </div>
    </div>
  );
}

const dateLong = (iso) => new Date(iso).toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

// Psychologist's view of one appointment: who, when, and the decision actions.
function AppointmentDetailModal({ booking, sessionPrice, onClose, onChanged }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [mode, setMode] = useState(null); // 'decline' | 'reschedule'
  const [declineReason, setDeclineReason] = useState('');
  const [newSchedule, setNewSchedule] = useState('');
  const [rescheduleNote, setRescheduleNote] = useState('');

  const status = deriveStatus(booking);
  const meta = STATUS_META[status];
  const payments = Array.isArray(booking.Payment) ? booking.Payment : [];
  const paid = payments.find((p) => p.status === 'paid');
  const fee = (paid || payments.find((p) => p.status === 'pending'))?.amount ?? sessionPrice ?? null;
  const isPast = new Date(booking.schedule) <= new Date();
  const canComplete = status === 'confirmed_paid' && Boolean(paid) && isPast;
  const canPropose = ['pending', 'awaiting_payment', 'reschedule_accepted', 'confirmed_paid'].includes(status) && !isPast;
  const canCancel = ['awaiting_payment', 'reschedule_proposed', 'reschedule_accepted', 'confirmed_paid'].includes(status) && !booking.completed_at;

  const run = async (url, body, label) => {
    setError('');
    setBusy(label);
    try {
      const res = await fetch(`${API_URL}${url}`, {
        method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || 'Something went wrong.'); return false; }
      onChanged();
      return true;
    } catch {
      setError('Could not reach the server.');
      return false;
    } finally {
      setBusy('');
    }
  };

  // For confirmed actions: on failure the error is shown inside the dialog
  // (which stays open); on success the details window closes.
  const confirmed = (url, body, label) => async () => {
    const ok = await run(url, body, label);
    if (!ok) return { error: 'The action could not be completed. See the message above and try again.' };
    onClose();
    return undefined;
  };
  const details = (extra = []) => [
    { label: 'Resident', value: residentName(booking) },
    { label: 'Date & time', value: formatWhen(booking.schedule) },
    { label: 'Consultation', value: CONSULTATION_MODE_LABEL[booking.consultation_mode] || 'Online' },
    ...extra,
  ];

  const accept = () => setConfirmDialog({
    title: 'Accept Appointment',
    message: 'The resident will be asked to pay to confirm the appointment, and this time will be held for them until the payment deadline.',
    details: details([{ label: 'Fee', value: fee != null ? `₱${Number(fee).toLocaleString()}` : null }]),
    question: "Are you sure you want to accept this resident's appointment request?",
    cancelLabel: 'Go Back', confirmLabel: 'Yes, Accept Appointment', tone: 'important',
    successMessage: 'Appointment accepted. The resident has been asked to pay.',
    onConfirm: confirmed(`/bookings/${booking.booking_id}/accept`, {}, 'accepting'),
  });

  const submitDecline = () => {
    if (declineReason.trim().length < 5) { setError('Please give the resident a reason (at least 5 characters).'); return; }
    setConfirmDialog({
      title: 'Decline Appointment',
      message: 'The resident will be notified with your reason, and the time slot becomes available again.',
      details: details([{ label: 'Your reason', value: declineReason.trim() }]),
      question: 'Are you sure you want to decline this appointment request?',
      cancelLabel: 'Cancel', confirmLabel: 'Yes, Decline', tone: 'warning',
      successMessage: 'Appointment request declined. The resident has been notified.',
      onConfirm: confirmed(`/bookings/${booking.booking_id}/decline`, { reason: declineReason.trim() }, 'declining'),
    });
  };

  const submitReschedule = () => {
    if (!newSchedule) { setError('Pick the new date and time.'); return; }
    if (rescheduleNote.trim().length < 5) { setError('Please explain the change to the resident (at least 5 characters).'); return; }
    setConfirmDialog({
      title: 'Propose New Schedule',
      message: 'The resident will be asked to accept the new time. Nothing changes until they accept.',
      details: [
        { label: 'Resident', value: residentName(booking) },
        { label: 'Current time', value: formatWhen(booking.schedule) },
        { label: 'Proposed time', value: formatWhen(newSchedule) },
      ],
      question: 'Are you sure you want to propose this new appointment schedule to the resident?',
      cancelLabel: 'Go Back', confirmLabel: 'Yes, Propose New Schedule', tone: 'neutral',
      successMessage: 'New schedule proposed. The resident has been notified.',
      onConfirm: confirmed(`/bookings/${booking.booking_id}/propose-reschedule`, { schedule: newSchedule, note: rescheduleNote.trim() }, 'proposing'),
    });
  };

  const cancel = () => setConfirmDialog({
    title: 'Cancel Appointment',
    message: `${residentName(booking)} will be notified and the time slot will be released.${paid ? ' Their payment will be refunded according to the cancellation policy.' : ''}`,
    details: details(),
    question: `Are you sure you want to cancel this appointment with ${residentName(booking)}?`,
    cancelLabel: 'Keep Appointment', confirmLabel: 'Yes, Cancel Appointment', tone: 'warning',
    successMessage: 'Appointment cancelled. The resident has been notified.',
    onConfirm: confirmed(`/bookings/${booking.booking_id}/psychologist-cancel`, {}, 'cancelling'),
  });

  const markCompleted = () => setConfirmDialog({
    title: 'Mark Session as Completed',
    message: 'Completed sessions move to Completed Sessions and can no longer be rescheduled or cancelled.',
    details: details(),
    question: `Are you sure your session with ${residentName(booking)} took place and should be marked as completed?`,
    cancelLabel: 'Go Back', confirmLabel: 'Yes, Mark as Completed', tone: 'important',
    successMessage: 'Session marked as completed.',
    onConfirm: confirmed(`/bookings/${booking.booking_id}/complete`, {}, 'completing'),
  });

  const resendReminder = async () => {
    if (await run(`/bookings/${booking.booking_id}/resend-payment-notification`, {}, 'sending')) setNotice('Payment reminder sent.');
  };

  const btn = 'interactive inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2.5 rounded-full disabled:opacity-60';

  return (
    <>
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-3 sm:p-6" onClick={onClose}>
      <div className="bg-white rounded-3xl shadow-xl w-full max-w-lg max-h-[92vh] flex flex-col overflow-hidden" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="shrink-0 px-6 pt-5 pb-4 border-b border-brand-ink/10">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs text-brand-ink/50">Appointment #{booking.booking_id}</p>
              <p className="font-display text-xl font-semibold">{residentName(booking)}</p>
            </div>
            <button onClick={onClose} aria-label="Close" className="text-brand-ink/40 hover:text-brand-ink/70 p-1"><IconX size={20} /></button>
          </div>
          <span className={`inline-block text-xs font-semibold px-2.5 py-1 rounded-full border mt-2 ${meta.card}`}>{meta.label}</span>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4">
          {error && <p className="text-sm text-red-600 bg-red-50 rounded-xl px-3 py-2 mb-3">{error}</p>}
          {notice && <p className="text-sm text-emerald-700 bg-emerald-50 rounded-xl px-3 py-2 mb-3">{notice}</p>}

          <p className="text-xs font-semibold text-brand-ink/40 uppercase tracking-wide">Resident information</p>
          <div className="divide-y divide-brand-ink/5">
            <Row icon={IconUser} label="Full name">{residentName(booking)}</Row>
            <Row icon={IconMail} label="Email address">{booking.User?.email || '—'}</Row>
            <Row icon={IconMapPin} label="Barangay">{booking.User?.Barangay?.name || '—'}</Row>
          </div>

          <p className="text-xs font-semibold text-brand-ink/40 uppercase tracking-wide mt-4">Appointment information</p>
          <div className="divide-y divide-brand-ink/5">
            <Row icon={IconCalendarEvent} label={status === 'reschedule_proposed' ? 'Current requested date' : 'Date'}>{dateLong(booking.schedule)}</Row>
            <Row icon={IconClock} label="Time">{formatTimeRange(booking.schedule)}</Row>
            {status === 'reschedule_proposed' && booking.proposed_schedule && (
              <Row icon={IconCalendarRepeat} label="You proposed (waiting for the resident)">
                {dateLong(booking.proposed_schedule)}, {formatTimeRange(booking.proposed_schedule)}
                {booking.proposed_note && <p className="text-xs font-normal text-brand-ink/60 mt-1">“{booking.proposed_note}”</p>}
              </Row>
            )}
            <Row icon={booking.consultation_mode === 'face_to_face' ? IconBuildingHospital : IconVideo} label="Consultation type">
              {CONSULTATION_MODE_LABEL[booking.consultation_mode] || 'Online'}
            </Row>
            <Row icon={IconCash} label="Consultation fee">
              {fee != null ? `₱${Number(fee).toLocaleString()}` : '—'}
              {paid && <span className="text-xs font-normal text-emerald-700"> · Paid{paid.payment_method === 'care_credit' ? ' with Care Credit' : ''}</span>}
            </Row>
            <Row icon={IconNotes} label="Reason for consultation">
              {booking.reason ? <span className="font-normal">{booking.reason}</span> : <span className="text-brand-ink/40 font-normal">Not provided</span>}
            </Row>
            <Row icon={IconClock} label="Request submitted">{formatWhen(booking.created_at)}</Row>
            {booking.payment_due_at && ['awaiting_payment', 'reschedule_accepted'].includes(status) && (
              <Row icon={IconClock} label="Payment deadline">{formatWhen(booking.payment_due_at)}</Row>
            )}
            {paid?.receipt_no && <Row icon={IconReceipt} label="Payment reference">{paid.receipt_no}</Row>}
            {booking.decline_reason && <Row icon={IconBan} label="Decline reason"><span className="font-normal">{booking.decline_reason}</span></Row>}
            {booking.completed_at && <Row icon={IconCheck} label="Completed on">{formatWhen(booking.completed_at)}</Row>}
          </div>

          {mode === 'decline' && (
            <div className="mt-4 rounded-2xl border border-red-200 bg-red-50/50 p-4">
              <label className="text-sm font-semibold text-brand-ink">Reason for declining <span className="text-red-500">*</span></label>
              <textarea
                rows={3} value={declineReason} onChange={(e) => setDeclineReason(e.target.value)} maxLength={500}
                placeholder="e.g. I'm fully booked that day. Please choose another schedule."
                className="mt-2 w-full border border-brand-ink/15 rounded-xl px-3 py-2 text-sm bg-white resize-none"
              />
              <p className="text-xs text-brand-ink/50 mt-1">The resident will see this reason.</p>
            </div>
          )}

          {mode === 'reschedule' && (
            <div className="mt-4 rounded-2xl border border-violet-200 bg-violet-50/40 p-4">
              <p className="text-sm font-semibold text-brand-ink mb-2">Propose a new date and time</p>
              <BookingCalendar psychologistId={booking.psychologist_id} onSelect={setNewSchedule} />
              <label className="block text-sm font-semibold text-brand-ink mt-3">Explanation for the resident <span className="text-red-500">*</span></label>
              <textarea
                rows={2} value={rescheduleNote} onChange={(e) => setRescheduleNote(e.target.value)} maxLength={500}
                placeholder="e.g. I have a training that morning. Would this time work for you?"
                className="mt-2 w-full border border-brand-ink/15 rounded-xl px-3 py-2 text-sm bg-white resize-none"
              />
            </div>
          )}
        </div>

        {/* Actions */}
        {status !== 'completed' && (
          <div className="shrink-0 px-6 py-4 border-t border-brand-ink/10 flex flex-wrap gap-2 justify-end">
            {mode ? (
              <>
                <button onClick={() => { setMode(null); setError(''); }} className={`${btn} border border-brand-ink/20`}>Back</button>
                {mode === 'decline' ? (
                  <button onClick={() => { playClick(); submitDecline(); }} disabled={Boolean(busy)} className={`${btn} bg-red-600 text-white`}>
                    <IconBan size={16} /> {busy === 'declining' ? 'Declining…' : 'Decline request'}
                  </button>
                ) : (
                  <button onClick={() => { playClick(); submitReschedule(); }} disabled={Boolean(busy)} className={`${btn} bg-brand-primary text-white`}>
                    <IconCalendarRepeat size={16} /> {busy === 'proposing' ? 'Sending…' : 'Send proposal'}
                  </button>
                )}
              </>
            ) : (
              <>
                {status === 'pending' && (
                  <>
                    <button onClick={() => { playClick(); setMode('decline'); setError(''); }} onMouseEnter={playHover} className={`${btn} border border-red-300 text-red-600`}>
                      <IconBan size={16} /> Decline
                    </button>
                    <button onClick={() => { playClick(); setMode('reschedule'); setError(''); }} onMouseEnter={playHover} className={`${btn} border border-brand-ink/20`}>
                      <IconCalendarRepeat size={16} /> Reschedule
                    </button>
                    <button onClick={() => { playClick(); accept(); }} onMouseEnter={playHover} disabled={Boolean(busy)} className={`${btn} bg-brand-primary text-white`}>
                      <IconCheck size={16} /> {busy === 'accepting' ? 'Accepting…' : 'Accept'}
                    </button>
                  </>
                )}
                {['awaiting_payment', 'reschedule_accepted'].includes(status) && (
                  <button onClick={() => { playClick(); resendReminder(); }} disabled={Boolean(busy)} className={`${btn} bg-brand-primary text-white`}>
                    {busy === 'sending' ? 'Sending…' : 'Send payment reminder'}
                  </button>
                )}
                {canComplete && (
                  <button onClick={() => { playClick(); markCompleted(); }} disabled={Boolean(busy)} className={`${btn} bg-brand-primary text-white`}>
                    <IconCheck size={16} /> {busy === 'completing' ? 'Saving…' : 'Mark as completed'}
                  </button>
                )}
                {status !== 'pending' && canPropose && (
                  <button onClick={() => { playClick(); setMode('reschedule'); setError(''); }} className={`${btn} border border-brand-ink/20`}>
                    <IconCalendarRepeat size={16} /> Reschedule
                  </button>
                )}
                {canCancel && (
                  <button onClick={() => { playClick(); cancel(); }} disabled={Boolean(busy)} className={`${btn} border border-red-300 text-red-600`}>
                    Cancel appointment
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>

    </div>
    <ConfirmDialog dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />
    </>
  );
}

export default AppointmentDetailModal;
