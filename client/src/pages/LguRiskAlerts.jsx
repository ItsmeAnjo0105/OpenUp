import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import {
  IconAlertTriangle, IconUsers, IconFlag3, IconUrgent, IconClipboardList, IconSearch, IconX, IconChecks,
  IconUserShare, IconStethoscope, IconArrowUpCircle, IconCircleCheck, IconLock, IconNotes, IconRefresh, IconInfoCircle,
} from '@tabler/icons-react';
import LguLayout from '../components/LguLayout';
import LguTopBar from '../components/LguTopBar';
import ExportReportButton from '../components/ExportReportButton';
import { buildRiskCases } from '../utils/lguReports';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';
import { playHover, playClick } from '../utils/sound';

// Resident Risk Monitoring & Case Management for the Barangay Administrator's
// OWN barangay (server/riskCases.js). Lists show a reference ID and initials;
// the resident's name appears only inside a case, for safety follow-up, and
// opening a case is recorded in the audit log.

const PRIORITY = {
  critical: { label: 'Critical', hint: 'Immediate safety concern', pill: 'bg-red-100 text-red-800', dot: 'bg-red-500', color: '#DC4B4B' },
  high: { label: 'High', hint: 'Urgent follow-up required', pill: 'bg-orange-100 text-orange-800', dot: 'bg-orange-500', color: '#E8862E' },
  moderate: { label: 'Moderate', hint: 'Needs monitoring and support', pill: 'bg-amber-100 text-amber-800', dot: 'bg-amber-400', color: '#D9B43A' },
  low: { label: 'Low', hint: 'General wellness monitoring', pill: 'bg-emerald-100 text-emerald-800', dot: 'bg-emerald-500', color: '#3E9A6B' },
};
const PRIORITY_ORDER = ['critical', 'high', 'moderate', 'low'];
const STATUS_PILL = {
  new: 'bg-red-50 text-red-700', under_review: 'bg-sky-50 text-sky-800', follow_up_assigned: 'bg-violet-50 text-violet-800',
  referred: 'bg-indigo-50 text-indigo-800', awaiting_response: 'bg-amber-50 text-amber-800',
  resolved: 'bg-emerald-50 text-emerald-800', closed: 'bg-brand-ink/5 text-brand-ink/60',
};
const OPEN = ['new', 'under_review', 'follow_up_assigned', 'referred', 'awaiting_response'];
const RANGES = [{ key: 'today', label: 'Today' }, { key: 'week', label: 'This Week' }, { key: 'month', label: 'This Month' }, { key: 'custom', label: 'Custom' }];
const ACTION_LABEL = {
  opened: 'Case opened', alert_added: 'New alert added', priority_raised: 'Priority raised', reviewed: 'Marked as reviewed',
  alert_reviewed: 'Alert reviewed', assigned: 'Follow-up assigned', follow_up_recorded: 'Follow-up recorded', referred: 'Referred to psychologist',
  referral_accepted: 'Referral accepted', referral_declined: 'Referral declined', escalated: 'Escalated to critical',
  resolved: 'Resolved', closed: 'Closed', flagged_by_office: 'Flagged by your office',
};
const fmt = (iso) => (iso ? new Date(iso).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const fmtDay = (d) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString('en-PH', { dateStyle: 'medium' }) : '—');
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });

