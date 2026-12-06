import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import {
  IconReportMoney, IconDownload, IconWallet, IconCircleCheck, IconCalendarEvent, IconHourglass,
  IconSearch, IconChevronLeft, IconChevronRight, IconX, IconFileTypeCsv, IconFileTypePdf, IconInfoCircle, IconRefresh,
} from '@tabler/icons-react';
import PsychologistLayout from '../components/PsychologistLayout';
import PsychologistTopBar from '../components/PsychologistTopBar';
import { API_URL, authHeader, getStoredUser } from '../config';
import { playHover, playClick } from '../utils/sound';
import { exportReport } from '../utils/reportExport';
import { showToast } from '../utils/toast';
import AgeRiskAnalytics from '../components/AgeRiskAnalytics';
import { FIN_LABEL, EXPORT_KINDS, peso, buildReport, downloadCsv, openPdf } from '../utils/psychReportExport';

// Everything on this page comes from /psychologists/me/reports for the chosen
// date range: the cards, the chart, the table and every export use the same rows.

const C_EARNED = '#1E8A63';
const C_PAID = '#6A5FC1';
const C_PENDING = '#C07A1C';
const PAGE_SIZE = 10;

const PRESETS = [
  { key: 'month', label: 'This month', months: 1 },
  { key: '3m', label: 'Last 3 months', months: 3 },
  { key: '6m', label: 'Last 6 months', months: 6 },
  { key: '12m', label: 'Last 12 months', months: 12 },
  { key: 'custom', label: 'Custom' },
];
const STATUS_TABS = [
  { key: 'all', label: 'All sessions' },
  { key: 'completed', label: 'Completed' },
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'pending', label: 'Pending' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'rescheduled', label: 'Rescheduled' },
];
const STATUS_STYLE = {
  completed: 'bg-emerald-100 text-emerald-800',
  confirmed: 'bg-sky-100 text-sky-800',
  pending: 'bg-amber-100 text-amber-800',
  cancelled: 'bg-brand-ink/5 text-brand-ink/55',
};
const FIN_STYLE = {
  pending_payment: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
  paid: 'bg-violet-50 text-violet-800 ring-1 ring-violet-200',
  pending_payout: 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200',
  released: 'bg-emerald-600 text-white',
  refunded: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
  cancelled: 'bg-brand-ink/5 text-brand-ink/50',
  none: 'text-brand-ink/40',
};
const FIN_HINT = {
  pending_payment: 'The resident has not paid yet. Not counted as earnings.',
  paid: 'Paid by the resident. Counts as earnings once the session is marked completed.',
  pending_payout: 'Earned: paid and completed. Waiting to be released to you.',
  refunded: 'Returned to the resident. Not counted as earnings.',
  cancelled: 'Payment was cancelled. Not counted as earnings.',
  none: 'No payment has been created for this request yet.',
};

const phToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
function presetRange(months) {
  const today = phToday();
  const [y, m] = today.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - months, 1));
  return { from: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`, to: today };
}
const fmtDate = (d) => new Date(d).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric' });
const fmtTime = (d) => new Date(d).toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });
const bucketLabel = (key, granularity, long = false) => (granularity === 'day'
  ? new Date(`${key}T12:00:00+08:00`).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', ...(long ? { year: 'numeric' } : {}) })
  : new Date(`${key}-15T12:00:00+08:00`).toLocaleDateString('en-PH', { month: long ? 'long' : 'short', year: long ? 'numeric' : '2-digit' }));
const compactPeso = (v) => (v >= 1000 ? `₱${(v / 1000).toFixed(v >= 10000 ? 0 : 1)}k` : `₱${v}`);

function SummaryCard({ icon, tint, label, value, caption, onClick, active }) {
  return (
    <button
      type="button" onClick={onClick} onMouseEnter={playHover}
      className={`flex flex-col justify-start text-left bg-brand-surface rounded-2xl shadow-sm p-5 transition hover:shadow-md hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-brand-primary ${active ? 'ring-2 ring-brand-primary/40' : ''}`}
    >
      <div className="flex items-center justify-between">
        <span className={`w-9 h-9 rounded-full flex items-center justify-center ${tint}`}>{icon}</span>
        <span className="hidden sm:inline text-[11px] text-brand-ink/40">View records →</span>
      </div>
      <p className="text-xs text-brand-ink/55 mt-3">{label}</p>
      <p className="text-2xl font-semibold mt-0.5 tabular-nums">{value}</p>
      {caption && <p className="text-[11px] text-brand-ink/50 mt-1 leading-snug">{caption}</p>}
    </button>
  );
}

function EarningsTooltip({ active, payload, granularity }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  const total = row.earned + row.paid_awaiting + row.pending_payment;
  return (
    <div className="bg-white rounded-xl shadow-lg ring-1 ring-black/5 px-3.5 py-2.5 text-xs min-w-48">
      <p className="font-semibold text-brand-ink mb-1.5">{bucketLabel(row.key, granularity, true)}</p>
      {[['Earned (net)', row.earned, C_EARNED], ['Paid – awaiting session', row.paid_awaiting, C_PAID], ['Pending payment', row.pending_payment, C_PENDING]].map(([l, v, c]) => (
        <p key={l} className="flex items-center justify-between gap-4 py-0.5">
          <span className="flex items-center gap-1.5 text-brand-ink/70"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: c }} />{l}</span>
          <span className="font-medium text-brand-ink tabular-nums">{peso(v)}</span>
        </p>
      ))}
      <p className="flex justify-between gap-4 border-t border-brand-ink/10 mt-1.5 pt-1.5 text-brand-ink/60"><span>Total</span><span className="tabular-nums">{peso(total)}</span></p>
    </div>
  );
}

function Badge({ className, children, title }) {
  return <span title={title} className={`inline-flex items-center text-[11px] font-medium px-2.5 py-1 rounded-full whitespace-nowrap ${className}`}>{children}</span>;
}

function DetailRow({ label, children }) {
  return (
    <div className="flex justify-between gap-4 py-2 border-b border-brand-ink/5 last:border-0 text-sm">
      <span className="text-brand-ink/55">{label}</span>
      <span className="text-right font-medium">{children}</span>
    </div>
  );
}

function SessionDetails({ s, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const p = s.payment;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" onClick={onClose} role="dialog" aria-modal="true" aria-label="Session details">
      <div className="bg-brand-surface rounded-2xl shadow-xl w-full max-w-md max-h-[90dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between p-5 pb-3">
          <div>
            <p className="text-xs text-brand-ink/50">Session #{s.booking_id}</p>
            <h3 className="font-display text-lg font-semibold">{fmtDate(s.schedule)} · {fmtTime(s.schedule)}</h3>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-full hover:bg-brand-ink/5" aria-label="Close"><IconX size={18} /></button>
        </div>
        <div className="px-5">
          <DetailRow label="Client">{s.client_name || '—'} <span className="block text-[11px] font-normal text-brand-ink/45">{s.client_code}</span></DetailRow>
          <DetailRow label="Session type">{s.session_type === 'face_to_face' ? 'Face-to-face' : 'Online'}</DetailRow>
          <DetailRow label="Appointment status"><Badge className={STATUS_STYLE[s.status]}>{s.status_label}</Badge>{s.rescheduled && <span className="block text-[11px] font-normal text-brand-ink/45 mt-1">Rescheduled</span>}</DetailRow>
          {s.completed_at && <DetailRow label="Completed on">{fmtDate(s.completed_at)}</DetailRow>}
        </div>
        <div className="mx-5 mt-4 rounded-xl bg-brand-bg/70 p-4">
          <div className="flex items-center justify-between mb-2">
            <p className="text-sm font-semibold">Payment</p>
            <Badge className={FIN_STYLE[s.financial_status]}>{FIN_LABEL[s.financial_status]}</Badge>
          </div>
          {p ? (
            <>
              <DetailRow label="Session fee (gross)">{peso(p.gross)}</DetailRow>
              <DetailRow label="Platform fee">− {peso(p.platform_fee)}</DetailRow>
              <DetailRow label="Your payout (net)">{peso(p.net)}</DetailRow>
              <DetailRow label="Method">{p.method ? p.method.replace('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : '—'}</DetailRow>
              <DetailRow label="Paid on">{p.paid_at ? fmtDate(p.paid_at) : '—'}</DetailRow>
              <DetailRow label="Receipt no.">{p.receipt_no || '—'}</DetailRow>
            </>
          ) : null}
          <p className="text-[11px] text-brand-ink/55 mt-2 flex gap-1.5"><IconInfoCircle size={14} className="shrink-0" />{FIN_HINT[s.financial_status]}</p>
        </div>
        <div className="p-5 flex justify-end gap-2">
          {s.is_client && (
            <Link to={`/psychologist/clients/${s.resident_id}?tab=sessions`} className="text-sm font-medium px-4 py-2 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5">Open client profile</Link>
          )}
          <button type="button" onClick={onClose} className="text-sm font-semibold px-5 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">Done</button>
        </div>
      </div>
    </div>
  );
}

function ExportMenu({ disabled, onExport }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button
        type="button" disabled={disabled} onMouseEnter={playHover}
        onClick={() => { playClick(); setOpen((o) => !o); }}
        className="flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-full text-white bg-brand-primary hover:bg-brand-primary-dark disabled:opacity-40"
        aria-haspopup="menu" aria-expanded={open}
      >
        <IconDownload size={16} /> Export report
      </button>
      {open && (
        <div role="menu" className="absolute right-0 mt-2 w-72 bg-white rounded-xl shadow-lg ring-1 ring-black/5 p-2 z-30">
          {Object.entries(EXPORT_KINDS).map(([kind, label]) => (
            <div key={kind} className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-brand-bg">
              <span className="text-sm">{label}</span>
              <span className="flex gap-1">
                <button type="button" role="menuitem" onClick={() => { setOpen(false); onExport(kind, 'csv'); }} className="flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-md border border-brand-ink/10 hover:bg-white"><IconFileTypeCsv size={14} /> CSV</button>
                <button type="button" role="menuitem" onClick={() => { setOpen(false); onExport(kind, 'pdf'); }} className="flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-md border border-brand-ink/10 hover:bg-white"><IconFileTypePdf size={14} /> PDF</button>
              </span>
            </div>
          ))}
          <p className="text-[11px] text-brand-ink/50 px-2 pt-1.5 pb-1">Uses the date range and table filters shown. Residents appear by anonymous code only.</p>
        </div>
      )}
    </div>
  );
}

function PsychologistReports() {
  const [preset, setPreset] = useState('12m');
  const [range, setRange] = useState(() => presetRange(12));
  const [custom, setCustom] = useState(() => presetRange(12));
  const [result, setResult] = useState(null); // { key, data } | { key, error }
  const [reloadTick, setReloadTick] = useState(0);

  const [statusTab, setStatusTab] = useState('all');
  const [finFilter, setFinFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('date_desc');
  const [page, setPage] = useState(0);
  const [detail, setDetail] = useState(null);
  const tableRef = useRef(null);

  const key = `${range.from}|${range.to}|${reloadTick}`;
  useEffect(() => {
    let alive = true;
    fetch(`${API_URL}/psychologists/me/reports?from=${range.from}&to=${range.to}`, { headers: authHeader() })
      .then((res) => res.json().then((d) => ({ ok: res.ok, d })))
      .then(({ ok, d }) => { if (alive) setResult(ok ? { key, data: d } : { key, error: d?.error || 'Could not load reports.' }); })
      .catch(() => { if (alive) setResult({ key, error: 'Could not reach the server. Check your connection and try again.' }); });
    return () => { alive = false; };
  }, [key, range.from, range.to]);

  const loading = !result || result.key !== key;
  const data = result?.data || null;
  const error = !loading ? result?.error : '';

  const resetTable = () => setPage(0);
  const choosePreset = (p) => {
    playClick(); setPreset(p.key);
    if (p.months) { setRange(presetRange(p.months)); resetTable(); }
  };
  const applyCustom = (e) => {
    e.preventDefault();
    if (!custom.from || !custom.to) return showToast('Choose both dates.', 'error');
    if (custom.from > custom.to) return showToast('The start date must be before the end date.', 'error');
    setRange({ ...custom }); resetTable();
    return undefined;
  };

  const series = useMemo(() => (data ? data.series.map((s) => ({ ...s, label: bucketLabel(s.key, data.range.granularity) })) : []), [data]);
  const hasMoney = series.some((s) => s.earned || s.paid_awaiting || s.pending_payment);

  const rows = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    let list = data.sessions.filter((s) => {
      if (statusTab === 'rescheduled' ? !s.rescheduled : statusTab !== 'all' && s.status !== statusTab) return false;
      if (finFilter !== 'all' && s.financial_status !== finFilter) return false;
      if (q && ![s.client_name, s.client_code, s.payment?.receipt_no, String(s.booking_id)].some((v) => v && v.toLowerCase().includes(q))) return false;
      return true;
    });
    const amt = (s) => s.payment?.net ?? -1;
    list = [...list].sort((a, b) => {
      if (sort === 'date_asc') return a.schedule.localeCompare(b.schedule);
      if (sort === 'amount_desc') return amt(b) - amt(a) || b.schedule.localeCompare(a.schedule);
      if (sort === 'amount_asc') return amt(a) - amt(b) || b.schedule.localeCompare(a.schedule);
      return b.schedule.localeCompare(a.schedule);
    });
    return list;
  }, [data, statusTab, finFilter, search, sort]);

  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = rows.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  const showRecords = (tab, fin) => {
    playClick(); setStatusTab(tab); setFinFilter(fin); setSearch(''); setPage(0);
    tableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const filterNote = [
    STATUS_TABS.find((t) => t.key === statusTab)?.label,
    finFilter !== 'all' ? `Payment: ${FIN_LABEL[finFilter]}` : null,
    search.trim() ? `Search: "${search.trim()}"` : null,
  ].filter(Boolean).join(' · ');

  const doExport = (kind, format) => {
    const report = buildReport(kind, { range: data.range, totals: data.totals, series: series.map((s) => ({ ...s, label: bucketLabel(s.key, data.range.granularity, true) })), rows, filterNote });
    exportReport({
      report: `psychologist-${kind}-${format}`,
      label: `${EXPORT_KINDS[kind].toLowerCase()} (${format.toUpperCase()})`,
      personal: kind !== 'earnings',
      run: () => {
        if (format === 'csv') downloadCsv(kind, report, data.range);
        else if (!openPdf(kind, report, data.range, getStoredUser()?.name)) showToast('Allow pop-ups for this site to save the PDF.', 'error');
      },
    });
  };

  const t = data?.totals;

  return (
    <PsychologistLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
            <IconReportMoney size={22} className="text-brand-primary" /> Reports
          </h1>
          <p className="text-brand-ink/60 text-sm">Your sessions, earnings and payment history.</p>
        </div>
        <PsychologistTopBar />
      </div>

      {/* Date range + export: one row, applies to everything below */}
      <div className="mt-5 mb-5 flex flex-wrap items-center gap-3 justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1 bg-brand-surface rounded-full p-1 shadow-sm" role="group" aria-label="Date range">
            {PRESETS.map((p) => (
              <button
                key={p.key} type="button" onClick={() => choosePreset(p)} aria-pressed={preset === p.key}
                className={`text-xs font-medium px-3 py-1.5 rounded-full transition ${preset === p.key ? 'bg-brand-primary text-white' : 'text-brand-ink/65 hover:bg-brand-ink/5'}`}
              >{p.label}</button>
            ))}
          </div>
          {preset === 'custom' && (
            <form onSubmit={applyCustom} className="flex flex-wrap items-center gap-2 text-xs">
              <input type="date" value={custom.from} max={phToday()} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} className="px-2.5 py-1.5 rounded-lg border border-brand-ink/15 bg-white" aria-label="From" />
              <span className="text-brand-ink/40">to</span>
              <input type="date" value={custom.to} max={phToday()} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} className="px-2.5 py-1.5 rounded-lg border border-brand-ink/15 bg-white" aria-label="To" />
              <button type="submit" className="font-medium px-3 py-1.5 rounded-lg bg-brand-ink/5 hover:bg-brand-ink/10">Apply</button>
            </form>
          )}
        </div>
        <ExportMenu disabled={!data || loading} onExport={doExport} />
      </div>

      {error && (
        <div className="bg-red-50 text-red-700 rounded-2xl p-5 mb-5 flex items-center justify-between gap-4 text-sm">
          <span>{error}</span>
          <button type="button" onClick={() => setReloadTick((n) => n + 1)} className="flex items-center gap-1.5 font-medium px-3 py-1.5 rounded-full bg-white ring-1 ring-red-200 hover:bg-red-50"><IconRefresh size={14} /> Try again</button>
        </div>
      )}

      {!data && loading && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6" aria-busy="true">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-36 rounded-2xl bg-brand-surface shadow-sm animate-pulse" />)}
          <div className="col-span-2 lg:col-span-4 h-72 rounded-2xl bg-brand-surface shadow-sm animate-pulse" />
        </div>
      )}

      {data && (
        <div className={`transition-opacity ${loading ? 'opacity-60 pointer-events-none' : ''}`} aria-busy={loading}>
          <p className="text-xs text-brand-ink/50 mb-3">
            {bucketLabel(data.range.from, 'day', true)} – {bucketLabel(data.range.to, 'day', true)} · grouped by session date (Philippine time)
          </p>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
            <SummaryCard
              icon={<IconCalendarEvent size={18} />} tint="bg-sky-100 text-sky-700" label="Total sessions" value={t.total_sessions}
              caption="Every appointment in this range" onClick={() => showRecords('all', 'all')}
            />
            <SummaryCard
              icon={<IconCircleCheck size={18} />} tint="bg-emerald-100 text-emerald-700" label="Completed sessions" value={t.completed_sessions}
              caption="Marked completed" onClick={() => showRecords('completed', 'all')} active={statusTab === 'completed' && finFilter === 'all'}
            />
            <SummaryCard
              icon={<IconWallet size={18} />} tint="bg-green-100 text-green-800" label="Total earnings (net)" value={peso(t.net_earned)}
              caption="Paid and completed sessions only" onClick={() => showRecords('all', 'pending_payout')} active={finFilter === 'pending_payout'}
            />
            <SummaryCard
              icon={<IconHourglass size={18} />} tint="bg-amber-100 text-amber-700" label="Pending payments" value={peso(t.pending_payment)}
              caption={`${t.pending_payment_count} awaiting resident payment`} onClick={() => showRecords('all', 'pending_payment')} active={finFilter === 'pending_payment'}
            />
          </div>

          {/* Earnings */}
          <section className="bg-brand-surface rounded-2xl shadow-sm p-6 mb-6">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
              <div>
                <h2 className="font-display text-base font-semibold">Earnings report</h2>
                <p className="text-xs text-brand-ink/50">{data.range.granularity === 'day' ? 'Daily' : 'Monthly'} amounts in Philippine Peso, your share after platform fees</p>
              </div>
              <dl className="grid grid-cols-3 gap-x-6 gap-y-1 text-right">
                <div><dt className="text-[11px] text-brand-ink/50">Gross earned</dt><dd className="text-sm font-semibold tabular-nums">{peso(t.gross_earned)}</dd></div>
                <div><dt className="text-[11px] text-brand-ink/50">Platform fees</dt><dd className="text-sm font-semibold tabular-nums text-brand-ink/70">− {peso(t.platform_fees)}</dd></div>
                <div><dt className="text-[11px] text-brand-ink/50">Net earned</dt><dd className="text-sm font-semibold tabular-nums text-emerald-700">{peso(t.net_earned)}</dd></div>
              </dl>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 mb-3 text-xs text-brand-ink/65">
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: C_EARNED }} /> Earned (paid &amp; completed)</span>
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: C_PAID }} /> Paid – session not completed <span className="text-brand-ink/45">{peso(t.paid_awaiting)}</span></span>
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: C_PENDING }} /> Pending payment <span className="text-brand-ink/45">{peso(t.pending_payment)}</span></span>
            </div>

            {hasMoney ? (
              <div className="h-64 -ml-2">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap={series.length > 20 ? '15%' : '28%'}>
                    <CartesianGrid vertical={false} stroke="#1C2420" strokeOpacity={0.07} />
                    <XAxis dataKey="label" axisLine={false} tickLine={false} fontSize={11} tick={{ fill: '#1C2420', fillOpacity: 0.55 }} interval="preserveStartEnd" minTickGap={8} />
                    <YAxis axisLine={false} tickLine={false} fontSize={11} width={48} tick={{ fill: '#1C2420', fillOpacity: 0.55 }} tickFormatter={compactPeso} allowDecimals={false} />
                    <Tooltip content={<EarningsTooltip granularity={data.range.granularity} />} cursor={{ fill: '#2F5D50', fillOpacity: 0.06 }} />
                    <Bar dataKey="earned" stackId="m" fill={C_EARNED} stroke="#FFFFFF" strokeWidth={2} maxBarSize={36} />
                    <Bar dataKey="paid_awaiting" stackId="m" fill={C_PAID} stroke="#FFFFFF" strokeWidth={2} maxBarSize={36} />
                    <Bar dataKey="pending_payment" stackId="m" fill={C_PENDING} stroke="#FFFFFF" strokeWidth={2} maxBarSize={36} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-40 rounded-xl border border-dashed border-brand-ink/15 flex items-center justify-center text-sm text-brand-ink/50">No payments in this date range.</div>
            )}
            <p className="text-[11px] text-brand-ink/45 mt-3 flex gap-1.5">
              <IconInfoCircle size={14} className="shrink-0" />
              Only sessions that were paid and marked completed count as earnings. Pending, refunded and cancelled payments are excluded{t.refunded_count ? ` (${t.refunded_count} refunded: ${peso(t.refunded)})` : ''}. Payout releases are not recorded on the platform yet, so earned amounts show as “Pending payout”.
            </p>
          </section>

          {/* Sessions */}
          <section ref={tableRef} className="bg-brand-surface rounded-2xl shadow-sm p-6 scroll-mt-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h2 className="font-display text-base font-semibold">Session report</h2>
              <p className="text-xs text-brand-ink/50">{rows.length} of {data.sessions.length} sessions</p>
            </div>

            <div className="flex gap-1 overflow-x-auto pb-1 mb-3 -mx-1 px-1" role="tablist" aria-label="Appointment status">
              {STATUS_TABS.map((s) => {
                const n = s.key === 'all' ? data.sessions.length : data.sessions.filter((x) => (s.key === 'rescheduled' ? x.rescheduled : x.status === s.key)).length;
                return (
                  <button
                    key={s.key} type="button" role="tab" aria-selected={statusTab === s.key}
                    onClick={() => { setStatusTab(s.key); setPage(0); }}
                    className={`shrink-0 text-xs font-medium px-3 py-1.5 rounded-full border transition ${statusTab === s.key ? 'bg-brand-primary text-white border-brand-primary' : 'border-brand-ink/10 text-brand-ink/65 hover:bg-brand-ink/5'}`}
                  >{s.label} <span className={statusTab === s.key ? 'text-white/70' : 'text-brand-ink/40'}>{n}</span></button>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-2 mb-4">
              <label className="relative flex-1 min-w-48">
                <IconSearch size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-ink/40" />
                <input
                  type="search" value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); }}
                  placeholder="Search client, anonymous code or receipt no." aria-label="Search sessions"
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-brand-ink/15 bg-white"
                />
              </label>
              <select value={finFilter} onChange={(e) => { setFinFilter(e.target.value); setPage(0); }} aria-label="Payment status" className="text-sm px-3 py-2 rounded-xl border border-brand-ink/15 bg-white">
                <option value="all">All payment statuses</option>
                {['pending_payment', 'paid', 'pending_payout', 'refunded', 'cancelled', 'none'].map((k) => <option key={k} value={k}>{FIN_LABEL[k]}</option>)}
              </select>
              <select value={sort} onChange={(e) => { setSort(e.target.value); setPage(0); }} aria-label="Sort" className="text-sm px-3 py-2 rounded-xl border border-brand-ink/15 bg-white">
                <option value="date_desc">Newest first</option>
                <option value="date_asc">Oldest first</option>
                <option value="amount_desc">Highest payout</option>
                <option value="amount_asc">Lowest payout</option>
              </select>
            </div>

            {rows.length === 0 ? (
              <div className="rounded-xl border border-dashed border-brand-ink/15 px-6 py-10 text-center text-sm text-brand-ink/55">
                {data.sessions.length === 0 ? 'No sessions in this date range.' : 'No sessions match these filters.'}
              </div>
            ) : (
              <>
                {/* Table on wider screens */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-[11px] text-brand-ink/50 uppercase tracking-wide">
                        <th className="pb-2 font-medium">Date &amp; time</th>
                        <th className="pb-2 font-medium">Client</th>
                        <th className="pb-2 font-medium">Type</th>
                        <th className="pb-2 font-medium">Status</th>
                        <th className="pb-2 font-medium">Payment</th>
                        <th className="pb-2 font-medium text-right">Payout</th>
                        <th className="pb-2" aria-label="Actions" />
                      </tr>
                    </thead>
                    <tbody>
                      {pageRows.map((s) => (
                        <tr key={s.booking_id} className="border-t border-brand-ink/10 hover:bg-brand-bg/60">
                          <td className="py-3 pr-3 whitespace-nowrap"><span className="font-medium">{fmtDate(s.schedule)}</span><span className="block text-xs text-brand-ink/50">{fmtTime(s.schedule)}</span></td>
                          <td className="py-3 pr-3"><span className="block truncate max-w-44">{s.client_name || '—'}</span><span className="block text-xs text-brand-ink/45">{s.client_code}</span></td>
                          <td className="py-3 pr-3 whitespace-nowrap text-brand-ink/70">{s.session_type === 'face_to_face' ? 'Face-to-face' : 'Online'}</td>
                          <td className="py-3 pr-3"><Badge className={STATUS_STYLE[s.status]}>{s.status_label}</Badge>{s.rescheduled && <span className="block text-[11px] text-brand-ink/45 mt-1">Rescheduled</span>}</td>
                          <td className="py-3 pr-3"><Badge className={FIN_STYLE[s.financial_status]} title={FIN_HINT[s.financial_status]}>{FIN_LABEL[s.financial_status]}</Badge></td>
                          <td className={`py-3 pr-3 text-right whitespace-nowrap tabular-nums ${s.earned ? 'font-semibold text-emerald-700' : 'text-brand-ink/60'}`}>{s.payment ? peso(s.payment.net) : '—'}</td>
                          <td className="py-3 text-right"><button type="button" onClick={() => setDetail(s)} className="text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5 whitespace-nowrap">View details</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Cards on phones */}
                <ul className="md:hidden space-y-2">
                  {pageRows.map((s) => (
                    <li key={s.booking_id}>
                      <button type="button" onClick={() => setDetail(s)} className="w-full text-left rounded-xl border border-brand-ink/10 p-3.5 hover:bg-brand-bg/60">
                        <div className="flex justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-medium text-sm">{fmtDate(s.schedule)} · {fmtTime(s.schedule)}</p>
                            <p className="text-xs text-brand-ink/55 truncate">{s.client_name || s.client_code} · {s.session_type === 'face_to_face' ? 'Face-to-face' : 'Online'}</p>
                          </div>
                          <p className={`text-sm tabular-nums ${s.earned ? 'font-semibold text-emerald-700' : 'text-brand-ink/60'}`}>{s.payment ? peso(s.payment.net) : '—'}</p>
                        </div>
                        <div className="flex flex-wrap gap-1.5 mt-2">
                          <Badge className={STATUS_STYLE[s.status]}>{s.status_label}</Badge>
                          <Badge className={FIN_STYLE[s.financial_status]}>{FIN_LABEL[s.financial_status]}</Badge>
                          {s.rescheduled && <Badge className="bg-brand-ink/5 text-brand-ink/55">Rescheduled</Badge>}
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>

                {pageCount > 1 && (
                  <div className="flex items-center justify-between mt-4 text-xs text-brand-ink/60">
                    <span>Showing {safePage * PAGE_SIZE + 1}–{Math.min(rows.length, (safePage + 1) * PAGE_SIZE)} of {rows.length}</span>
                    <div className="flex items-center gap-1">
                      <button type="button" disabled={safePage === 0} onClick={() => setPage(safePage - 1)} className="p-1.5 rounded-full border border-brand-ink/10 hover:bg-brand-ink/5 disabled:opacity-35" aria-label="Previous page"><IconChevronLeft size={16} /></button>
                      <span className="px-2">Page {safePage + 1} of {pageCount}</span>
                      <button type="button" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)} className="p-1.5 rounded-full border border-brand-ink/10 hover:bg-brand-ink/5 disabled:opacity-35" aria-label="Next page"><IconChevronRight size={16} /></button>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        </div>
      )}

      <div className="mt-8">
        <AgeRiskAnalytics endpoint="/psychologists/me/patient-age-analytics" scope="patients" title="Age trends among your patients" />
      </div>

      {detail && <SessionDetails s={detail} onClose={() => setDetail(null)} />}
    </PsychologistLayout>
  );
}

export default PsychologistReports;
