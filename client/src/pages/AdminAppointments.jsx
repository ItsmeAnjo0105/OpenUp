import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  IconCalendarEvent, IconSearch, IconStethoscope, IconX, IconEye, IconArrowsExchange, IconBan,
  IconChevronLeft, IconChevronRight, IconAlertTriangle, IconLoader2, IconRefresh, IconCheck,
  IconCalendarStats, IconCircleCheck, IconClockHour4, IconCircleX, IconListDetails, IconFlag,
} from '@tabler/icons-react';
import AdminLayout from '../components/AdminLayout';
import AdminTopBar from '../components/AdminTopBar';
import ExportReportButton from '../components/ExportReportButton';
import { API_URL, authHeader } from '../config';
import { phToday, computeRange, formatRangeLabel } from '../utils/reportRange';
import { showToast } from '../utils/toast';
import { playHover, playClick } from '../utils/sound';

// ---------------------------------------------------------------------------
// Display helpers
// ---------------------------------------------------------------------------
const STATES = {
  pending: { label: 'Pending', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  awaiting_payment: { label: 'Awaiting Payment', cls: 'bg-orange-50 text-orange-800 ring-orange-200' },
  confirmed: { label: 'Confirmed', cls: 'bg-emerald-50 text-emerald-800 ring-emerald-200' },
  rescheduled: { label: 'Rescheduled', cls: 'bg-sky-50 text-sky-800 ring-sky-200' },
  completed: { label: 'Completed', cls: 'bg-brand-primary/10 text-brand-primary ring-brand-primary/25' },
  cancelled: { label: 'Cancelled', cls: 'bg-red-50 text-red-700 ring-red-200' },
  declined: { label: 'Declined', cls: 'bg-rose-50 text-rose-700 ring-rose-200' },
  past: { label: 'Past – not completed', cls: 'bg-stone-100 text-stone-600 ring-stone-200' },
};
const PAYMENTS = {
  paid: { label: 'Paid', cls: 'text-emerald-700', dot: 'bg-emerald-500' },
  pending: { label: 'Unpaid', cls: 'text-amber-700', dot: 'bg-amber-500' },
  refunded: { label: 'Refund due', cls: 'text-sky-700', dot: 'bg-sky-500' },
  cancelled: { label: 'Cancelled', cls: 'text-brand-ink/50', dot: 'bg-stone-300' },
  care_credit: { label: 'Care Credit', cls: 'text-violet-700', dot: 'bg-violet-500' },
  none: { label: 'Not yet billed', cls: 'text-brand-ink/50', dot: 'bg-stone-300' },
};
const STATUS_OPTIONS = [
  ['active', 'Active (upcoming)'], ['all', 'All statuses'], ['pending', 'Pending'], ['awaiting_payment', 'Awaiting Payment'],
  ['confirmed', 'Confirmed'], ['rescheduled', 'Rescheduled'], ['completed', 'Completed'], ['cancelled', 'Cancelled'],
  ['declined', 'Declined'], ['past', 'Past – not completed'],
];
const QUICK = [['all', 'All dates'], ['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['custom', 'Custom']];
const SORTS = [['date_asc', 'Appointment date (soonest)'], ['date_desc', 'Appointment date (latest)'], ['newest', 'Newest booked'], ['oldest', 'Oldest booked']];
const TERMINAL = ['completed', 'cancelled', 'declined'];

const TZ = 'Asia/Manila';
const fDate = (iso) => new Date(iso).toLocaleDateString('en-PH', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric' });
const fTime = (iso) => new Date(iso).toLocaleTimeString('en-PH', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
const fWhen = (iso) => `${fDate(iso)}, ${fTime(iso)}`;
const fRange = (iso) => `${fTime(iso)} – ${fTime(new Date(new Date(iso).getTime() + 3600000).toISOString())}`;
const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;
const modeLabel = (m) => (m === 'face_to_face' ? 'Face-to-face' : 'Online');

const btn = 'interactive inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium px-2.5 py-1.5 transition-colors disabled:opacity-40 disabled:cursor-not-allowed';

async function api(path, opts = {}) {
  const res = await fetch(`${API_URL}${path}`, { ...opts, headers: { ...authHeader(), ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

// ---------------------------------------------------------------------------
// Small pieces
// ---------------------------------------------------------------------------
function StateBadge({ state }) {
  const s = STATES[state] || STATES.pending;
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${s.cls}`}>{s.label}</span>;
}

function PayBadge({ status }) {
  const p = PAYMENTS[status] || PAYMENTS.none;
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium ${p.cls}`}><span className={`h-1.5 w-1.5 rounded-full ${p.dot}`} />{p.label}</span>;
}

function StatCard({ icon: Icon, label, value, tint, active, onClick }) {
  return (
    <button
      type="button" onClick={onClick} onMouseEnter={playHover}
      className={`interactive text-left rounded-xl bg-brand-surface px-4 py-3 shadow-sm ring-1 transition ${active ? 'ring-brand-primary' : 'ring-brand-ink/5 hover:ring-brand-ink/15'}`}
    >
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-brand-ink/60">{label}</span>
        <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${tint}`}><Icon size={15} /></span>
      </div>
      <p className="mt-1 font-display text-2xl font-semibold tabular-nums">{value ?? '–'}</p>
    </button>
  );
}

function Overlay({ children, onClose, side }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className={`fixed inset-0 z-50 flex bg-black/30 ${side ? 'justify-end' : 'items-center justify-center p-4'}`} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      {children}
    </div>,
    document.body,
  );
}

function Field({ label, children }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 text-sm">
      <span className="text-brand-ink/55">{label}</span>
      <span className="text-right font-medium">{children}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Details side panel
// ---------------------------------------------------------------------------
function DetailsPanel({ id, onClose, onReassign, onCancel }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    api(`/admin/appointments/${id}`).then((d) => alive && setData(d)).catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [id]);

  const canChange = data && !TERMINAL.includes(data.state) && data.state !== 'past';
  return (
    <Overlay onClose={onClose} side>
      <aside role="dialog" aria-modal="true" aria-label="Appointment details" className="h-full w-full max-w-md overflow-y-auto bg-brand-surface shadow-xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-brand-ink/10 bg-brand-surface px-5 py-4">
          <div>
            <p className="text-xs text-brand-ink/50">Appointment #{id}</p>
            <h2 className="font-display text-lg font-semibold">Appointment details</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="interactive rounded-lg p-1.5 hover:bg-brand-bg"><IconX size={18} /></button>
        </div>

        {error && <p className="m-5 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {!data && !error && <p className="flex items-center gap-2 p-5 text-sm text-brand-ink/55"><IconLoader2 size={16} className="animate-spin" /> Loading…</p>}

        {data && (
          <div className="space-y-5 p-5">
            <div className="flex flex-wrap items-center gap-2">
              <StateBadge state={data.state} />
              <PayBadge status={data.payment.status} />
              {data.session_type === 'crisis' && <span className="rounded-full bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white">Crisis referral</span>}
            </div>

            <section>
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-brand-ink/45">Schedule</h3>
              <Field label="Date">{fDate(data.schedule)}</Field>
              <Field label="Time">{fRange(data.schedule)}</Field>
              <Field label="Consultation">{modeLabel(data.consultation_mode)}</Field>
              <Field label="Booked on">{fWhen(data.created_at)}</Field>
              {data.payment_due_at && <Field label="Payment due">{fWhen(data.payment_due_at)}</Field>}
            </section>

            <section>
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-brand-ink/45">Resident</h3>
              <Field label="Name">
                {data.resident.name}
                {data.resident.needs_review && <span className="ml-1.5 inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800"><IconFlag size={11} /> Review name</span>}
              </Field>
              <Field label="Resident ID">#{data.resident.id}</Field>
              <Field label="Barangay">{data.resident.barangay || '—'}</Field>
              <Field label="Account">{data.resident.account_status || '—'}</Field>
            </section>

            <section>
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-brand-ink/45">Assigned psychologist</h3>
              <Field label="Name">{data.psychologist.name}</Field>
              {data.psychologist.license_no && <Field label="License no.">{data.psychologist.license_no}</Field>}
            </section>

            <section>
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-brand-ink/45">Payment</h3>
              <Field label="Status"><PayBadge status={data.payment.status} /></Field>
              {data.payment.amount != null && <Field label="Amount">{peso(data.payment.amount)}</Field>}
              {data.payment.method && <Field label="Method">{data.payment.method}</Field>}
              {data.payment.receipt_no && <Field label="Receipt">{data.payment.receipt_no}</Field>}
              {data.payment.paid_at && <Field label="Paid on">{fWhen(data.payment.paid_at)}</Field>}
              <p className="mt-1 text-[11px] text-brand-ink/45">Payment records are read-only here. Cancelling a paid session marks it for refund.</p>
            </section>

            <section>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-brand-ink/45">History</h3>
              <ol className="relative space-y-3 border-l border-brand-ink/10 pl-4">
                {data.history.map((h, i) => (
                  <li key={i} className="relative">
                    <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-brand-primary/60 ring-2 ring-brand-surface" />
                    <p className="text-sm font-medium">{h.label}</p>
                    <p className="text-xs text-brand-ink/50">{fWhen(h.at)}{h.detail ? ` · ${h.detail}` : ''}</p>
                  </li>
                ))}
              </ol>
            </section>

            <p className="rounded-lg bg-brand-bg px-3 py-2 text-[11px] text-brand-ink/55">
              Session notes, journals, assessment answers, AI conversations and the resident’s reason for booking are private and not shown to admins.
            </p>

            {canChange && (
              <div className="flex gap-2 border-t border-brand-ink/10 pt-4">
                <button type="button" disabled={data.state === 'rescheduled'} title={data.state === 'rescheduled' ? 'Waiting for the resident to answer a reschedule' : undefined} onClick={() => { playClick(); onReassign(); }} className={`${btn} flex-1 border border-brand-ink/15 py-2 hover:bg-brand-bg`}><IconArrowsExchange size={15} /> Reassign psychologist</button>
                <button type="button" onClick={() => { playClick(); onCancel(); }} className={`${btn} flex-1 border border-red-200 py-2 text-red-600 hover:bg-red-50`}><IconBan size={15} /> Cancel appointment</button>
              </div>
            )}
          </div>
        )}
      </aside>
    </Overlay>
  );
}

// ---------------------------------------------------------------------------
// Reassign modal: pick -> confirm -> save
// ---------------------------------------------------------------------------
const AVAIL = {
  available: { label: 'Available', cls: 'text-emerald-700 bg-emerald-50' },
  outside_hours: { label: 'Free · outside usual hours', cls: 'text-amber-800 bg-amber-50' },
  busy: { label: 'Busy at this time', cls: 'text-red-700 bg-red-50' },
};

function ReassignModal({ appt, onClose, onDone }) {
  const [opts, setOpts] = useState(null);
  const [error, setError] = useState('');
  const [pick, setPick] = useState(null);
  const [step, setStep] = useState('pick');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let alive = true;
    api(`/admin/appointments/${appt.booking_id}/reassign-options`).then((d) => alive && setOpts(d.options)).catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [appt.booking_id]);

  const save = async () => {
    setSaving(true); setError('');
    try {
      await api(`/admin/bookings/${appt.booking_id}/reassign`, { method: 'POST', body: JSON.stringify({ psychologist_id: pick.psychologist_id, confirm: true }) });
      showToast(`Reassigned to ${pick.name}. Everyone involved was notified.`);
      onDone();
    } catch (e) { setError(e.message); setStep('pick'); } finally { setSaving(false); }
  };

  const paid = appt.payment_status === 'paid';
  return (
    <Overlay onClose={() => !saving && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Reassign psychologist" className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-2xl bg-brand-surface shadow-xl">
        <div className="border-b border-brand-ink/10 px-5 py-4">
          <h2 className="font-display text-lg font-semibold">Reassign psychologist</h2>
          <p className="text-xs text-brand-ink/55">{appt.resident_name} · {fDate(appt.schedule)}, {fRange(appt.schedule)} · {modeLabel(appt.consultation_mode)}</p>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          {step === 'pick' && (
            <>
              <p className="mb-2 text-xs text-brand-ink/55">Currently with <span className="font-medium text-brand-ink">{appt.psychologist_name}</span>. Verified psychologists, checked against this exact time:</p>
              {!opts && !error && <p className="flex items-center gap-2 py-6 text-sm text-brand-ink/55"><IconLoader2 size={16} className="animate-spin" /> Checking availability…</p>}
              {opts && opts.length === 0 && <p className="py-6 text-center text-sm text-brand-ink/55">No other verified psychologists.</p>}
              <ul className="space-y-1.5">
                {(opts || []).map((o) => {
                  const a = AVAIL[o.availability];
                  const selected = pick?.psychologist_id === o.psychologist_id;
                  return (
                    <li key={o.psychologist_id}>
                      <button
                        type="button" disabled={!o.can_assign} onClick={() => setPick(o)}
                        className={`interactive w-full rounded-xl border px-3 py-2.5 text-left transition disabled:cursor-not-allowed disabled:opacity-55 ${selected ? 'border-brand-primary bg-brand-primary/5 ring-1 ring-brand-primary' : 'border-brand-ink/10 hover:border-brand-ink/25'}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2 text-sm font-medium">{selected && <IconCheck size={15} className="text-brand-primary" />}{o.name}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${a.cls}`}>{a.label}</span>
                        </div>
                        <p className="mt-0.5 text-xs text-brand-ink/50">
                          {o.session_price != null ? `${peso(o.session_price)} / session` : 'No rate set'}
                          {o.specialties.length ? ` · ${o.specialties.join(', ')}` : ''}
                          {!o.offers_mode && ` · doesn’t offer ${modeLabel(appt.consultation_mode).toLowerCase()}`}
                        </p>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {step === 'confirm' && pick && (
            <div className="space-y-3 text-sm">
              <p>Move this appointment from <b>{appt.psychologist_name}</b> to <b>{pick.name}</b>?</p>
              <ul className="list-disc space-y-1 pl-5 text-brand-ink/70">
                <li>The date and time stay the same ({fDate(appt.schedule)}, {fRange(appt.schedule)}).</li>
                <li>{paid ? 'The resident already paid — that payment record is not changed.' : appt.payment_status === 'pending' ? `The amount due changes to ${peso(pick.session_price)} (new psychologist’s rate).` : 'No payment record is changed.'}</li>
                {pick.availability === 'outside_hours' && <li className="text-amber-800">This time is outside {pick.name}’s usual hours.</li>}
                <li>The resident and both psychologists are notified, and the change is recorded in the audit log.</li>
              </ul>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-brand-ink/10 px-5 py-3">
          {step === 'pick' ? (
            <>
              <button type="button" onClick={onClose} className={`${btn} border border-brand-ink/15 px-4 py-2 hover:bg-brand-bg`}>Close</button>
              <button type="button" disabled={!pick} onClick={() => { playClick(); setStep('confirm'); }} className={`${btn} bg-brand-primary px-4 py-2 text-white hover:bg-brand-primary-dark`}>Continue</button>
            </>
          ) : (
            <>
              <button type="button" disabled={saving} onClick={() => setStep('pick')} className={`${btn} border border-brand-ink/15 px-4 py-2 hover:bg-brand-bg`}>Back</button>
              <button type="button" disabled={saving} onClick={save} className={`${btn} bg-brand-primary px-4 py-2 text-white hover:bg-brand-primary-dark`}>{saving && <IconLoader2 size={14} className="animate-spin" />} Confirm reassignment</button>
            </>
          )}
        </div>
      </div>
    </Overlay>
  );
}

// ---------------------------------------------------------------------------
// Cancel modal: reason required
// ---------------------------------------------------------------------------
function CancelModal({ appt, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const ok = reason.trim().length >= 5;
  const save = async () => {
    setSaving(true); setError('');
    try {
      await api(`/admin/bookings/${appt.booking_id}/cancel`, { method: 'POST', body: JSON.stringify({ reason: reason.trim(), confirm: true }) });
      showToast('Appointment cancelled. The resident and psychologist were notified.');
      onDone();
    } catch (e) { setError(e.message); } finally { setSaving(false); }
  };
  return (
    <Overlay onClose={() => !saving && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Cancel appointment" className="w-full max-w-md rounded-2xl bg-brand-surface p-5 shadow-xl">
        <div className="flex items-start gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600"><IconAlertTriangle size={18} /></span>
          <div>
            <h2 className="font-display text-lg font-semibold">Cancel this appointment?</h2>
            <p className="text-xs text-brand-ink/55">{appt.resident_name} with {appt.psychologist_name} · {fDate(appt.schedule)}, {fRange(appt.schedule)}</p>
          </div>
        </div>
        <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-brand-ink/70">
          {appt.payment_status === 'paid' && <li>The payment of {peso(appt.amount)} is marked <b>refund due</b>.</li>}
          {appt.payment_status === 'pending' && <li>The unpaid payment request is cancelled.</li>}
          {appt.payment_status === 'care_credit' && <li>The Care Credit goes back to the resident.</li>}
          <li>The resident and psychologist are notified with your reason.</li>
          <li>The record is kept and stays visible under the Cancelled filter.</li>
        </ul>
        <label className="mt-4 block text-sm font-medium" htmlFor="cancel-reason">Reason for cancelling <span className="text-red-600">*</span></label>
        <textarea
          id="cancel-reason" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Psychologist unavailable due to an emergency"
          className="mt-1 w-full rounded-lg border border-brand-ink/15 px-3 py-2 text-sm focus:border-brand-primary focus:outline-none"
        />
        <p className="text-right text-[11px] text-brand-ink/40">{reason.length}/300</p>
        {error && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" disabled={saving} onClick={onClose} className={`${btn} border border-brand-ink/15 px-4 py-2 hover:bg-brand-bg`}>Keep appointment</button>
          <button type="button" disabled={!ok || saving} onClick={save} className={`${btn} bg-red-600 px-4 py-2 text-white hover:bg-red-700`}>{saving && <IconLoader2 size={14} className="animate-spin" />} Cancel appointment</button>
        </div>
      </div>
    </Overlay>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
function AdminAppointments() {
  const [status, setStatus] = useState('active');
  const [residentInput, setResidentInput] = useState('');
  const [psychInput, setPsychInput] = useState('');
  const [resident, setResident] = useState('');
  const [psych, setPsych] = useState('');
  const [quick, setQuick] = useState('all');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [sort, setSort] = useState('date_asc');
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState(null); // { key, data } | { key, error }
  const [viewing, setViewing] = useState(null);
  const [reassigning, setReassigning] = useState(null);
  const [cancelling, setCancelling] = useState(null);

  // Typing settles for 300 ms before searching.
  useEffect(() => {
    const t = setTimeout(() => { setResident(residentInput.trim()); setPsych(psychInput.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [residentInput, psychInput]);

  const range = useMemo(() => {
    if (quick === 'all') return { from: null, to: null };
    if (quick === 'today') { const d = phToday(); return { from: d, to: d }; }
    if (quick === 'custom') {
      if (!custom.from || !custom.to) return { from: null, to: null, pending: true };
      const r = computeRange('custom', custom);
      return r.error ? { error: r.error } : r.range;
    }
    return computeRange(quick).range;
  }, [quick, custom]);

  const query = useMemo(() => {
    const p = new URLSearchParams({ status, sort, page: String(page), page_size: '10' });
    if (resident) p.set('resident', resident);
    if (psych) p.set('psychologist', psych);
    if (range.from) { p.set('from', range.from); p.set('to', range.to); }
    return p.toString();
  }, [status, sort, page, resident, psych, range]);
  const key = `${query}#${reload}`;

  useEffect(() => {
    if (range.error) return undefined;
    let alive = true;
    api(`/admin/appointments?${query}`)
      .then((data) => alive && setResult({ key, data }))
      .catch((e) => alive && setResult({ key, error: e.message }));
    return () => { alive = false; };
  }, [query, key, range.error]);

  const loading = !range.error && result?.key !== key;
  const data = result?.data;
  const error = range.error || (result?.key === key ? result.error : null);
  const counts = data?.counts;

  const changeFilter = (fn) => (v) => { fn(v); setPage(1); };
  const refresh = () => { setReload((n) => n + 1); };
  const afterAction = () => { setReassigning(null); setCancelling(null); setViewing(null); refresh(); };
  const filtersOn = status !== 'active' || resident || psych || quick !== 'all' || sort !== 'date_asc';
  const clearAll = () => { setStatus('active'); setResidentInput(''); setPsychInput(''); setResident(''); setPsych(''); setQuick('all'); setCustom({ from: '', to: '' }); setSort('date_asc'); setPage(1); };

  // Export uses the dialog's own period plus the status / search filters set on the page.
  const buildExport = async (r) => {
    const p = new URLSearchParams({ status, sort, export: '1' });
    if (resident) p.set('resident', resident);
    if (psych) p.set('psychologist', psych);
    if (r.from) { p.set('from', r.from); p.set('to', r.to); }
    let d;
    try { d = await api(`/admin/appointments?${p}`); } catch (e) { return { error: e.message }; }
    const c = d.counts;
    const statusLabel = STATUS_OPTIONS.find(([v]) => v === status)?.[1] || 'All statuses';
    const filters = [statusLabel, resident && `resident “${resident}”`, psych && `psychologist “${psych}”`].filter(Boolean).join(' · ');
    const paidTotal = d.items.filter((a) => a.payment_status === 'paid').reduce((s, a) => s + (a.amount || 0), 0);
    return {
      report: {
        title: 'Appointments Report', org: 'OpenUp — all barangays',
        meta: [['Filters', filters], ['Sorted by', SORTS.find(([v]) => v === sort)?.[1] || '']],
        summary: [
          ['Appointments in period', String(c.total)], ['Confirmed', String(c.confirmed)],
          ['Pending', String(c.pending + c.awaiting_payment + c.rescheduled)], ['Completed', String(c.completed)],
          ['Cancelled / declined', String(c.cancelled + c.declined)], ['Past – not completed', String(c.past)],
          ['Rows in this export', String(d.items.length)], ['Paid (rows in this export)', peso(paidTotal)],
        ],
        columns: ['Booking #', 'Resident', 'Resident ID', 'Psychologist', 'Date', 'Time', 'Type', 'Payment', 'Amount (PHP)', 'Status', 'Booked on', 'Flags'],
        rows: d.items.map((a) => [
          a.booking_id, a.resident_name, a.resident_id, a.psychologist_name, fDate(a.schedule), fRange(a.schedule),
          `${modeLabel(a.consultation_mode)}${a.session_type === 'crisis' ? ' (crisis)' : ''}`,
          (PAYMENTS[a.payment_status] || PAYMENTS.none).label, a.amount == null ? '' : a.amount.toFixed(2),
          (STATES[a.state] || STATES.pending).label, fDate(a.created_at),
          [a.resident_needs_review && 'Name needs review', a.possible_duplicate && 'Possible duplicate'].filter(Boolean).join('; '),
        ]),
        numeric: [0, 2, 8],
        footer: 'Appointments by session date (Philippine time). Summary counts cover every appointment in the period; the table follows the filters above. No session notes, journals, assessments, AI conversations or booking reasons are included.',
      },
    };
  };

  const cards = [
    { key: 'all', label: 'Total appointments', value: counts?.total, icon: IconCalendarStats, tint: 'bg-brand-primary/10 text-brand-primary' },
    { key: 'confirmed', label: 'Confirmed', value: counts?.confirmed, icon: IconCircleCheck, tint: 'bg-emerald-50 text-emerald-700' },
    { key: 'pending', label: 'Pending', value: counts ? counts.pending + counts.awaiting_payment + counts.rescheduled : undefined, icon: IconClockHour4, tint: 'bg-amber-50 text-amber-700' },
    { key: 'completed', label: 'Completed', value: counts?.completed, icon: IconListDetails, tint: 'bg-sky-50 text-sky-700' },
    { key: 'cancelled', label: 'Cancelled', value: counts ? counts.cancelled + counts.declined : undefined, icon: IconCircleX, tint: 'bg-red-50 text-red-600' },
  ];
  const selectCls = 'rounded-lg border border-brand-ink/15 bg-brand-surface px-3 py-2 text-sm focus:border-brand-primary focus:outline-none';

  return (
    <AdminLayout>
      <div className="mb-1 flex items-start justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 font-display text-2xl font-semibold">
            <IconCalendarEvent size={22} className="text-brand-primary" /> Appointments
          </h1>
          <p className="text-sm text-brand-ink/60">Monitor, reassign and cancel counseling appointments across OpenUp.</p>
        </div>
        <div className="flex items-center gap-2">
          <ExportReportButton reportName="Appointments Report" auditKey="admin-appointments" periods={['week', 'month', 'quarter', 'year', 'custom', 'all']} personal build={buildExport} />
          <AdminTopBar />
        </div>
      </div>

      {/* Summary */}
      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {cards.map((c) => (
          <StatCard
            key={c.key} icon={c.icon} label={c.label} value={c.value} tint={c.tint}
            active={status === c.key || (c.key === 'pending' && ['awaiting_payment', 'rescheduled'].includes(status))}
            onClick={() => { playClick(); setStatus(c.key); setPage(1); }}
          />
        ))}
      </div>
      <p className="mt-2 text-xs text-brand-ink/45">
        {range.from ? `Appointments scheduled ${formatRangeLabel(range.from, range.to)}` : 'All appointments on record'}
        {counts?.past ? ` · ${counts.past} past session${counts.past === 1 ? '' : 's'} never marked completed` : ''}
        {counts?.needs_review ? ` · ${counts.needs_review} flagged for review` : ''}
      </p>

      <div className="mt-4 rounded-2xl bg-brand-surface shadow-sm">
        {/* Filters */}
        <div className="space-y-3 border-b border-brand-ink/10 p-4">
          <div className="flex flex-wrap gap-2">
            <label className="relative min-w-50 flex-1">
              <IconSearch size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-ink/40" />
              <input value={residentInput} onChange={(e) => setResidentInput(e.target.value)} placeholder="Resident name or ID" aria-label="Search by resident name or ID" className={`${selectCls} w-full pl-9`} />
            </label>
            <label className="relative min-w-50 flex-1">
              <IconStethoscope size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-ink/40" />
              <input value={psychInput} onChange={(e) => setPsychInput(e.target.value)} placeholder="Psychologist name" aria-label="Search by psychologist name" className={`${selectCls} w-full pl-9`} />
            </label>
            <select value={status} onChange={(e) => changeFilter(setStatus)(e.target.value)} aria-label="Status" className={selectCls}>
              {STATUS_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <select value={sort} onChange={(e) => changeFilter(setSort)(e.target.value)} aria-label="Sort" className={selectCls}>
              {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Date range" className="inline-flex flex-wrap rounded-lg bg-brand-bg p-0.5">
              {QUICK.map(([v, l]) => (
                <button key={v} type="button" onClick={() => { playClick(); setQuick(v); setPage(1); }} aria-pressed={quick === v}
                  className={`interactive rounded-md px-3 py-1.5 text-xs font-medium ${quick === v ? 'bg-brand-surface text-brand-primary shadow-sm' : 'text-brand-ink/60 hover:text-brand-ink'}`}>{l}</button>
              ))}
            </div>
            {quick === 'custom' && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <input type="date" value={custom.from} max={custom.to || undefined} onChange={(e) => { setCustom((c) => ({ ...c, from: e.target.value })); setPage(1); }} aria-label="From" className={`${selectCls} py-1.5`} />
                <span className="text-brand-ink/45">to</span>
                <input type="date" value={custom.to} min={custom.from || undefined} onChange={(e) => { setCustom((c) => ({ ...c, to: e.target.value })); setPage(1); }} aria-label="To" className={`${selectCls} py-1.5`} />
              </div>
            )}
            <div className="ml-auto flex items-center gap-1">
              {filtersOn && <button type="button" onClick={clearAll} className={`${btn} text-brand-ink/60 hover:bg-brand-bg`}><IconX size={14} /> Clear filters</button>}
              <button type="button" onClick={refresh} aria-label="Refresh" className={`${btn} text-brand-ink/60 hover:bg-brand-bg`}><IconRefresh size={14} className={loading ? 'animate-spin' : ''} /> Refresh</button>
            </div>
          </div>
        </div>

        {/* Table */}
        {error ? (
          <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
            <IconAlertTriangle size={22} className="text-red-500" />
            <p className="text-sm text-red-700">{error}</p>
            {!range.error && <button type="button" onClick={refresh} className={`${btn} border border-brand-ink/15 px-3 py-1.5 hover:bg-brand-bg`}>Try again</button>}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-230 text-sm">
              <thead>
                <tr className="border-b border-brand-ink/10 text-left text-[11px] font-semibold uppercase tracking-wide text-brand-ink/45">
                  <th className="px-4 py-2.5">Resident</th>
                  <th className="px-4 py-2.5">Psychologist</th>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Time</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5">Payment</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className={loading && data ? 'opacity-50' : ''}>
                {!data && loading && Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="border-b border-brand-ink/5">
                    {Array.from({ length: 8 }).map((__, j) => <td key={j} className="px-4 py-3.5"><div className="h-3 w-full max-w-27.5 animate-pulse rounded bg-brand-ink/10" /></td>)}
                  </tr>
                ))}
                {data && data.items.length === 0 && (
                  <tr><td colSpan={8} className="px-4 py-12 text-center text-sm text-brand-ink/50">
                    {filtersOn ? 'No appointments match these filters.' : 'No upcoming active appointments.'}
                  </td></tr>
                )}
                {data && data.items.map((a) => {
                  const open = !TERMINAL.includes(a.state) && a.state !== 'past';
                  return (
                    <tr key={a.booking_id} onClick={() => setViewing(a)} className="cursor-pointer border-b border-brand-ink/5 transition-colors hover:bg-brand-bg/60">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5 font-medium">
                          {a.resident_name}
                          {a.resident_needs_review && <span title="This account has no usable name — check the resident record" className="text-amber-600"><IconFlag size={13} /></span>}
                        </div>
                        <div className="text-[11px] text-brand-ink/45">ID #{a.resident_id}{a.possible_duplicate && <span className="ml-1.5 font-semibold text-amber-700">· Possible duplicate</span>}</div>
                      </td>
                      <td className="px-4 py-3">{a.psychologist_name}</td>
                      <td className="whitespace-nowrap px-4 py-3">{fDate(a.schedule)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-brand-ink/75">{fRange(a.schedule)}</td>
                      <td className="px-4 py-3 text-brand-ink/75">
                        {modeLabel(a.consultation_mode)}
                        {a.session_type === 'crisis' && <span className="ml-1 text-[10px] font-semibold text-red-600">CRISIS</span>}
                      </td>
                      <td className="px-4 py-3"><PayBadge status={a.payment_status} /></td>
                      <td className="px-4 py-3"><StateBadge state={a.state} /></td>
                      <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                        <div className="flex justify-end gap-1">
                          <button type="button" title="View details" aria-label="View details" onClick={() => { playClick(); setViewing(a); }} onMouseEnter={playHover} className={`${btn} text-brand-ink/70 hover:bg-brand-bg`}><IconEye size={15} /></button>
                          <button type="button" title={open ? 'Reassign psychologist' : 'Only active, upcoming appointments can be reassigned'} aria-label="Reassign psychologist" disabled={!open || a.state === 'rescheduled'} onClick={() => { playClick(); setReassigning(a); }} onMouseEnter={playHover} className={`${btn} text-brand-ink/70 hover:bg-brand-bg`}><IconArrowsExchange size={15} /></button>
                          <button type="button" title={TERMINAL.includes(a.state) ? 'Already closed' : 'Cancel appointment'} aria-label="Cancel appointment" disabled={TERMINAL.includes(a.state)} onClick={() => { playClick(); setCancelling(a); }} onMouseEnter={playHover} className={`${btn} text-red-600 hover:bg-red-50`}><IconBan size={15} /></button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {data && data.total > 0 && !error && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs text-brand-ink/55">
            <span>Showing {(data.page - 1) * data.page_size + 1}–{Math.min(data.page * data.page_size, data.total)} of {data.total}</span>
            <div className="flex items-center gap-1">
              <button type="button" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)} aria-label="Previous page" className={`${btn} border border-brand-ink/15 hover:bg-brand-bg`}><IconChevronLeft size={14} /></button>
              <span className="px-2">Page {data.page} of {data.pages}</span>
              <button type="button" disabled={data.page >= data.pages} onClick={() => setPage(data.page + 1)} aria-label="Next page" className={`${btn} border border-brand-ink/15 hover:bg-brand-bg`}><IconChevronRight size={14} /></button>
            </div>
          </div>
        )}
      </div>

      {viewing && (
        <DetailsPanel
          key={viewing.booking_id} id={viewing.booking_id} onClose={() => setViewing(null)}
          onReassign={() => { setReassigning(viewing); setViewing(null); }}
          onCancel={() => { setCancelling(viewing); setViewing(null); }}
        />
      )}
      {reassigning && <ReassignModal key={reassigning.booking_id} appt={reassigning} onClose={() => setReassigning(null)} onDone={afterAction} />}
      {cancelling && <CancelModal key={cancelling.booking_id} appt={cancelling} onClose={() => setCancelling(null)} onDone={afterAction} />}
    </AdminLayout>
  );
}

export default AdminAppointments;