async function send(path, method, body) {
  try {
    const res = await fetch(`${API_URL}${path}`, { method, headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { data } : { error: data.error || 'Something went wrong. Please try again.' };
  } catch {
    return { error: 'Could not reach the server.' };
  }
}

function PriorityPill({ p }) {
  const s = PRIORITY[p];
  if (!s) return null;
  return <span className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full ${s.pill}`}><span className={`w-1.5 h-1.5 rounded-full ${s.dot}`} />{s.label}</span>;
}
function StatusPill({ status, label }) {
  return <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${STATUS_PILL[status] || STATUS_PILL.closed}`}>{label}</span>;
}

function SummaryCard({ icon: Icon, label, value, tone, onClick, hint }) {
  return (
    <button type="button" onClick={onClick} className="text-left bg-brand-surface rounded-2xl shadow-sm p-4 sm:p-5 hover:shadow-md hover:-translate-y-0.5 transition-all">
      <span className={`w-9 h-9 rounded-xl flex items-center justify-center ${tone}`}><Icon size={18} /></span>
      <p className="font-display text-2xl font-semibold mt-3 tabular-nums">{value ?? '—'}</p>
      <p className="text-xs text-brand-ink/60 mt-0.5">{label}</p>
      {hint && <p className="text-[11px] text-brand-ink/40 mt-1">{hint}</p>}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Case window
// ---------------------------------------------------------------------------
function Field({ label, children }) {
  return <label className="block"><span className="text-xs font-medium text-brand-ink/60">{label}</span>{children}</label>;
}
const input = 'mt-1 w-full rounded-xl border border-brand-ink/15 bg-white px-3 py-2 text-sm';

function CaseModal({ caseId, onClose, onChanged }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [panel, setPanel] = useState(null); // assign | followup | refer | escalate | resolve | close
  const [form, setForm] = useState({});
  const [psychs, setPsychs] = useState(null);

  const load = useCallback(() => {
    fetch(`${API_URL}/lgu/me/risk-cases/${caseId}`, { headers: authHeader() })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => (ok ? setDetail(d) : setError(d.error || 'Could not open this case.')))
      .catch(() => setError('Could not reach the server.'));
  }, [caseId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (panel !== 'refer' || psychs) return;
    fetch(`${API_URL}/lgu/me/referral-psychologists`, { headers: authHeader() })
      .then((r) => (r.ok ? r.json() : [])).then(setPsychs).catch(() => setPsychs([]));
  }, [panel, psychs]);

  const k = detail?.case;
  const open = k && OPEN.includes(k.status);
  const who = detail?.resident ? `${detail.resident.name} (${detail.resident.resident_ref})` : 'this resident';
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const openPanel = (p) => { setPanel(panel === p ? null : p); setForm(p === 'assign' ? { assigned_to: k?.assigned_to || '', follow_up_due: k?.follow_up_due || '' } : {}); };

  const act = (cfg) => confirmAction({
    ...cfg,
    onConfirm: async () => {
      const r = await send(`/lgu/me/risk-cases/${caseId}/${cfg.path}`, 'POST', cfg.body);
      if (!r.error) { setPanel(null); setForm({}); load(); onChanged(); }
      return r;
    },
  });

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-3 sm:p-6" onClick={onClose}>
      <div role="dialog" aria-modal="true" className="bg-brand-surface rounded-2xl shadow-xl w-full max-w-3xl max-h-[92vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-5 sm:px-6 pt-5 pb-4 border-b border-brand-ink/10 shrink-0">
          <div className="min-w-0">
            <p className="text-xs text-brand-ink/50">Case #{caseId}</p>
            <h2 className="font-display text-lg font-semibold truncate">{detail?.resident ? `${detail.resident.name}` : 'Loading…'}</h2>
            {k && (
              <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                <PriorityPill p={k.priority} /> <StatusPill status={k.status} label={k.status_label} />
                <span className="text-[11px] text-brand-ink/50">{detail.resident?.resident_ref} · opened {fmt(k.opened_at)}</span>
              </div>
            )}
          </div>
          <button onClick={onClose} aria-label="Close" className="text-brand-ink/40 hover:text-brand-ink/70"><IconX size={20} /></button>
        </div>

        <div className="overflow-y-auto px-5 sm:px-6 py-5 space-y-5">
          {error && <p className="text-sm text-red-600">{error}</p>}
          {detail && (
            <>
              <p className="flex items-start gap-1.5 text-[11px] text-brand-ink/50 bg-brand-bg rounded-xl px-3 py-2">
                <IconLock size={13} className="shrink-0 mt-px" /> {detail.privacy_note} Opening this case is recorded in the audit log.
              </p>

              <div className="grid sm:grid-cols-2 gap-4 text-sm">
                <dl className="space-y-1.5">
                  <div className="flex justify-between gap-3"><dt className="text-brand-ink/50">Contact email</dt><dd className="font-medium truncate">{detail.resident?.email || '—'}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-brand-ink/50">Account</dt><dd className="font-medium capitalize">{detail.resident?.account_status === 'suspended' ? 'Deactivated' : detail.resident?.account_status || '—'}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-brand-ink/50">Registered</dt><dd className="font-medium">{fmtDay(detail.resident?.registered_at)}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-brand-ink/50">Last mood check-in</dt><dd className="font-medium">{fmtDay(detail.resident?.last_check_in)}</dd></div>
                </dl>
                <dl className="space-y-1.5">
                  <div className="flex justify-between gap-3"><dt className="text-brand-ink/50">Assigned to</dt><dd className="font-medium">{k.assigned_to || 'Not assigned'}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-brand-ink/50">Follow-up due</dt><dd className="font-medium">{fmtDay(k.follow_up_due)}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-brand-ink/50">Reviewed</dt><dd className="font-medium">{k.reviewed_at ? fmt(k.reviewed_at) : 'Not yet'}</dd></div>
                  {k.close_reason && <div className="flex justify-between gap-3"><dt className="text-brand-ink/50">Close reason</dt><dd className="font-medium text-right">{k.close_reason}</dd></div>}
                </dl>
              </div>

              <section>
                <h3 className="text-sm font-semibold mb-2">Alerts in this case</h3>
                <ul className="divide-y divide-brand-ink/8 text-sm">
                  {detail.alerts.map((a) => (
                    <li key={a.alert_id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-2"><PriorityPill p={a.priority} /> {a.source_label}</span>
                      <span className="text-xs text-brand-ink/50">{fmt(a.occurred_at)}{a.reviewed_at ? ' · reviewed' : ''}</span>
                    </li>
                  ))}
                </ul>
                {k.priority === 'critical' && (
                  <p className="text-xs text-red-800 bg-red-50 rounded-xl px-3 py-2 mt-2">
                    Critical: if the resident may be in immediate danger, follow your barangay emergency procedure and call 911.
                  </p>
                )}
              </section>

              {open && (
                <section>
                  <h3 className="text-sm font-semibold mb-2">Actions</h3>
                  <div className="flex flex-wrap gap-2">
                    {[
                      ['review', IconChecks, 'Mark as reviewed'],
                      ['assign', IconUserShare, 'Assign follow-up'],
                      ['followup', IconNotes, 'Record follow-up'],
                      ['refer', IconStethoscope, 'Refer to psychologist'],
                      ['escalate', IconArrowUpCircle, 'Escalate safety concern'],
                      ['resolve', IconCircleCheck, 'Mark resolved'],
                      ['close', IconLock, 'Close case'],
                    ].map(([key, Icon, label]) => (
                      <button
                        key={key}
                        onClick={() => (key === 'review'
                          ? act({ path: 'review', title: 'Mark this case as reviewed?', message: `You have looked at the alerts for ${who}. The case moves to "Under review" and the review is recorded.`, confirmLabel: 'Mark reviewed', tone: 'neutral', successMessage: 'Case marked as reviewed.', body: {} })
                          : openPanel(key))}
                        className={`inline-flex items-center gap-1.5 text-xs font-medium px-3 py-2 rounded-full border transition-colors duration-150 ${panel === key
                          ? 'bg-brand-primary text-white border-brand-primary hover:bg-brand-primary-dark'
                          : key === 'escalate' || key === 'close'
                            ? 'border-red-200 text-red-700 hover:bg-red-50 hover:border-red-400 hover:text-red-800'
                            : 'border-brand-ink/15 text-brand-ink/80 hover:bg-brand-primary/10 hover:border-brand-primary/50 hover:text-brand-primary'}`}
                      >
                        <Icon size={14} /> {label}
                      </button>
                    ))}
                  </div>

                  {panel === 'assign' && (
                    <div className="mt-3 rounded-xl border border-brand-ink/10 p-4 grid sm:grid-cols-2 gap-3">
                      <Field label="Staff member responsible"><input className={input} value={form.assigned_to || ''} onChange={set('assigned_to')} placeholder="e.g. Nurse Ana Reyes (BHW)" /></Field>
                      <Field label="Follow-up due"><input type="date" min={today()} className={input} value={form.follow_up_due || ''} onChange={set('follow_up_due')} /></Field>
                      <div className="sm:col-span-2"><Field label="Instructions (optional, no private details)"><textarea rows={2} className={input} value={form.note || ''} onChange={set('note')} /></Field></div>
                      <button className="sm:col-span-2 justify-self-start text-sm font-semibold px-4 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark transition-colors" onClick={() => act({
                        path: 'assign', title: 'Assign this follow-up?', message: `Are you sure you want to assign ${who}'s case to ${form.assigned_to || 'this staff member'}?`,
                        details: [{ label: 'Assigned to', value: form.assigned_to || '—' }, { label: 'Due', value: form.follow_up_due ? fmtDay(form.follow_up_due) : 'No due date' }],
                        confirmLabel: 'Assign', tone: 'important', successMessage: 'Follow-up assigned.', body: form,
                      })}>Assign</button>
                    </div>
                  )}

                  {panel === 'followup' && (
                    <div className="mt-3 rounded-xl border border-brand-ink/10 p-4 space-y-3">
                      <Field label="What was done (administrative summary only; never copy private conversations)">
                        <textarea rows={3} className={input} value={form.note || ''} onChange={set('note')} placeholder="e.g. Home visit done; resident agreed to a counseling session." />
                      </Field>
                      <Field label="Case status after this follow-up">
                        <select className={input} value={form.next_status || ''} onChange={set('next_status')}>
                          <option value="">Keep current status</option>
                          <option value="under_review">Under review</option>
                          <option value="follow_up_assigned">Follow-up assigned</option>
                          <option value="awaiting_response">Awaiting response</option>
                        </select>
                      </Field>
                      <button className="text-sm font-semibold px-4 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark transition-colors" onClick={() => act({
                        path: 'follow-up', title: 'Record this follow-up?', message: 'It is added to the case history with your account and the time.',
                        details: form.note ? [{ label: 'Follow-up', value: form.note }] : [], confirmLabel: 'Record', tone: 'neutral', successMessage: 'Follow-up recorded.', body: form,
                      })}>Record follow-up</button>
                    </div>
                  )}

                  {panel === 'refer' && (
                    <div className="mt-3 rounded-xl border border-brand-ink/10 p-4 space-y-3">
                      {psychs === null ? <p className="text-sm text-brand-ink/50">Loading psychologists…</p> : psychs.length === 0 ? (
                        <p className="text-sm text-brand-ink/50">No verified psychologists are available.</p>
                      ) : (
                        <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
                          {psychs.map((p) => (
                            <label key={p.psychologist_id} className={`flex items-start gap-3 rounded-xl border p-3 cursor-pointer ${Number(form.psychologist_id) === p.psychologist_id ? 'border-brand-primary bg-brand-primary/5' : 'border-brand-ink/10'}`}>
                              <input type="radio" name="psych" className="mt-1 accent-brand-primary" checked={Number(form.psychologist_id) === p.psychologist_id} onChange={() => setForm({ ...form, psychologist_id: p.psychologist_id })} />
                              <span className="text-sm min-w-0">
                                <span className="font-medium">{p.name}</span>{p.title ? <span className="text-brand-ink/50"> · {p.title}</span> : null}
                                <span className={`ml-2 text-[11px] ${p.accepting_requests ? 'text-emerald-700' : 'text-brand-ink/40'}`}>{p.accepting_requests ? 'Accepting requests' : 'Not accepting now'}</span>
                                <span className="block text-xs text-brand-ink/55 mt-0.5">
                                  {[p.specialties.slice(0, 3).join(', '), p.languages.join(', '), p.consultation_types.join(' / ')].filter(Boolean).join(' · ') || 'No details listed'}
                                </span>
                                <span className="block text-[11px] text-brand-ink/45 mt-0.5">
                                  {p.weekly_hours.length ? `Hours: ${p.weekly_hours.join(', ')}` : 'No weekly hours set'}{p.pending_referrals ? ` · ${p.pending_referrals} referral(s) awaiting their reply` : ''}
                                </span>
                              </span>
                            </label>
                          ))}
                        </div>
                      )}
                      <Field label="Referral note for the psychologist (minimum needed; no private conversations)">
                        <textarea rows={2} className={input} value={form.note || ''} onChange={set('note')} placeholder="e.g. Please reach out this week; resident prefers Cebuano." />
                      </Field>
                      <label className="flex items-start gap-2 text-xs text-brand-ink/70">
                        <input type="checkbox" className="mt-0.5 accent-brand-primary" checked={Boolean(form.consent_confirmed)} onChange={set('consent_confirmed')} />
                        The resident agreed to be referred, or this is an urgent safety referral under our barangay safeguarding procedure.
                      </label>
                      <button disabled={!form.psychologist_id || !form.consent_confirmed} className="text-sm font-semibold px-4 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark transition-colors disabled:opacity-50" onClick={() => act({
                        path: 'refer', title: 'Submit this referral?', message: `Are you sure you want to refer ${who} to ${psychs?.find((p) => p.psychologist_id === Number(form.psychologist_id))?.name}?`,
                        details: [{ label: 'Shared with the psychologist', value: "Resident's name and reference ID, your barangay, the priority, and your note. Nothing else." }],
                        confirmLabel: 'Submit referral', tone: 'important', successMessage: 'Referral sent. The psychologist has been notified.', body: { ...form, psychologist_id: Number(form.psychologist_id) },
                      })}>Submit referral</button>
                    </div>
                  )}

                  {panel === 'escalate' && (
                    <div className="mt-3 rounded-xl border border-red-200 bg-red-50/40 p-4 space-y-3">
                      <p className="text-xs text-red-800">Escalating marks this case Critical and notifies the OpenUp administrators (without personal details). If someone is in immediate danger, call 911 now.</p>
                      <Field label="Why does this need escalation?"><textarea rows={2} className={input} value={form.note || ''} onChange={set('note')} /></Field>
                      <button className="text-sm font-semibold px-4 py-2 rounded-full bg-red-600 text-white hover:bg-red-700 transition-colors" onClick={() => act({
                        path: 'escalate', title: 'Escalate this safety concern?', message: `${who}'s case becomes Critical and OpenUp administrators are alerted. Continue only for a genuine safety concern.`,
                        confirmLabel: 'Escalate', tone: 'warning', successMessage: 'Case escalated to critical.', body: form,
                      })}>Escalate</button>
                    </div>
                  )}

                  {panel === 'resolve' && (
                    <div className="mt-3 rounded-xl border border-brand-ink/10 p-4 space-y-3">
                      <Field label="Outcome (required)"><textarea rows={2} className={input} value={form.note || ''} onChange={set('note')} placeholder="e.g. Resident is now attending counseling sessions." /></Field>
                      <button className="text-sm font-semibold px-4 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark transition-colors" onClick={() => act({
                        path: 'resolve', title: 'Mark this case as resolved?', message: 'Use this when the follow-up is complete. New safety alerts for this resident will open a new case.',
                        confirmLabel: 'Mark resolved', tone: 'important', successMessage: 'Case resolved.', body: form,
                      })}>Mark resolved</button>
                    </div>
                  )}

                  {panel === 'close' && (
                    <div className="mt-3 rounded-xl border border-red-200 p-4 space-y-3">
                      <Field label="Reason for closing (required)"><textarea rows={2} className={input} value={form.reason || ''} onChange={set('reason')} /></Field>
                      <button className="text-sm font-semibold px-4 py-2 rounded-full bg-red-600 text-white hover:bg-red-700 transition-colors" onClick={() => act({
                        path: 'close', title: 'Close this case?', message: 'Are you sure you want to close this case? It can no longer be updated, any pending referral is cancelled, and an office flag behind it is resolved. The history stays on record.',
                        details: [{ label: 'Reason', value: form.reason || '(none)' }], confirmLabel: 'Close case', tone: 'destructive', successMessage: 'Case closed.', body: form,
                      })}>Close case</button>
                    </div>
                  )}
                </section>
              )}

              {detail.referrals.length > 0 && (
                <section>
                  <h3 className="text-sm font-semibold mb-2">Referrals</h3>
                  <ul className="divide-y divide-brand-ink/8 text-sm">
                    {detail.referrals.map((r) => (
                      <li key={r.referral_id} className="py-2">
                        <div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{r.psychologist}</span><span className="text-xs capitalize text-brand-ink/60">{r.status === 'pending' ? 'Awaiting response' : r.status}</span></div>
                        <p className="text-xs text-brand-ink/50">Sent {fmt(r.created_at)}{r.responded_at ? ` · answered ${fmt(r.responded_at)}` : ''}</p>
                        {r.response_note && <p className="text-xs text-brand-ink/70 mt-0.5">Response: {r.response_note}</p>}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              <section>
                <h3 className="text-sm font-semibold mb-2">Case history</h3>
                <ol className="space-y-2.5 border-l border-brand-ink/10 pl-4">
                  {detail.history.map((e) => (
                    <li key={e.event_id} className="text-sm relative">
                      <span className="absolute -left-[21px] top-1.5 w-2 h-2 rounded-full bg-brand-primary/60" />
                      <p><span className="font-medium">{ACTION_LABEL[e.action] || e.action}</span> <span className="text-xs text-brand-ink/50">· {e.actor} · {fmt(e.created_at)}</span></p>
                      {e.note && <p className="text-xs text-brand-ink/70 mt-0.5 whitespace-pre-wrap">{e.note}</p>}
                      {e.details?.assigned_to && <p className="text-xs text-brand-ink/60">Assigned to {e.details.assigned_to}{e.details.follow_up_due ? `, due ${fmtDay(e.details.follow_up_due)}` : ''}</p>}
                    </li>
                  ))}
                </ol>
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
function LguRiskAlerts() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [range, setRange] = useState('week');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [result, setResult] = useState({ key: null, data: null, error: '' });
  const [tick, setTick] = useState(0);
  const [alertQ, setAlertQ] = useState({ search: '', priority: 'all', sort: 'newest' });
  const [caseQ, setCaseQ] = useState({ priority: 'all', status: 'open' });
  const openCaseId = params.get('case');
  const residentFilter = params.get('resident');

  const query = range === 'custom' ? (custom.from && custom.to ? `range=custom&from=${custom.from}&to=${custom.to}` : null) : `range=${range}`;
  useEffect(() => {
    if (!query) return undefined;
    let cancelled = false;
    fetch(`${API_URL}/lgu/me/risk-center?${query}`, { headers: authHeader() })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => { if (!cancelled) setResult(ok ? { key: query, data: d, error: '' } : { key: query, data: null, error: d.error || 'Could not load risk alerts.' }); })
      .catch(() => { if (!cancelled) setResult({ key: query, data: null, error: 'Could not reach the server.' }); });
    return () => { cancelled = true; };
  }, [query, tick]);
  // Keep the page current while it is open.
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 60000);
    return () => clearInterval(id);
  }, []);

  const d = result.data;
  const loading = query && result.key !== query;
  const refresh = () => setTick((t) => t + 1);
  const openCase = (id) => setParams((p) => { const n = new URLSearchParams(p); n.set('case', String(id)); return n; });
  const closeCase = () => setParams((p) => { const n = new URLSearchParams(p); n.delete('case'); return n; });

  const alerts = useMemo(() => {
    if (!d) return [];
    const s = alertQ.search.trim().toLowerCase();
    let rows = d.alerts.filter((a) => (alertQ.priority === 'all' || a.priority === alertQ.priority)
      && (!s || a.resident_ref.toLowerCase().includes(s) || a.resident_initials.toLowerCase().includes(s) || a.source_label.toLowerCase().includes(s))
      && (!residentFilter || a.resident_ref === residentFilter));
    rows = [...rows].sort((x, y) => (alertQ.sort === 'priority'
      ? PRIORITY_ORDER.indexOf(x.priority) - PRIORITY_ORDER.indexOf(y.priority) || new Date(y.occurred_at) - new Date(x.occurred_at)
      : alertQ.sort === 'oldest' ? new Date(x.occurred_at) - new Date(y.occurred_at) : new Date(y.occurred_at) - new Date(x.occurred_at)));
    return rows;
  }, [d, alertQ, residentFilter]);

  const cases = useMemo(() => {
    if (!d) return [];
    return d.cases
      .filter((k) => (caseQ.status === 'all' || (caseQ.status === 'open' ? OPEN.includes(k.status) : !OPEN.includes(k.status)))
        && (caseQ.priority === 'all' || (caseQ.priority === 'urgent' ? ['critical', 'high'].includes(k.priority) : k.priority === caseQ.priority))
        && (!residentFilter || k.resident_ref === residentFilter))
      .sort((x, y) => PRIORITY_ORDER.indexOf(x.priority) - PRIORITY_ORDER.indexOf(y.priority) || new Date(y.opened_at) - new Date(x.opened_at));
  }, [d, caseQ, residentFilter]);

  const scrollTo = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const selectStyle = 'rounded-full border border-brand-ink/15 bg-white px-3 py-1.5 text-xs';

  return (
    <LguLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2"><IconAlertTriangle size={22} className="text-brand-primary" /> Resident Risk Monitoring</h1>
          <p className="text-brand-ink/60 text-sm">Safety alerts, cases and follow-ups for residents of your barangay.</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
          <ExportReportButton reportName="Barangay Risk Alerts Report" auditKey="lgu-risk-alerts" periods={['month', 'year', 'custom']} personal build={buildRiskCases} />
          <LguTopBar />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 mt-6 mb-5">
        {RANGES.map((r) => (
          <button key={r.key} onClick={() => { playClick(); setRange(r.key); }} onMouseEnter={playHover}
            className={`interactive text-xs font-medium px-3.5 py-2 rounded-full ${range === r.key ? 'bg-brand-primary text-white' : 'border border-brand-ink/15 text-brand-ink/70'}`}>{r.label}</button>
        ))}
        {range === 'custom' && (
          <span className="flex flex-wrap items-center gap-1.5 text-xs">
            <input type="date" aria-label="From" max={today()} value={custom.from} onChange={(e) => setCustom({ ...custom, from: e.target.value })} className={selectStyle} />
            <span className="text-brand-ink/50">to</span>
            <input type="date" aria-label="To" max={today()} min={custom.from || undefined} value={custom.to} onChange={(e) => setCustom({ ...custom, to: e.target.value })} className={selectStyle} />
          </span>
        )}
        <button onClick={refresh} className="text-xs text-brand-ink/50 hover:text-brand-primary inline-flex items-center gap-1 ml-auto transition-colors"><IconRefresh size={13} /> {loading ? 'Loading…' : 'Refresh'}</button>
      </div>

      {result.error && <p className="text-sm text-red-600 mb-4">{result.error}</p>}
      {residentFilter && (
        <p className="text-xs bg-brand-primary/10 text-brand-primary rounded-full inline-flex items-center gap-2 px-3 py-1.5 mb-4">
          Showing resident {residentFilter} only
          <button onClick={() => setParams((p) => { const n = new URLSearchParams(p); n.delete('resident'); return n; })} aria-label="Show all residents"><IconX size={13} /></button>
        </p>
      )}

      <div className={`space-y-6 transition-opacity ${loading ? 'opacity-60' : ''}`}>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <SummaryCard icon={IconUsers} label="Registered residents" value={d?.summary.registered_residents} tone="bg-brand-primary/10 text-brand-primary" hint="Open Manage Residents" onClick={() => navigate('/lgu/residents')} />
          <SummaryCard icon={IconFlag3} label="Flagged residents" value={d?.summary.flagged_residents} tone="bg-amber-100 text-amber-800" hint="Residents with an open case" onClick={() => { setCaseQ({ priority: 'all', status: 'open' }); scrollTo('cases'); }} />
          <SummaryCard icon={IconUrgent} label="High-priority cases" value={d?.summary.high_priority_cases} tone="bg-red-100 text-red-700" hint="Critical or high, still open" onClick={() => { setCaseQ({ priority: 'urgent', status: 'open' }); scrollTo('cases'); }} />
          <SummaryCard icon={IconClipboardList} label="Pending follow-ups" value={d?.summary.pending_follow_ups} tone="bg-sky-100 text-sky-800" hint="Open cases not yet resolved" onClick={() => { setCaseQ({ priority: 'all', status: 'open' }); scrollTo('cases'); }} />
        </div>

        {/* Flagged cases */}
        <section id="cases" className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6 scroll-mt-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold">Flagged cases</h2>
              <p className="text-xs text-brand-ink/50 mt-0.5">One case per resident, most urgent first. Critical is reserved for immediate safety concerns.</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[['all', 'All'], ['urgent', 'Critical & High'], ...PRIORITY_ORDER.map((p) => [p, PRIORITY[p].label])].map(([key, label]) => (
                <button key={key} onClick={() => setCaseQ({ ...caseQ, priority: key })} className={`text-[11px] font-medium px-3 py-1.5 rounded-full ${caseQ.priority === key ? 'bg-brand-ink text-white' : 'border border-brand-ink/15 text-brand-ink/60 hover:bg-brand-ink/5 hover:text-brand-ink'}`}>{label}</button>
              ))}
              <select aria-label="Case status" value={caseQ.status} onChange={(e) => setCaseQ({ ...caseQ, status: e.target.value })} className={selectStyle}>
                <option value="open">Open cases</option><option value="done">Resolved / closed in period</option><option value="all">All</option>
              </select>
            </div>
          </div>
          {d && cases.length === 0 ? (
            <p className="text-sm text-brand-ink/50 py-8 text-center">No cases match these filters.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-sm min-w-[720px]">
                <thead className="text-left text-xs text-brand-ink/50 border-b border-brand-ink/10">
                  <tr><th className="py-2 pr-3">Resident</th><th className="py-2 pr-3">Priority</th><th className="py-2 pr-3">Reason</th><th className="py-2 pr-3">Opened</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Assigned</th><th /></tr>
                </thead>
                <tbody className="divide-y divide-brand-ink/8">
                  {cases.map((k) => (
                    <tr key={k.case_id} className={k.priority === 'critical' && OPEN.includes(k.status) ? 'bg-red-50/40' : ''}>
                      <td className="py-2.5 pr-3"><span className="font-medium">{k.resident_ref}</span> <span className="text-brand-ink/50">{k.resident_initials}</span></td>
                      <td className="py-2.5 pr-3"><PriorityPill p={k.priority} /></td>
                      <td className="py-2.5 pr-3 text-xs text-brand-ink/70 max-w-[220px]">{k.sources.join('; ') || '—'}</td>
                      <td className="py-2.5 pr-3 text-xs text-brand-ink/60 whitespace-nowrap">{fmt(k.opened_at)}</td>
                      <td className="py-2.5 pr-3"><StatusPill status={k.status} label={k.status_label} /></td>
                      <td className="py-2.5 pr-3 text-xs">{k.assigned_to || <span className="text-brand-ink/40">—</span>}{k.follow_up_due && <span className="block text-brand-ink/50">due {fmtDay(k.follow_up_due)}</span>}</td>
                      <td className="py-2.5 text-right"><button onClick={() => openCase(k.case_id)} className="text-xs font-semibold px-3 py-1.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark transition-colors whitespace-nowrap">Review case</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Alerts */}
        <section className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold">Resident risk alerts</h2>
              <p className="text-xs text-brand-ink/50 mt-0.5">Every safety alert in the selected period. Alerts come only from validated safety signals, never from a mood check-in alone.</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="relative">
                <IconSearch size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-ink/40" />
                <input value={alertQ.search} onChange={(e) => setAlertQ({ ...alertQ, search: e.target.value })} placeholder="Search reference or source" aria-label="Search alerts" className="rounded-full border border-brand-ink/15 pl-8 pr-3 py-1.5 text-xs w-48" />
              </div>
              <select aria-label="Priority" value={alertQ.priority} onChange={(e) => setAlertQ({ ...alertQ, priority: e.target.value })} className={selectStyle}>
                <option value="all">All priorities</option>{PRIORITY_ORDER.map((p) => <option key={p} value={p}>{PRIORITY[p].label}</option>)}
              </select>
              <select aria-label="Sort" value={alertQ.sort} onChange={(e) => setAlertQ({ ...alertQ, sort: e.target.value })} className={selectStyle}>
                <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="priority">Most urgent first</option>
              </select>
            </div>
          </div>
          {d && alerts.length === 0 ? (
            <p className="text-sm text-brand-ink/50 py-8 text-center">No safety alerts in this period.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-sm min-w-[680px]">
                <thead className="text-left text-xs text-brand-ink/50 border-b border-brand-ink/10">
                  <tr><th className="py-2 pr-3">Resident</th><th className="py-2 pr-3">Priority</th><th className="py-2 pr-3">Source</th><th className="py-2 pr-3">Date & time</th><th className="py-2 pr-3">Follow-up</th><th className="py-2 pr-3">Assigned</th></tr>
                </thead>
                <tbody className="divide-y divide-brand-ink/8">
                  {alerts.map((a) => (
                    <tr key={a.alert_id} onClick={() => a.case_id && openCase(a.case_id)} className="cursor-pointer hover:bg-brand-bg/60">
                      <td className="py-2.5 pr-3"><span className="font-medium">{a.resident_ref}</span> <span className="text-brand-ink/50">{a.resident_initials}</span>{!a.reviewed && <span className="ml-1.5 text-[10px] font-semibold text-red-700">NEW</span>}</td>
                      <td className="py-2.5 pr-3"><PriorityPill p={a.priority} /></td>
                      <td className="py-2.5 pr-3 text-xs text-brand-ink/70">{a.source_label}</td>
                      <td className="py-2.5 pr-3 text-xs text-brand-ink/60 whitespace-nowrap">{fmt(a.occurred_at)}</td>
                      <td className="py-2.5 pr-3">{a.case_status ? <StatusPill status={a.case_status} label={d.status_labels[a.case_status]} /> : '—'}</td>
                      <td className="py-2.5 pr-3 text-xs">{a.assigned_to || <span className="text-brand-ink/40">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="flex items-start gap-1.5 text-[11px] text-brand-ink/45 mt-4">
            <IconInfoCircle size={13} className="shrink-0 mt-px" />
            Priority rules: psychologist emergency escalation and a wellness-check self-harm answer of “often” or “almost always” are Critical; “sometimes”, or waiting for urgent help, is High; an urgent session already with a psychologist is Moderate; your office chooses the priority of its own flags.
          </p>
        </section>

        {/* Analytics */}
        {d && (
          <section className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
            <h2 className="font-display text-base font-semibold">Risk analytics</h2>
            <p className="text-xs text-brand-ink/50 mt-0.5">Your barangay only · {fmtDay(d.range.from)} – {fmtDay(d.range.to)}</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
              {[
                ['Alerts in period', Object.values(d.analytics.alerts_by_priority).reduce((a, b) => a + b, 0)],
                ['Follow-ups recorded', d.analytics.follow_ups_completed],
                ['Referrals awaiting reply', d.analytics.pending_referrals],
                ['Cases resolved or closed', d.analytics.cases_resolved],
              ].map(([label, value]) => (
                <div key={label} className="rounded-xl bg-brand-bg/70 px-4 py-3"><p className="text-xs text-brand-ink/55">{label}</p><p className="font-display text-xl font-semibold tabular-nums mt-1">{value}</p></div>
              ))}
            </div>
            <div className="grid lg:grid-cols-3 gap-5 mt-5">
              <div className="lg:col-span-2">
                <p className="text-sm font-medium mb-2">Alerts over time by priority</p>
                <div className="h-56">
                  {d.analytics.alerts_over_time.every((b) => PRIORITY_ORDER.every((p) => !b[p])) ? (
                    <div className="h-full flex items-center justify-center rounded-xl border border-dashed border-brand-ink/15 text-sm text-brand-ink/50">No alerts in this period.</div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={d.analytics.alerts_over_time} margin={{ top: 4, right: 4, bottom: 0, left: -16 }}>
                        <CartesianGrid vertical={false} stroke="#E4EAE6" />
                        <XAxis dataKey="label" axisLine={false} tickLine={false} fontSize={11} tick={{ fill: 'rgba(28,36,32,0.6)' }} minTickGap={8} />
                        <YAxis axisLine={false} tickLine={false} fontSize={11} allowDecimals={false} width={36} tick={{ fill: 'rgba(28,36,32,0.5)' }} />
                        <Tooltip labelFormatter={(_, p) => p?.[0]?.payload?.range_label} />
                        <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11 }} />
                        {[...PRIORITY_ORDER].reverse().map((p, i) => (
                          <Bar key={p} dataKey={p} name={PRIORITY[p].label} stackId="a" fill={PRIORITY[p].color} stroke="#fff" strokeWidth={1} radius={i === 3 ? [4, 4, 0, 0] : 0} maxBarSize={36} />
                        ))}
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </div>
              <div>
                <p className="text-sm font-medium mb-2">Open cases by priority</p>
                <ul className="space-y-2.5">
                  {PRIORITY_ORDER.map((p) => {
                    const total = Object.values(d.analytics.open_by_priority).reduce((a, b) => a + b, 0) || 1;
                    const n = d.analytics.open_by_priority[p];
                    return (
                      <li key={p}>
                        <div className="flex justify-between text-xs"><span>{PRIORITY[p].label}</span><span className="tabular-nums text-brand-ink/60">{n}</span></div>
                        <div className="h-2 rounded-full bg-brand-bg mt-1 overflow-hidden"><div className="h-full rounded-full" style={{ width: `${(n / total) * 100}%`, background: PRIORITY[p].color }} /></div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          </section>
        )}
      </div>

      {openCaseId && <CaseModal key={openCaseId} caseId={openCaseId} onClose={closeCase} onChanged={refresh} />}
    </LguLayout>
  );
}

export default LguRiskAlerts;
