import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { IconCalendarRepeat, IconArrowRight, IconLoader2, IconX, IconAlertTriangle } from '@tabler/icons-react';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';
import { showToast } from '../utils/toast';
import { formatWhen } from '../utils/appointmentStatus';

// Psychologist: residents' rescheduling requests. Approving moves the
// appointment (payment and status stay as they are); declining keeps the
// original time. The resident's reason is shown only here, to this psychologist.
const STATUS = {
  pending: ['Pending', 'bg-amber-50 text-amber-800'], approved: ['Approved', 'bg-emerald-50 text-emerald-800'],
  declined: ['Declined', 'bg-red-50 text-red-700'], withdrawn: ['Withdrawn', 'bg-brand-ink/5 text-brand-ink/60'], expired: ['Expired', 'bg-brand-ink/5 text-brand-ink/60'],
};
const submittedAt = (iso) => new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' });

async function post(path, body) {
  const res = await fetch(`${API_URL}${path}`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function DeclineDialog({ request, onClose, onDone }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true); setError('');
    try { await post(`/reschedule-requests/${request.request_id}/decline`, { note: note.trim() }); onDone(); } catch (e) { setError(e.message); setBusy(false); }
  };
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Decline rescheduling" className="w-full max-w-md rounded-2xl bg-brand-surface p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <h2 className="font-display text-lg font-semibold">Decline Rescheduling</h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="rounded-full p-1.5 hover:bg-brand-ink/5"><IconX size={18} /></button>
        </div>
        <p className="text-sm text-brand-ink/65 mt-1">The appointment stays on {formatWhen(request.original_schedule)}. {request.resident_name} will be notified.</p>
        <label className="block text-sm font-medium mt-4">Explanation for the resident <span className="font-normal text-brand-ink/50">(optional)</span>
          <textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. I'm not available at that time. Please choose another open slot."
            className="mt-1.5 w-full rounded-xl border border-brand-ink/15 bg-brand-surface px-3 py-2 text-sm font-normal resize-none" />
        </label>
        {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-full border border-brand-ink/15 px-4 py-2 text-sm">Go Back</button>
          <button type="button" onClick={go} disabled={busy} className="inline-flex items-center gap-1.5 rounded-full bg-red-600 px-5 py-2 text-sm font-semibold text-white disabled:opacity-60">{busy && <IconLoader2 size={14} className="animate-spin" />} Decline Rescheduling</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function RescheduleRequestsPanel() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('pending');
  const [declining, setDeclining] = useState(null);

  const load = useCallback(() => {
    fetch(`${API_URL}/psychologists/me/reschedule-requests`, { headers: authHeader() })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => (ok ? setData(d) : setError(d.error || 'Could not load rescheduling requests.')))
      .catch(() => setError('Could not reach the server.'));
  }, []);
  useEffect(() => { load(); }, [load]);

  const approve = (r) => confirmAction({
    title: 'Approve Rescheduling',
    message: `The appointment moves to the new time. ${r.was_paid ? 'The resident’s payment stays valid; no new payment is created.' : 'The resident pays before the new deadline.'} The time is checked again before it is saved.`,
    details: [
      { label: 'Resident', value: r.resident_name },
      { label: 'From', value: formatWhen(r.original_schedule) },
      { label: 'To', value: formatWhen(r.requested_schedule) },
      { label: 'Reason', value: r.reason_label },
    ],
    question: 'Approve this rescheduling request?',
    cancelLabel: 'Go Back', confirmLabel: 'Yes, Approve', tone: 'important',
    onConfirm: async () => {
      try { await post(`/reschedule-requests/${r.request_id}/approve`); showToast('Rescheduling approved. The resident was notified.'); load(); return undefined; } catch (e) { showToast(e.message, 'error'); load(); return { error: e.message }; }
    },
  });

  if (error) return <p className="text-sm text-red-600 mt-6">{error}</p>;
  if (!data || data.available === false) return null;
  const pending = data.requests.filter((r) => r.status === 'pending');
  const shown = tab === 'pending' ? pending : data.requests;

  return (
    <section className="mt-6" aria-labelledby="resched-title" id="reschedule">
      <div className="flex flex-wrap items-center gap-3 mb-3">
        <h2 id="resched-title" className="font-display text-lg font-semibold flex items-center gap-2"><IconCalendarRepeat size={19} className="text-brand-primary" /> Rescheduling Requests</h2>
        {pending.length > 0 && <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">{pending.length} pending</span>}
        <div role="tablist" className="ml-auto flex rounded-full bg-brand-ink/5 p-1">
          {[['pending', 'Pending'], ['all', 'All requests']].map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`text-xs font-medium px-3 py-1.5 rounded-full ${tab === k ? 'bg-brand-surface shadow-sm' : 'text-brand-ink/60'}`}>{l}</button>
          ))}
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="text-sm text-brand-ink/50">{tab === 'pending' ? 'No rescheduling requests waiting.' : 'No rescheduling requests yet.'}</p>
      ) : (
        <div className="space-y-2.5">
          {shown.map((r) => (
            <article key={r.request_id} className="rounded-2xl bg-brand-surface shadow-sm p-4 sm:p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{r.resident_name}</p>
                  <p className="text-xs text-brand-ink/50">Submitted {submittedAt(r.created_at)} · {r.payment_status}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  {r.urgent && r.status === 'pending' && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-red-50 text-red-700 inline-flex items-center gap-1"><IconAlertTriangle size={12} /> Urgent</span>}
                  <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${(STATUS[r.status] || STATUS.expired)[1]}`}>{(STATUS[r.status] || STATUS.expired)[0]}</span>
                </div>
              </div>
              <div className="mt-3 grid sm:grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm">
                <span className="rounded-xl bg-brand-bg px-3 py-2"><span className="block text-[11px] text-brand-ink/50">Original</span>{formatWhen(r.original_schedule)}</span>
                <IconArrowRight size={18} className="text-brand-primary mx-auto rotate-90 sm:rotate-0" />
                <span className="rounded-xl bg-brand-primary/10 px-3 py-2"><span className="block text-[11px] text-brand-primary/80">Requested</span><b>{formatWhen(r.requested_schedule)}</b></span>
              </div>
              <p className="text-sm mt-3"><span className="text-brand-ink/55">Reason:</span> {r.reason_label}</p>
              {r.reason_details && <p className="text-sm text-brand-ink/75 mt-0.5">“{r.reason_details}”</p>}
              {r.decision_note && <p className="text-xs text-brand-ink/55 mt-1">Your note: {r.decision_note}</p>}
              <div className="flex flex-wrap gap-2 mt-4">
                {r.status === 'pending' && (
                  <>
                    <button type="button" onClick={() => approve(r)} className="text-sm font-semibold px-4 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">Approve Rescheduling</button>
                    <button type="button" onClick={() => setDeclining(r)} className="text-sm font-medium px-4 py-2 rounded-full border border-red-300 text-red-600 hover:bg-red-50">Decline Rescheduling</button>
                  </>
                )}
                <Link to={`/psychologist/schedule?booking=${r.booking_id}`} className="text-sm font-medium px-4 py-2 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5">View Appointment Details</Link>
              </div>
            </article>
          ))}
        </div>
      )}
      {declining && <DeclineDialog request={declining} onClose={() => setDeclining(null)} onDone={() => { setDeclining(null); showToast('Rescheduling declined. The resident was notified.'); load(); }} />}
    </section>
  );
}

export default RescheduleRequestsPanel;
