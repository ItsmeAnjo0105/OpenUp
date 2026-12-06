import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend,
} from 'recharts';
import {
  IconUsers, IconStethoscope, IconCreditCard, IconCoins, IconAlertTriangle, IconHeartbeat, IconRefresh,
  IconArrowRight, IconChecklist, IconBuildingBank, IconShieldLock, IconActivity, IconCircleCheck, IconCircleX,
  IconAlertCircle, IconCircleDashed, IconX, IconChartBar, IconClock, IconUserCheck, IconFileInvoice,
  IconDatabase, IconKey, IconRobot, IconMail, IconVideo, IconFolders, IconBell,
} from '@tabler/icons-react';
import AdminLayout from '../components/AdminLayout';
import AdminTopBar from '../components/AdminTopBar';
import { getJson } from '../utils/resourceApi';
import { confirmAction } from '../utils/confirm';
import { showToast } from '../utils/toast';
import AgeRiskAnalytics from '../components/AgeRiskAnalytics';

// Super Admin control center. Every number comes from /admin/overview,
// /admin/analytics, /admin/system-health and /admin/escalations (real records,
// admin-only on the server). Mental-health data is shown only as aggregates.
const send = (path, method, body) => getJson(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const fmtTime = (d) => new Date(d).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
const fmtWhen = (d) => new Date(d).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH')}`;
const card = 'bg-brand-surface rounded-2xl border border-brand-ink/[0.06] shadow-sm';
// Validated categorical order (residents, psychologists, LGU): passes CVD, contrast and lightness checks.
const ROLE_COLOR = { residents: '#1E8A63', psychologists: '#6A5FC1', lgu: '#C07A1C' };

function Section({ title, icon: Icon, action, children, className = '', id }) {
  return (
    <section id={id} className={`${card} p-5 ${className}`}>
      <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
        <h2 className="font-display text-lg font-semibold flex items-center gap-2">{Icon && <Icon size={19} className="text-brand-primary" />}{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
const Loading = ({ rows = 3 }) => <div className="space-y-2" aria-busy="true">{Array.from({ length: rows }, (_, i) => <div key={i} className="h-9 rounded-xl bg-brand-ink/[0.05] animate-pulse" />)}</div>;
const Empty = ({ children }) => <p className="text-sm text-brand-ink/50 py-2">{children}</p>;
const ErrorLine = ({ children }) => <p className="text-sm text-red-600 py-2">{children}</p>;

// ---------------- KPI group cards ----------------
function StatGroup({ icon: Icon, tint, title, primary, primaryLabel, to, rows }) {
  return (
    <div className={`${card} p-5 flex flex-col transition-shadow hover:shadow-md`}>
      <div className="flex items-center gap-2.5">
        <span className={`w-9 h-9 rounded-xl flex items-center justify-center ${tint}`}><Icon size={18} /></span>
        <p className="text-sm font-semibold text-brand-ink/75">{title}</p>
      </div>
      <Link to={to} className="mt-3 group w-fit">
        <span className="text-3xl font-semibold tabular-nums group-hover:text-brand-primary transition-colors">{primary}</span>
        <span className="text-xs text-brand-ink/50 ml-1.5">{primaryLabel}</span>
      </Link>
      <ul className="mt-3 pt-3 border-t border-brand-ink/[0.06] space-y-0.5">
        {rows.map((r) => (
          <li key={r.label}>
            <Link to={r.to} className="flex items-center justify-between text-[13px] rounded-lg px-2 py-1 -mx-2 hover:bg-brand-primary/5 transition-colors">
              <span className="text-brand-ink/60">{r.label}</span>
              <span className={`font-semibold tabular-nums ${r.alert && r.value > 0 ? 'text-amber-700' : 'text-brand-ink/80'}`}>{r.value}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------- System health ----------------
const HEALTH = {
  operational: ['Operational', IconCircleCheck, 'text-emerald-700', 'bg-emerald-50'],
  needs_attention: ['Needs attention', IconAlertCircle, 'text-amber-700', 'bg-amber-50'],
  not_configured: ['Not configured', IconCircleDashed, 'text-brand-ink/55', 'bg-brand-ink/5'],
  unavailable: ['Unavailable', IconCircleX, 'text-red-700', 'bg-red-50'],
  monitoring_unavailable: ['Monitoring unavailable', IconCircleDashed, 'text-sky-700', 'bg-sky-50'],
};
const SERVICE_ICON = { database: IconDatabase, auth: IconKey, ai: IconRobot, email: IconMail, payments: IconCreditCard, video: IconVideo, storage: IconFolders, notifications: IconBell };

function SystemHealth() {
  const [h, setH] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const apply = (r) => { if (r.error) setError(r.error); else { setError(''); setH(r.data); } };
  const load = async () => {
    setBusy(true);
    const r = await send('/admin/system-health?refresh=1', 'GET');
    setBusy(false);
    apply(r);
  };
  useEffect(() => { send('/admin/system-health', 'GET').then(apply); }, []);
  const up = (s) => { const hr = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); return hr ? `${hr}h ${m}m` : `${m}m`; };
  return (
    <Section title="System health" icon={IconHeartbeat} action={
      <button type="button" onClick={load} disabled={busy} className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/15 hover:bg-brand-primary/5 hover:border-brand-primary/40 disabled:opacity-60 transition-colors">
        <IconRefresh size={14} className={busy ? 'animate-spin' : ''} /> {busy ? 'Checking…' : 'Check now'}
      </button>
    }>
      {error && <ErrorLine>{error}</ErrorLine>}
      {!h && !error && <Loading rows={6} />}
      {h && (
        <>
          <ul className="divide-y divide-brand-ink/[0.06]">
            {(h.services || []).map((s) => {
              const [label, Icon, txt, bg] = HEALTH[s.status] || HEALTH.monitoring_unavailable;
              const SIcon = SERVICE_ICON[s.key] || IconActivity;
              return (
                <li key={s.key} className="py-2.5 flex items-start gap-3">
                  <span className="w-8 h-8 rounded-lg bg-brand-bg text-brand-ink/60 flex items-center justify-center shrink-0"><SIcon size={16} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <p className="text-sm font-medium">{s.label}</p>
                      <span className={`inline-flex items-center gap-1 text-[11px] font-semibold rounded-full px-2 py-0.5 ${txt} ${bg}`}><Icon size={13} /> {label}</span>
                    </div>
                    {s.status !== 'operational' && <p className="text-xs text-brand-ink/55 mt-0.5 leading-relaxed">{s.detail}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="mt-3 pt-3 border-t border-brand-ink/[0.06] text-xs text-brand-ink/55 flex flex-wrap gap-x-4 gap-y-1">
            <span>Care Credit ledger: {h.care_credit_ledger?.reconciled == null ? 'unavailable' : h.care_credit_ledger.reconciled ? <b className="text-emerald-700">Reconciled</b> : <b className="text-red-700">{h.care_credit_ledger.orphaned_used_credits} unmatched</b>}</span>
            <span>Server process up {up(h.process_uptime_seconds)}</span>
            <span>Checked {fmtTime(h.checked_at)}{h.cached ? ' (cached)' : ''}</span>
          </div>
        </>
      )}
    </Section>
  );
}

// ---------------- Emergency escalations ----------------
const ESC_STATUS = { new: ['New', 'bg-rose-100 text-rose-800'], under_review: ['Under review', 'bg-amber-100 text-amber-800'], assigned: ['Assigned', 'bg-sky-100 text-sky-800'], resolved: ['Resolved', 'bg-emerald-100 text-emerald-800'] };
const ESC_PRIORITY = { critical: ['Critical', 'text-rose-700'], high: ['High', 'text-amber-700'], moderate: ['Moderate', 'text-brand-ink/60'] };

function Row({ k, v }) {
  return <div className="flex justify-between gap-3 py-1.5 text-sm"><dt className="text-brand-ink/55">{k}</dt><dd className="font-medium text-right">{v ?? '—'}</dd></div>;
}

function EscalationDetail({ id, onClose, onSaved }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null);
  useEffect(() => {
    send(`/admin/escalations/${id}`, 'GET').then((r) => {
      if (r.error) setError(r.error);
      else { setD(r.data); setForm({ status: r.data.status, priority: r.data.priority, admin_note: r.data.admin_note || '' }); }
    });
  }, [id]);
  const save = () => confirmAction({
    title: 'Update Escalation',
    message: form.status === 'resolved' ? 'Marking it resolved closes it on the dashboard and notifies the psychologist who raised it.' : 'The escalation will be updated for all Super Admins.',
    details: [{ label: 'Case', value: d.case_id }, { label: 'Status', value: ESC_STATUS[form.status][0] }, { label: 'Priority', value: ESC_PRIORITY[form.priority][0] }],
    question: 'Are you sure you want to save these changes?',
    cancelLabel: 'Go Back', confirmLabel: 'Yes, Save', tone: form.status === 'resolved' ? 'important' : 'neutral',
    onConfirm: async () => {
      const r = await send(`/admin/escalations/${id}`, 'PATCH', form);
      if (r.error) return { error: r.error };
      showToast('Escalation updated.'); onSaved();
      return undefined;
    },
  });
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-start sm:items-center justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div role="dialog" aria-modal="true" className="bg-brand-surface rounded-2xl shadow-xl w-full max-w-lg my-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 pt-5 pb-3 border-b border-brand-ink/[0.06]">
          <p className="font-display text-lg font-semibold flex items-center gap-2"><IconAlertTriangle size={19} className="text-rose-600" /> {d?.case_id || 'Escalation'}</p>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 rounded-full text-brand-ink/40 hover:text-brand-ink/70 hover:bg-brand-ink/5"><IconX size={18} /></button>
        </div>
        <div className="px-6 py-5 max-h-[75vh] overflow-y-auto">
          {error && <ErrorLine>{error}</ErrorLine>}
          {!d && !error && <Loading rows={5} />}
          {d && (
            <>
              <p className="flex gap-2 text-xs text-brand-ink/55 bg-brand-bg rounded-xl px-3 py-2 mb-4"><IconShieldLock size={15} className="shrink-0 mt-px" /> Confidential. Opening this case is recorded in the audit log. Journals, assessments, AI chats and session notes are not shown here.</p>
              <dl className="divide-y divide-brand-ink/[0.06]">
                <Row k="Raised" v={fmtWhen(d.created_at)} />
                <Row k="Resident" v={d.resident?.name} />
                <Row k="Resident email" v={d.resident?.email} />
                <Row k="Barangay" v={d.resident?.barangay} />
                <Row k="Psychologist" v={d.psychologist ? `${d.psychologist.name} (${d.psychologist.email})` : null} />
                <Row k="Session" v={d.session?.schedule ? fmtWhen(d.session.schedule) : null} />
                <Row k="Barangay case" v={d.barangay_case ? `#${d.barangay_case.case_id} · ${d.barangay_case.status.replace('_', ' ')}${d.barangay_case.assigned ? ' · assigned' : ''}` : 'None open'} />
              </dl>
              {d.escalation_note && <div className="mt-3 rounded-xl bg-rose-50 border border-rose-100 px-3 py-2 text-sm text-rose-900"><p className="text-xs font-semibold mb-0.5">Psychologist's safety note</p>{d.escalation_note}</div>}
              {!d.tracking_available ? (
                <p className="mt-4 text-sm text-amber-800 bg-amber-50 rounded-xl px-3 py-2">Status tracking turns on after running <b>db/admin_dashboard.sql</b>.</p>
              ) : (
                <div className="mt-5 space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <label className="text-xs font-medium text-brand-ink/60">Status
                      <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className="mt-1 w-full rounded-lg border border-brand-ink/15 px-3 py-2 text-sm bg-white">
                        {Object.entries(ESC_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
                      </select>
                    </label>
                    <label className="text-xs font-medium text-brand-ink/60">Priority
                      <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className="mt-1 w-full rounded-lg border border-brand-ink/15 px-3 py-2 text-sm bg-white">
                        {Object.entries(ESC_PRIORITY).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
                      </select>
                    </label>
                  </div>
                  <label className="block text-xs font-medium text-brand-ink/60">Response note (admins only)
                    <textarea value={form.admin_note} onChange={(e) => setForm({ ...form, admin_note: e.target.value })} rows={3} maxLength={2000} className="mt-1 w-full rounded-lg border border-brand-ink/15 px-3 py-2 text-sm" placeholder="e.g. Called the barangay health office; resident is safe and following up with the psychologist." />
                  </label>
                  <button type="button" onClick={save} className="w-full text-sm font-medium py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark transition-colors">Save changes</button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Escalations({ onChanged }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('open');
  const [priority, setPriority] = useState('');
  const [open, setOpen] = useState(null);
  const load = useCallback(() => send('/admin/escalations', 'GET').then((r) => (r.error ? setError(r.error) : (setError(''), setRows(r.data)))), []);
  useEffect(() => { load(); }, [load]);
  const visible = (rows || []).filter((e) => (status === 'open' ? e.status !== 'resolved' : !status || e.status === status) && (!priority || e.priority === priority));
  const urgent = (rows || []).some((e) => e.status !== 'resolved');
  return (
    <section id="escalations" className={`rounded-2xl border p-5 ${urgent ? 'bg-rose-50/40 border-rose-200' : `${card}`}`}>
      <div className="flex items-start justify-between gap-3 flex-wrap mb-3">
        <div>
          <h2 className="font-display text-lg font-semibold flex items-center gap-2"><IconAlertTriangle size={19} className="text-rose-600" /> Emergency escalations</h2>
          <p className="text-xs text-brand-ink/55 mt-0.5">Raised by a psychologist during a live session. A low mood check-in alone is never treated as an emergency.</p>
        </div>
        <div className="flex gap-2">
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status" className="rounded-full border border-brand-ink/15 bg-white px-3 py-1.5 text-xs">
            <option value="open">Open</option>
            {Object.entries(ESC_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
            <option value="">All</option>
          </select>
          <select value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Filter by priority" className="rounded-full border border-brand-ink/15 bg-white px-3 py-1.5 text-xs">
            <option value="">Any priority</option>
            {Object.entries(ESC_PRIORITY).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
      </div>
      {error && <ErrorLine>{error}</ErrorLine>}
      {!rows && !error && <Loading rows={2} />}
      {rows && visible.length === 0 && <Empty>{status === 'open' ? 'No open escalations right now.' : 'No escalations match these filters.'}</Empty>}
      <ul className="space-y-2">
        {visible.map((e) => (
          <li key={e.escalation_id}>
            <button type="button" onClick={() => setOpen(e.escalation_id)} className="w-full text-left bg-white rounded-xl border border-brand-ink/[0.08] px-4 py-3 flex items-center gap-3 flex-wrap hover:border-rose-300 hover:shadow-sm transition-all">
              <span className="font-mono text-xs font-semibold text-brand-ink/70">{e.case_id}</span>
              <span className={`text-[11px] font-semibold rounded-full px-2 py-0.5 ${ESC_STATUS[e.status]?.[1]}`}>{ESC_STATUS[e.status]?.[0]}</span>
              <span className={`text-[11px] font-semibold ${ESC_PRIORITY[e.priority]?.[1]}`}>● {ESC_PRIORITY[e.priority]?.[0]}</span>
              <span className="text-sm text-brand-ink/75 min-w-0 truncate">with {e.psychologist || 'a psychologist'}{e.barangay ? ` · ${e.barangay}` : ''}</span>
              <span className="ml-auto text-xs text-brand-ink/50">{fmtWhen(e.created_at)}</span>
              <span className="text-xs font-medium text-brand-primary inline-flex items-center gap-0.5">View details <IconArrowRight size={13} /></span>
            </button>
          </li>
        ))}
      </ul>
      {open && <EscalationDetail id={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); load(); onChanged?.(); }} />}
    </section>
  );
}

// ---------------- Analytics ----------------
function tickLabel(key, granularity) {
  if (granularity === 'month') return new Date(`${key}-01T00:00:00Z`).toLocaleDateString('en-PH', { month: 'short', timeZone: 'UTC' });
  return new Date(`${key}T00:00:00Z`).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}
const USAGE_METRICS = [
  ['active_residents', 'Residents checking in'], ['mood_checkins', 'Mood check-ins'], ['bookings', 'Appointments booked'],
  ['journals', 'Voice journal entries'], ['testimonials', 'Testimonials posted'], ['resource_saves', 'Resources saved'],
];

function Analytics() {
  const [range, setRange] = useState('30d');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [metric, setMetric] = useState('active_residents');
  useEffect(() => {
    let alive = true;
    send(`/admin/analytics?range=${range}`, 'GET').then((r) => { if (alive) { if (r.error) setError(r.error); else { setError(''); setData(r.data); } } });
    return () => { alive = false; };
  }, [range]);
  const rows = useMemo(() => (data?.series || []).map((s) => ({ ...s, label: tickLabel(s.key, data.granularity) })), [data]);
  const totals = useMemo(() => rows.reduce((t, r) => ({ residents: t.residents + r.residents, psychologists: t.psychologists + r.psychologists, lgu: t.lgu + r.lgu }), { residents: 0, psychologists: 0, lgu: 0 }), [rows]);
  const metricLabel = USAGE_METRICS.find(([k]) => k === metric)?.[1];
  const appt = data?.appointments;
  const apptRows = appt ? [['Pending requests', appt.pending, '#94A3B8'], ['Awaiting payment', appt.awaiting_payment, '#C07A1C'], ['Confirmed', appt.confirmed, '#1E8A63'], ['Completed', appt.completed, '#2F5D50'], ['Cancelled / declined', appt.cancelled, '#C8664A']] : [];
  const apptMax = Math.max(1, ...apptRows.map((r) => r[1]));
  const sub = data?.subscriptions;
  const tip = { contentStyle: { borderRadius: 12, border: '1px solid rgba(28,36,32,0.1)', fontSize: 12 }, cursor: { fill: 'rgba(47,93,80,0.06)' } };

  return (
    <Section title="Platform analytics" icon={IconChartBar} action={
      <div className="inline-flex rounded-full bg-brand-bg p-1" role="tablist" aria-label="Date range">
        {[['7d', '7 days'], ['30d', '30 days'], ['12m', '12 months']].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={range === k} onClick={() => setRange(k)} className={`text-xs font-medium px-3 py-1.5 rounded-full transition-colors ${range === k ? 'bg-white shadow-sm text-brand-ink' : 'text-brand-ink/55 hover:text-brand-ink'}`}>{l}</button>
        ))}
      </div>
    }>
      {error && <ErrorLine>{error}</ErrorLine>}
      {!data && !error && <Loading rows={6} />}
      {data && (
        <div className="grid gap-6 xl:grid-cols-2">
          <div>
            <p className="text-sm font-semibold">New registrations</p>
            <p className="text-xs text-brand-ink/50">{totals.residents} residents · {totals.psychologists} psychologists · {totals.lgu} LGU accounts</p>
            <div className="h-56 mt-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={rows} margin={{ top: 8, right: 4, left: -24, bottom: 0 }} barCategoryGap="22%">
                  <CartesianGrid vertical={false} stroke="#1C24200F" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} interval="preserveStartEnd" minTickGap={14} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={11} />
                  <Tooltip {...tip} />
                  <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="residents" name="Residents" stackId="r" fill={ROLE_COLOR.residents} stroke="#fff" strokeWidth={1} />
                  <Bar dataKey="psychologists" name="Psychologists" stackId="r" fill={ROLE_COLOR.psychologists} stroke="#fff" strokeWidth={1} />
                  <Bar dataKey="lgu" name="LGU accounts" stackId="r" fill={ROLE_COLOR.lgu} stroke="#fff" strokeWidth={1} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <p className="text-sm font-semibold">Platform usage</p>
              <select value={metric} onChange={(e) => setMetric(e.target.value)} aria-label="Usage metric" className="rounded-full border border-brand-ink/15 bg-white px-3 py-1 text-xs">
                {USAGE_METRICS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </div>
            <p className="text-xs text-brand-ink/50">{metricLabel} per {data.granularity === 'month' ? 'month' : 'day'} · total {rows.reduce((s, r) => s + r[metric], 0)} (aggregate counts only)</p>
            <div className="h-56 mt-2">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={rows} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="#1C24200F" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} fontSize={11} interval="preserveStartEnd" minTickGap={14} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={11} />
                  <Tooltip {...tip} cursor={{ stroke: '#2F5D5040' }} />
                  <Line type="monotone" dataKey={metric} name={metricLabel} stroke="#2F5D50" strokeWidth={2} dot={{ r: 2.5 }} activeDot={{ r: 5 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
          <div>
            <p className="text-sm font-semibold">Appointments booked in this period</p>
            <ul className="mt-3 space-y-2.5">
              {apptRows.map(([l, v, c]) => (
                <li key={l} className="grid grid-cols-[9.5rem_1fr_2rem] items-center gap-3 text-[13px]">
                  <span className="text-brand-ink/65">{l}</span>
                  <span className="h-2.5 rounded-full bg-brand-ink/[0.05] overflow-hidden"><span className="block h-full rounded-full" style={{ width: `${(v / apptMax) * 100}%`, background: c }} /></span>
                  <span className="font-semibold tabular-nums text-right">{v}</span>
                </li>
              ))}
            </ul>
            <Link to="/admin/appointments" className="inline-flex items-center gap-1 text-xs font-medium text-brand-primary mt-3 hover:underline">Open appointments <IconArrowRight size={13} /></Link>
          </div>
          <div>
            <p className="text-sm font-semibold">Barangay subscriptions</p>
            <div className="grid grid-cols-3 gap-2 mt-3">
              {[['Active', sub.active, 'text-emerald-700'], ['Expiring ≤30 days', sub.expiring, 'text-amber-700'], ['Expired', sub.expired, 'text-red-700'], ['Cancelled', sub.cancelled, 'text-brand-ink/60'], ['Renewal requests', sub.renewal_requests, 'text-brand-ink/80'], ['New plan requests', sub.new_requests, 'text-brand-ink/80']].map(([l, v, c]) => (
                <Link key={l} to="/admin/subscriptions" className="rounded-xl bg-brand-bg px-3 py-2.5 hover:bg-brand-primary/10 transition-colors">
                  <p className={`text-xl font-semibold tabular-nums ${c}`}>{v}</p>
                  <p className="text-[11px] text-brand-ink/55 leading-tight">{l}</p>
                </Link>
              ))}
            </div>
            <p className="text-[11px] text-brand-ink/45 mt-2">Requests are counted within the selected period; plan statuses are current.</p>
          </div>
        </div>
      )}
    </Section>
  );
}

// ---------------- Page ----------------
const ROLE_BADGE = { resident: 'bg-emerald-50 text-emerald-800', psychologist: 'bg-violet-50 text-violet-800', lgu: 'bg-amber-50 text-amber-800', admin: 'bg-brand-ink/5 text-brand-ink/70' };
// Plain-language labels for audit-log actions (the raw action stays in the tooltip).
function describeEvent(e) {
  const [method, path = ''] = e.action.split(' ');
  if (e.action === 'POST /auth/login') return 'Failed sign-in attempt';
  if (method.startsWith('identity_lookup')) return 'Testimonial author identity revealed';
  if (e.status_code === 403) return `Access refused: ${path.replace(/^\//, '').split('/').slice(0, 2).join(' ')}`;
  if (path === '/admin/escalations/:id') return method === 'GET' ? 'Opened an emergency escalation' : 'Updated an emergency escalation';
  if (path === '/privacy/me/export') return 'Personal data exported';
  const area = path.replace(/^\/(admin\/)?/, '').split('/')[0].replace(/-/g, ' ');
  const verb = { POST: 'Created / acted on', PATCH: 'Updated', PUT: 'Updated', DELETE: 'Removed', GET: 'Viewed' }[method] || method;
  return `${verb} ${area || 'record'}`;
}

const SEVERITY = { critical: 'border-l-rose-500', high: 'border-l-amber-500', medium: 'border-l-sky-500' };

function AdminHome() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fetchOverview = useCallback(() => send('/admin/overview', 'GET').then((r) => { if (r.error) setError(r.error); else { setError(''); setData(r.data); } }), []);
  const load = useCallback(async () => { setBusy(true); await fetchOverview(); setBusy(false); }, [fetchOverview]);
  // First load plus a quiet refresh every minute.
  useEffect(() => { fetchOverview(); const t = setInterval(fetchOverview, 60000); return () => clearInterval(t); }, [fetchOverview]);

  const o = data?.overview;
  const attention = (data?.attention || []).filter((a) => a.count > 0);
  const go = (link) => (link.startsWith('#') ? document.getElementById(link.slice(1))?.scrollIntoView({ behavior: 'smooth', block: 'start' }) : navigate(link));
  const today = new Date().toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

  return (
    <AdminLayout>
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="font-display text-2xl font-semibold">Welcome, Super Admin</h1>
          <p className="text-brand-ink/60 text-sm">Here's an overview of your OpenUp platform.</p>
          <p className="text-xs text-brand-ink/45 mt-1 flex items-center gap-1.5 flex-wrap">
            <IconClock size={13} /> {today}
            {data && <> · Updated {fmtTime(data.generated_at)}</>}
            <button type="button" onClick={load} disabled={busy} className="inline-flex items-center gap-1 text-brand-primary hover:underline disabled:opacity-50 ml-1"><IconRefresh size={12} className={busy ? 'animate-spin' : ''} /> Refresh</button>
          </p>
        </div>
        <AdminTopBar />
      </div>

      <nav aria-label="Quick actions" className="flex flex-wrap gap-2 mt-5">
        {[
          ['Review pending verifications', '/admin/psychologists?tab=verification&status=pending', IconUserCheck],
          ['Manage LGU accounts', '/admin/lgu-accounts', IconBuildingBank],
          ['Manage subscriptions', '/admin/subscriptions', IconCreditCard],
          ['Review subscription & funding requests', '/admin/subscriptions?requests=pending', IconFileInvoice],
          ['View security logs', '/admin/privacy?tab=audit', IconShieldLock],
        ].map(([l, to, Icon]) => (
          <Link key={l} to={to} className="inline-flex items-center gap-1.5 text-xs font-medium px-3.5 py-2 rounded-full bg-brand-surface border border-brand-ink/10 text-brand-ink/75 hover:border-brand-primary/40 hover:bg-brand-primary/5 hover:text-brand-primary transition-colors">
            <Icon size={15} /> {l}
          </Link>
        ))}
      </nav>

      {error && <ErrorLine>{error}</ErrorLine>}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 mt-5">
        {!o ? [0, 1, 2, 3].map((i) => <div key={i} className={`${card} p-5 h-56 animate-pulse`} />) : (
          <>
            <StatGroup icon={IconUsers} tint="bg-sky-100 text-sky-700" title="Users & accounts" primary={o.users.residents + o.users.psychologists + o.users.lgu} primaryLabel={`total · +${o.users.new_7d} this week`} to="/admin/residents" rows={[
              { label: 'Residents', value: o.users.residents, to: '/admin/residents' },
              { label: 'Psychologists', value: o.users.psychologists, to: '/admin/psychologists' },
              { label: 'LGU / barangay accounts', value: o.users.lgu, to: '/admin/lgu-accounts' },
              { label: 'Active accounts', value: o.users.active, to: '/admin/residents?status=active' },
              { label: 'Suspended accounts', value: o.users.suspended, to: '/admin/residents?status=suspended', alert: true },
            ]} />
            <StatGroup icon={IconStethoscope} tint="bg-violet-100 text-violet-700" title="Verification" primary={o.verification.pending} primaryLabel="awaiting review" to="/admin/psychologists?tab=verification&status=pending" rows={[
              { label: 'Approved psychologists', value: o.verification.approved, to: '/admin/psychologists?tab=verification&status=approved' },
              { label: 'Info requested', value: o.verification.info_requested, to: '/admin/psychologists?tab=verification&status=info_requested' },
              { label: 'Denied applications', value: o.verification.denied, to: '/admin/psychologists?tab=verification&status=denied' },
              { label: 'Credential updates', value: o.verification.credential_updates, to: '/admin/psychologists?tab=verification&status=approved', alert: true },
            ]} />
            <StatGroup icon={IconCreditCard} tint="bg-emerald-100 text-emerald-700" title="Subscriptions" primary={o.subscriptions.active} primaryLabel={`active of ${o.subscriptions.barangays} barangays`} to="/admin/subscriptions" rows={[
              { label: 'Expiring within 30 days', value: o.subscriptions.expiring_30d, to: '/admin/subscriptions', alert: true },
              { label: 'Expired', value: o.subscriptions.expired, to: '/admin/subscriptions' },
              { label: 'Pending requests', value: o.subscriptions.requests_pending, to: '/admin/subscriptions?requests=pending', alert: true },
              { label: 'Payments to verify', value: o.subscriptions.payments_to_verify, to: '/admin/subscriptions?requests=all', alert: true },
            ]} />
            <StatGroup icon={IconCoins} tint="bg-amber-100 text-amber-700" title="Financial overview" primary={peso(o.finance.payments_paid_total)} primaryLabel="session payments received" to="/admin/appointments" rows={[
              { label: 'Funding requests (all time)', value: o.finance.requests_total, to: '/admin/subscriptions?requests=all' },
              { label: 'Pending · approved', value: `${o.finance.requests_pending} · ${o.finance.requests_approved}`, to: '/admin/subscriptions?requests=all' },
              { label: 'Care Credits issued (used)', value: `${o.finance.care_credits_issued} (${o.finance.care_credits_used})`, to: '/admin/subscriptions' },
              { label: 'Payments pending', value: o.finance.payments.pending || 0, to: '/admin/appointments' },
            ]} />
          </>
        )}
      </div>

      <div className="mt-6">
        <AgeRiskAnalytics endpoint="/admin/age-analytics" scope="city" exportable title="Citywide Age & Mental Health Risk Demographics" orgOf={() => 'Cebu City — all barangays'} />
      </div>

      <div className="grid gap-5 mt-5 xl:grid-cols-[minmax(0,1fr)_380px] items-start">
        <div className="space-y-5 min-w-0">
          <Section title="Needs your attention" icon={IconChecklist}>
            {!data && !error && <Loading rows={3} />}
            {data && attention.length === 0 && (
              <p className="flex items-center gap-2 text-sm text-emerald-800 bg-emerald-50 rounded-xl px-4 py-3"><IconCircleCheck size={18} /> You're all caught up. Nothing needs action right now.</p>
            )}
            <ul className="grid gap-2 sm:grid-cols-2">
              {attention.map((a) => (
                <li key={a.key}>
                  <button type="button" onClick={() => go(a.link)} className={`w-full text-left flex items-center gap-3 rounded-xl border border-brand-ink/[0.08] border-l-4 ${SEVERITY[a.severity]} bg-white px-4 py-3 hover:shadow-sm hover:border-brand-primary/30 transition-all`}>
                    <span className="text-2xl font-semibold tabular-nums w-9">{a.count}</span>
                    <span className="text-sm text-brand-ink/75 flex-1">{a.label}</span>
                    <IconArrowRight size={16} className="text-brand-ink/35" />
                  </button>
                </li>
              ))}
            </ul>
          </Section>
          <Escalations onChanged={load} />
          <Section title="Platform activity" icon={IconActivity} action={<span className="text-xs text-brand-ink/45">Last 30 days</span>}>
            {!data && !error && <Loading rows={6} />}
            {data && data.activity.length === 0 && <Empty>No platform activity in the last 30 days.</Empty>}
            <ul className="divide-y divide-brand-ink/[0.06]">
              {(data?.activity || []).slice(0, 12).map((a, i) => (
                <li key={i}>
                  <button type="button" onClick={() => go(a.link)} className="w-full text-left py-2.5 flex items-center gap-3 flex-wrap hover:bg-brand-primary/[0.03] rounded-lg px-2 -mx-2 transition-colors">
                    <span className={`text-[10px] font-semibold uppercase tracking-wide rounded-full px-2 py-0.5 ${ROLE_BADGE[a.role] || ROLE_BADGE.admin}`}>{a.role}</span>
                    <span className="text-sm text-brand-ink/80 flex-1 min-w-[12rem]">{a.description}</span>
                    <span className="text-[11px] text-brand-ink/45 capitalize">{String(a.status).replace(/_/g, ' ')}</span>
                    <span className="text-[11px] text-brand-ink/45 w-28 text-right">{fmtWhen(a.at)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-brand-ink/40 mt-2">Residents are never named here, and no mental-health details are shown.</p>
          </Section>
        </div>
        <div className="space-y-5 min-w-0">
          <SystemHealth />
          <Section title="Security & privacy" icon={IconShieldLock} action={<Link to="/admin/privacy?tab=audit" className="text-xs font-medium text-brand-primary hover:underline inline-flex items-center gap-1">Audit logs <IconArrowRight size={13} /></Link>}>
            {!data && !error && <Loading rows={5} />}
            {data && !data.security.monitoring && <ErrorLine>Monitoring unavailable: the audit log could not be read.</ErrorLine>}
            {data?.security.monitoring && (
              <>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    ['Failed sign-ins (24h)', data.security.failed_logins_24h, data.security.failed_logins_24h >= 10],
                    ['Refused access (7d)', data.security.refused_access_7d, false],
                    ['Admin actions (7d)', data.security.admin_actions_7d, false],
                    ['Account status changes (7d)', data.security.account_changes_7d, false],
                    ['Identity lookups (7d)', data.security.identity_lookups_7d, false],
                    ['Data exports (7d)', data.security.data_exports_7d, false],
                  ].map(([l, v, warn]) => (
                    <Link key={l} to="/admin/privacy?tab=audit" className={`rounded-xl px-3 py-2.5 transition-colors ${warn ? 'bg-amber-50 hover:bg-amber-100' : 'bg-brand-bg hover:bg-brand-primary/10'}`}>
                      <p className={`text-lg font-semibold tabular-nums ${warn ? 'text-amber-800' : ''}`}>{v}</p>
                      <p className="text-[11px] text-brand-ink/55 leading-tight">{l}</p>
                    </Link>
                  ))}
                </div>
                <p className="text-xs font-semibold text-brand-ink/60 mt-4 mb-1.5">Recent security events</p>
                <ul className="space-y-1">
                  {data.security.recent.length === 0 && <Empty>No recent security events.</Empty>}
                  {data.security.recent.map((e, i) => (
                    <li key={i} className="text-xs flex items-start gap-2 py-1">
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 mt-1.5 ${e.outcome === 'failure' ? 'bg-rose-500' : 'bg-emerald-500'}`} />
                      <span className="min-w-0">
                        <span className="block text-brand-ink/80" title={e.action}>{describeEvent(e)}</span>
                        <span className="block text-[11px] text-brand-ink/45"><span className="capitalize">{e.role}</span> · {fmtWhen(e.at)}{e.outcome === 'failure' ? ' · failed' : ''}</span>
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="text-[11px] text-brand-ink/40 mt-3">Passwords and sign-in tokens are never logged.</p>
              </>
            )}
          </Section>
        </div>
      </div>

      <div className="mt-5 mb-6"><Analytics /></div>

    </AdminLayout>
  );
}

export default AdminHome;
