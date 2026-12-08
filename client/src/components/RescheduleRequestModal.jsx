import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconX, IconCalendarRepeat, IconArrowRight, IconLoader2, IconInfoCircle, IconArrowLeft } from '@tabler/icons-react';
import BookingCalendar from './BookingCalendar';
import { API_URL, authHeader } from '../config';
import { formatWhen } from '../utils/appointmentStatus';

// Resident: ask to move an accepted appointment. Three short steps:
//   1. New date and time (only the psychologist's free slots)
//   2. Reason for Rescheduling (required) + Additional Details (optional)
//   3. Review and submit
// The current appointment, its payment and its status stay the same until the
// psychologist approves.
const FALLBACK_REASONS = [
  ['personal', 'Personal matters'], ['work_school', 'Work or school commitments'], ['health', 'Health or medical reasons'],
  ['family', 'Family responsibilities'], ['transportation', 'Transportation or travel difficulties'],
  ['emergency', 'Emergency or unexpected circumstances'], ['conflict', 'Conflict with another scheduled activity'], ['other', 'Other reason'],
].map(([code, label]) => ({ code, label }));

function RescheduleRequestModal({ booking, paid, onClose, onSubmitted }) {
  const notAccepted = booking.status === 'pending';
  const [step, setStep] = useState(1);
  const [schedule, setSchedule] = useState(null);
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [policy, setPolicy] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const psychName = booking.Psychologist?.User?.name || 'your psychologist';

  useEffect(() => {
    fetch(`${API_URL}/reschedule/policy`, { headers: authHeader() }).then((r) => (r.ok ? r.json() : null)).then((p) => p && setPolicy(p)).catch(() => {});
  }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const reasons = policy?.reasons || FALLBACK_REASONS;
  const reasonLabel = reasons.find((r) => r.code === reason)?.label;
  const [openedAt] = useState(() => Date.now());
  const hoursLeft = (new Date(booking.schedule).getTime() - openedAt) / 3600000;
  const urgent = policy && hoursLeft < policy.min_hours;
  const otherNeedsText = reason === 'other' && details.trim().length < 3;

  const next = () => {
    setError('');
    if (step === 1 && !schedule) { setError('Choose a new date and time.'); return; }
    if (step === 2 && !reason) { setError('Please choose a reason for rescheduling.'); return; }
    if (step === 2 && otherNeedsText) { setError('Please briefly explain your reason when you choose "Other reason".'); return; }
    setStep((s) => s + 1);
  };

  const submit = async () => {
    setBusy(true); setError('');
    try {
      const res = await fetch(`${API_URL}/bookings/${booking.booking_id}/reschedule-requests`, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ schedule, reason_code: reason, reason_details: details.trim() || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || 'Could not send your request.'); setBusy(false); return; }
      onSubmitted(data);
    } catch {
      setError('Could not reach the server.');
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="resched-title" className="w-full sm:max-w-lg max-h-[94dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-brand-surface shadow-2xl">
        <div className="sticky top-0 z-10 bg-brand-surface flex items-start justify-between gap-3 px-5 pt-5 pb-3 border-b border-brand-ink/10">
          <div>
            <h2 id="resched-title" className="font-display text-xl font-semibold flex items-center gap-2"><IconCalendarRepeat size={20} className="text-brand-primary" /> Reschedule Appointment</h2>
            <p className="text-xs text-brand-ink/55 mt-0.5">Step {step} of 3 · {step === 1 ? 'New date and time' : step === 2 ? 'Reason for Rescheduling' : 'Review'}</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="rounded-full p-1.5 hover:bg-brand-ink/5"><IconX size={18} /></button>
        </div>

        <div className="px-5 py-4 space-y-4">
          <div className="rounded-2xl bg-brand-bg/70 px-4 py-3 text-sm">
            <p className="text-xs text-brand-ink/50">Current appointment with {psychName}</p>
            <p className="font-medium">{formatWhen(booking.schedule)}</p>
            <p className="text-xs text-brand-ink/55 mt-0.5">{notAccepted ? 'Not accepted yet — your request moves to the new time, and the psychologist reviews it there.' : paid ? 'Paid — your payment stays valid if the new time is approved. No new payment is needed.' : 'Not paid yet — the payment deadline follows the new time if it is approved.'}</p>
          </div>

          {step === 1 && (
            <>
              <p className="text-sm text-brand-ink/70">Choose one of {psychName}&apos;s open times.</p>
              <BookingCalendar psychologistId={booking.psychologist_id} onSelect={setSchedule} />
              {schedule && <p className="text-sm font-medium text-brand-primary">Selected: {formatWhen(schedule)}</p>}
            </>
          )}

          {step === 2 && (
            <>
              <fieldset>
                <legend className="text-sm font-semibold mb-2">Reason for Rescheduling <span className="text-red-600">*</span></legend>
                <div className="grid gap-2">
                  {reasons.map((r) => (
                    <label key={r.code} className={`flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-sm cursor-pointer ${reason === r.code ? 'border-brand-primary bg-brand-primary/5' : 'border-brand-ink/12'}`}>
                      <input type="radio" name="resched-reason" value={r.code} checked={reason === r.code} onChange={() => setReason(r.code)} className="accent-[#2F5D50]" />
                      {r.label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="block text-sm font-semibold">
                Additional Details {reason === 'other' ? <span className="text-red-600">*</span> : <span className="font-normal text-brand-ink/50">(Optional)</span>}
                <textarea rows={3} maxLength={500} value={details} onChange={(e) => setDetails(e.target.value)}
                  placeholder={reason === 'other' ? 'Please briefly explain your reason.' : 'You can add a short note for your psychologist.'}
                  className="mt-1.5 w-full rounded-xl border border-brand-ink/15 bg-brand-surface px-3 py-2 text-sm font-normal resize-none" />
                <span className="block text-[11px] font-normal text-brand-ink/50 mt-1">You don&apos;t need to share private or medical details. Only your psychologist sees this.</span>
              </label>
            </>
          )}

          {step === 3 && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm">
                <span className="rounded-xl bg-brand-bg px-3 py-2 flex-1"><span className="block text-[11px] text-brand-ink/50">From</span>{formatWhen(booking.schedule)}</span>
                <IconArrowRight size={18} className="text-brand-primary shrink-0" />
                <span className="rounded-xl bg-brand-primary/10 px-3 py-2 flex-1"><span className="block text-[11px] text-brand-primary/80">To</span><b>{formatWhen(schedule)}</b></span>
              </div>
              <dl className="rounded-xl border border-brand-ink/10 px-4 py-3 text-sm space-y-1.5">
                <div className="flex justify-between gap-3"><dt className="text-brand-ink/55">Reason</dt><dd className="font-medium text-right">{reasonLabel}</dd></div>
                {details.trim() && <div className="flex justify-between gap-3"><dt className="text-brand-ink/55 shrink-0">Details</dt><dd className="text-right break-words">{details.trim()}</dd></div>}
                <div className="flex justify-between gap-3"><dt className="text-brand-ink/55">Payment</dt><dd className="text-right">{paid ? 'Stays paid' : notAccepted ? 'Pay after the psychologist accepts' : 'Pay after approval'}</dd></div>
              </dl>
              {urgent && !notAccepted && <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">This is less than {policy.min_hours} hours before your appointment, so it will be sent as an <b>urgent</b> request.</p>}
              <p className="flex gap-2 text-xs text-brand-ink/60"><IconInfoCircle size={14} className="shrink-0 mt-px" /> {notAccepted ? `Your request with ${psychName} moves to the new time right away. ${psychName} then accepts or declines it as usual.` : `Your current appointment stays booked until ${psychName} approves. If the request is declined, nothing changes.`}</p>
            </div>
          )}

          {policy && step !== 3 && (
            <p className="text-[11px] text-brand-ink/45">Up to {policy.max_requests} rescheduling request{policy.max_requests === 1 ? '' : 's'} per appointment{policy.require_approval ? ', approved by your psychologist' : ''}. Requests less than {policy.min_hours} hours before the appointment are {policy.allow_urgent ? 'marked urgent' : 'not allowed'}.</p>
          )}
          {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        </div>

        <div className="sticky bottom-0 bg-brand-surface flex gap-2 px-5 py-4 border-t border-brand-ink/10">
          {step > 1 ? (
            <button type="button" onClick={() => { setError(''); setStep((s) => s - 1); }} disabled={busy} className="inline-flex items-center gap-1 rounded-full border border-brand-ink/15 px-4 py-2.5 text-sm font-medium"><IconArrowLeft size={15} /> Back</button>
          ) : (
            <button type="button" onClick={onClose} className="rounded-full border border-brand-ink/15 px-4 py-2.5 text-sm font-medium">Cancel</button>
          )}
          {step < 3 ? (
            <button type="button" onClick={next} className="ml-auto rounded-full bg-brand-primary px-6 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary-dark">Continue</button>
          ) : (
            <button type="button" onClick={submit} disabled={busy} className="ml-auto inline-flex items-center gap-1.5 rounded-full bg-brand-primary px-6 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary-dark disabled:opacity-60">
              {busy && <IconLoader2 size={15} className="animate-spin" />} Submit request
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default RescheduleRequestModal;
