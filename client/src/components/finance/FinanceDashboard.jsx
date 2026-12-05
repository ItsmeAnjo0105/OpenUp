import { useCallback, useEffect, useMemo, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts';
import {
  IconCash, IconBuildingCommunity, IconUser, IconStethoscope, IconCoin, IconPercentage, IconDownload, IconLoader2,
  IconSearch, IconRefresh, IconSettings, IconX, IconFileTypePdf, IconFileSpreadsheet, IconArrowsSort,
} from '@tabler/icons-react';
import { API_URL, authHeader } from '../../config';
import { confirmAction } from '../../utils/confirm';

// Super Admin finances. Every number comes from the server (/admin/finance/*),
// which computes them from verified payment records -- this component only
// displays them, so the page, the Reports section and the PDF/Excel exports
// always agree.
//   mode="subscriptions"  earnings overview + transactions + settings (Subscriptions page)
//   mode="reports"        analytics with charts + exports (Reports page)
const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pesoShort = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 0 })}`;
const ACCOUNT_TYPES = [['all', 'All'], ['resident', 'Residents'], ['lgu', 'Barangay/LGU'], ['sessions', 'Sessions only']];
const STATUS_CLS = { paid: 'bg-emerald-50 text-emerald-700', pending: 'bg-amber-50 text-amber-800', failed: 'bg-red-50 text-red-700', refunded: 'bg-violet-50 text-violet-700', cancelled: 'bg-brand-ink/5 text-brand-ink/60' };

const getJson = async (path) => {
  const r = await fetch(`${API_URL}${path}`, { headers: authHeader() });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Could not load the financial data.');
  return d;
};

function Card({ icon: Icon, tint, label, value, sub }) {
  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-4 flex flex-col gap-1.5 min-w-0">
      <span className={`w-9 h-9 rounded-full flex items-center justify-center ${tint}`}><Icon size={17} /></span>
      <span className="text-xl font-semibold leading-tight tabular-nums break-words">{value}</span>
      <span className="text-xs font-medium text-brand-ink/70">{label}</span>
      {sub && <span className="text-[11px] text-brand-ink/50 leading-snug">{sub}</span>}
    </div>
  );
}

function Breakdown({ title, icon: Icon, s, note }) {
  const rows = [
    ['Gross payments received', peso(s.gross)],
    ['Care Credit allocation', `− ${peso(s.care_credit_allocation)}`, `${s.allocation_pct}% of gross`],
    ['Other deductions', `− ${peso(s.other_deductions)}`],
    ['Actual platform earnings', peso(s.platform_earnings), `${s.earnings_pct}% of gross`, true],
  ];
  return (
    <section className="bg-brand-surface rounded-2xl shadow-sm p-5">
      <h3 className="font-semibold flex items-center gap-2"><Icon size={18} className="text-brand-primary" /> {title}</h3>
      <dl className="mt-3 divide-y divide-brand-ink/5 text-sm">
        {rows.map(([k, v, hint, strong]) => (
          <div key={k} className={`flex items-baseline justify-between gap-3 py-1.5 ${strong ? 'font-semibold' : ''}`}>
            <dt className={strong ? '' : 'text-brand-ink/65'}>{k}</dt>
            <dd className={`tabular-nums text-right ${strong && s.platform_earnings < 0 ? 'text-red-600' : ''}`}>{v}{hint && <span className="block text-[11px] font-normal text-brand-ink/45">{hint}</span>}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-brand-ink/55 mt-2">{s.successful_transactions} successful · {s.pending.count} pending ({peso(s.pending.amount)}) · {s.failed.count} failed · {s.refunded.count} refunded · {s.cancelled.count} cancelled</p>
      {s.platform_earnings < 0 && <p className="text-xs text-red-600 mt-1">The Care Credits given are worth more than was paid, so this shows a net cost.</p>}
      {note && <p className="text-[11px] text-brand-ink/45 mt-1">{note}</p>}
      {s.plans.length > 0 && (
        <table className="w-full text-xs mt-3">
          <thead><tr className="text-brand-ink/50 text-left"><th className="font-medium py-1">Plan</th><th className="font-medium text-right">Payments</th><th className="font-medium text-right">Gross</th><th className="font-medium text-right">Earnings</th></tr></thead>
          <tbody>{s.plans.map((p) => <tr key={p.plan} className="border-t border-brand-ink/5"><td className="py-1">{p.plan}</td><td className="text-right tabular-nums">{p.transactions}</td><td className="text-right tabular-nums">{peso(p.gross)}</td><td className="text-right tabular-nums">{peso(p.earnings)}</td></tr>)}</tbody>
        </table>
      )}
    </section>
  );
}

function SettingsPanel({ onSaved }) {
  const [data, setData] = useState(null);
  const [form, setForm] = useState({});
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(() => getJson('/admin/finance/settings').then((d) => { setData(d); setForm(d.settings); }).catch((e) => setError(e.message)), []);
  useEffect(() => { const id = setTimeout(load, 0); return () => clearTimeout(id); }, [load]);
  if (!data) return <p className="text-sm text-brand-ink/50">{error || 'Loading settings…'}</p>;
  const changed = Object.keys(data.meta).filter((k) => Number(form[k]) !== Number(data.settings[k]));
  const save = () => confirmAction({
    title: 'Change financial settings',
    message: 'New values apply to payments recorded from now on. Payments already recorded keep their split. The change is logged with your name and reason.',
    details: changed.map((k) => ({ label: data.meta[k].label, value: `${data.settings[k]} → ${form[k]}` })),
    question: 'Save these changes?', cancelLabel: 'Go Back', confirmLabel: 'Yes, Save', tone: 'important',
    onConfirm: async () => {
      const body = { reason }; for (const k of changed) body[k] = Number(form[k]);
      const r = await fetch(`${API_URL}/admin/finance/settings`, { method: 'PATCH', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setError(d.error || 'Could not save.'); return { error: d.error }; }
      setReason(''); setError(''); load(); onSaved?.();
      return undefined;
    },
  });
  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        {Object.entries(data.meta).map(([k, m]) => (
          <label key={k} className="block text-sm font-medium">{m.label}
            <input type="number" step="0.01" min={m.min} max={m.max} value={form[k] ?? ''} onChange={(e) => setForm({ ...form, [k]: e.target.value })}
              className="mt-1 w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm bg-brand-surface" />
          </label>
        ))}
      </div>
      {changed.length > 0 && (
        <label className="block text-sm font-medium">Reason for the change
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="e.g. Approved commission update, Board resolution no. …" className="mt-1 w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm bg-brand-surface" />
        </label>
      )}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <button type="button" disabled={!changed.length || reason.trim().length < 5} onClick={save} className="text-sm font-semibold px-5 py-2 rounded-full bg-brand-primary text-white disabled:opacity-45">Save changes</button>
      {data.changes.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-brand-ink/55 mt-2 mb-1">Change history</p>
          <ul className="text-xs text-brand-ink/65 space-y-1 max-h-40 overflow-y-auto">
            {data.changes.map((c) => <li key={c.change_id}>{new Date(c.changed_at).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })} · {data.meta[c.key]?.label || c.key}: {c.old_value} → {c.new_value} · {c.User?.name || 'Admin'} · “{c.reason}”</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

function Transactions({ filters }) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [plan, setPlan] = useState('');
  const [sort, setSort] = useState(['date', 'desc']);
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);
  const qs = useMemo(() => new URLSearchParams({ ...filters, q, status, plan, sort: sort[0], dir: sort[1], page: String(page), page_size: '15' }).toString(), [filters, q, status, plan, sort, page]);
  useEffect(() => {
    let alive = true;
    const id = setTimeout(() => getJson(`/admin/finance/transactions?${qs}`).then((d) => alive && (setData(d), setError(''))).catch((e) => alive && setError(e.message)), q ? 250 : 0);
    return () => { alive = false; clearTimeout(id); };
  }, [qs, q]);
  const sortBy = (k) => { setPage(1); setSort(([sk, d]) => [k, sk === k && d === 'desc' ? 'asc' : 'desc']); };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  const th = (k, label, right) => (
    <th className={`font-medium py-2 px-2 ${right ? 'text-right' : 'text-left'}`}>
      <button type="button" onClick={() => sortBy(k)} className="inline-flex items-center gap-1 hover:text-brand-ink">{label}<IconArrowsSort size={12} className={sort[0] === k ? 'text-brand-primary' : 'opacity-40'} /></button>
    </th>
  );
  return (
    <section className="bg-brand-surface rounded-2xl shadow-sm p-5">
      <h3 className="font-semibold">Subscription transaction history</h3>
      <div className="flex flex-wrap gap-2 mt-3">
        <div className="relative flex-1 min-w-48">
          <IconSearch size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-ink/40" />
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search reference, account or plan" aria-label="Search transactions" className="w-full border border-brand-ink/15 rounded-full pl-9 pr-3 py-2 text-sm bg-brand-surface" />
        </div>
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Payment status" className="border border-brand-ink/15 rounded-full px-3 py-2 text-sm bg-brand-surface">
          <option value="">All statuses</option>{['paid', 'pending', 'failed', 'refunded', 'cancelled'].map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
        </select>
        <select value={plan} onChange={(e) => { setPlan(e.target.value); setPage(1); }} aria-label="Plan" className="border border-brand-ink/15 rounded-full px-3 py-2 text-sm bg-brand-surface">
          <option value="">All plans</option>{(data?.plans || []).map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </div>
      {error && <p className="text-sm text-red-600 mt-3">{error}</p>}
      <div className="overflow-x-auto mt-3">
        <table className="w-full text-sm min-w-[860px]">
          <thead className="text-xs text-brand-ink/55 border-b border-brand-ink/10">
            <tr>
              <th className="font-medium py-2 px-2 text-left">Reference</th>
              {th('account_name', 'Account')}
              <th className="font-medium py-2 px-2 text-left">Plan</th>
              {th('gross', 'Gross', true)}
              <th className="font-medium py-2 px-2 text-right">Care Credits</th>
              <th className="font-medium py-2 px-2 text-right">Other</th>
              {th('platform_earnings', 'Earnings', true)}
              <th className="font-medium py-2 px-2 text-right">%</th>
              <th className="font-medium py-2 px-2 text-left">Status</th>
              {th('date', 'Date')}
            </tr>
          </thead>
          <tbody>
            {!data && !error && <tr><td colSpan={10} className="py-6 text-center text-brand-ink/50"><IconLoader2 size={16} className="inline animate-spin" /> Loading…</td></tr>}
            {data && data.rows.length === 0 && <tr><td colSpan={10} className="py-6 text-center text-brand-ink/50">No subscription payments match these filters.</td></tr>}
            {data?.rows.map((t) => (
              <tr key={t.id} onClick={() => setOpen(t)} className="border-b border-brand-ink/5 hover:bg-brand-ink/[0.02] cursor-pointer">
                <td className="py-2 px-2 font-mono text-xs">{t.reference}</td>
                <td className="py-2 px-2"><span className="block truncate max-w-48">{t.account_name}</span><span className="text-[11px] text-brand-ink/50">{t.account_type === 'lgu' ? 'Barangay/LGU' : 'Resident'}</span></td>
                <td className="py-2 px-2">{t.plan}</td>
                <td className="py-2 px-2 text-right tabular-nums">{peso(t.gross)}</td>
                <td className="py-2 px-2 text-right tabular-nums">{peso(t.care_credit_allocation)}</td>
                <td className="py-2 px-2 text-right tabular-nums">{peso(t.other_deductions)}</td>
                <td className={`py-2 px-2 text-right tabular-nums font-medium ${t.platform_earnings < 0 ? 'text-red-600' : ''}`}>{peso(t.platform_earnings)}</td>
                <td className="py-2 px-2 text-right tabular-nums">{t.status === 'paid' ? `${t.earnings_pct}%` : '—'}</td>
                <td className="py-2 px-2"><span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full capitalize ${STATUS_CLS[t.status]}`}>{t.status}</span></td>
                <td className="py-2 px-2 whitespace-nowrap">{new Date(t.date).toLocaleDateString('en-PH', { dateStyle: 'medium' })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && data.total > data.page_size && (
        <div className="flex items-center justify-between mt-3 text-xs text-brand-ink/60">
          <span>{data.total} transactions</span>
          <div className="flex gap-1">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1 rounded-full border border-brand-ink/15 disabled:opacity-40">Previous</button>
            <span className="px-2 py-1">Page {page} of {pages}</span>
            <button type="button" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} className="px-3 py-1 rounded-full border border-brand-ink/15 disabled:opacity-40">Next</button>
          </div>
        </div>
      )}
      {open && (
        <div className="fixed inset-0 z-[60] bg-black/40 flex items-center justify-center p-3" onClick={() => setOpen(null)}>
          <div role="dialog" aria-modal="true" className="bg-brand-surface rounded-2xl shadow-xl w-full max-w-md p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between"><p className="font-semibold">Transaction details</p><button type="button" onClick={() => setOpen(null)} aria-label="Close" className="text-brand-ink/40"><IconX size={18} /></button></div>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
              {[['Reference', open.reference], ['Account', open.account_name], ['Account type', open.account_type === 'lgu' ? 'Barangay/LGU' : 'Resident'], ['Plan', `${open.plan} (${open.kind})`],
                ['Gross payment', peso(open.gross)], ['Care Credit allocation', peso(open.care_credit_allocation)], ['Other deductions', peso(open.other_deductions)],
                ['Platform earnings', `${peso(open.platform_earnings)} (${open.earnings_pct}%)`], ['Payment method', open.payment_method], ['Status', open.status],
                ['Date', new Date(open.date).toLocaleString('en-PH', { dateStyle: 'long', timeStyle: 'short' })]].map(([k, v]) => <div key={k} className="contents"><dt className="text-brand-ink/55">{k}</dt><dd className="text-right">{v}</dd></div>)}
            </dl>
            {open.status !== 'paid' && <p className="text-xs text-brand-ink/50 mt-3">Not counted as received: only paid/verified payments count toward earnings.</p>}
          </div>
        </div>
      )}
    </section>
  );
}

function FinanceDashboard({ mode = 'subscriptions' }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [accountType, setAccountType] = useState('all');
  const [granularity, setGranularity] = useState('month');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exporting, setExporting] = useState('');
  const [exportError, setExportError] = useState('');
  const filters = useMemo(() => ({ from, to, account_type: accountType, granularity }), [from, to, accountType, granularity]);

  useEffect(() => {
    let alive = true;
    const id = setTimeout(() => {
      setLoading(true);
      getJson(`/admin/finance/overview?${new URLSearchParams(filters)}`)
        .then((d) => alive && (setData(d), setError('')))
        .catch((e) => alive && setError(e.message))
        .finally(() => alive && setLoading(false));
    }, 0);
    return () => { alive = false; clearTimeout(id); };
  }, [filters, tick]);

  const download = async (format) => {
    setExporting(format); setExportError('');
    try {
      const r = await fetch(`${API_URL}/admin/finance/report?${new URLSearchParams({ ...filters, format })}`, { headers: authHeader() });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Could not generate the report.');
      const blob = await r.blob();
      const name = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '')?.[1] || `openup-financial-report.${format}`;
      const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) { setExportError(e.message); } finally { setExporting(''); }
  };

  const c = data?.combined;
  const chart = (data?.trends || []).map((t) => ({ period: t.period, 'Gross collections': t.resident_gross + t.lgu_gross + t.session_revenue, 'Platform earnings': t.platform_earnings }));
  const planChart = [...(data?.resident?.plans || []).map((p) => ({ ...p, plan: `${p.plan} (Resident)` })), ...(data?.lgu?.plans || []).map((p) => ({ ...p, plan: `${p.plan} (LGU)` }))];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-medium text-brand-ink/60">From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="block mt-1 px-2.5 py-1.5 rounded-lg border border-brand-ink/15 bg-brand-surface text-sm" /></label>
        <label className="text-xs font-medium text-brand-ink/60">To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="block mt-1 px-2.5 py-1.5 rounded-lg border border-brand-ink/15 bg-brand-surface text-sm" /></label>
        <div className="flex flex-wrap gap-1 bg-brand-surface rounded-full p-1 shadow-sm" role="group" aria-label="Account type">
          {ACCOUNT_TYPES.map(([k, l]) => <button key={k} type="button" aria-pressed={accountType === k} onClick={() => setAccountType(k)} className={`text-xs font-medium px-3 py-1.5 rounded-full ${accountType === k ? 'bg-brand-primary text-white' : 'text-brand-ink/65 hover:bg-brand-ink/5'}`}>{l}</button>)}
        </div>
        {mode === 'reports' && (
          <select value={granularity} onChange={(e) => setGranularity(e.target.value)} aria-label="Trend period" className="border border-brand-ink/15 rounded-full px-3 py-1.5 text-xs bg-brand-surface">
            <option value="month">Monthly</option><option value="quarter">Quarterly</option><option value="year">Yearly</option>
          </select>
        )}
        {(from || to) && <button type="button" onClick={() => { setFrom(''); setTo(''); }} className="text-xs text-brand-primary underline">All time</button>}
        <div className="flex gap-2 ml-auto">
          {mode === 'subscriptions' && <button type="button" onClick={() => setSettingsOpen((v) => !v)} className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-2 rounded-full border border-brand-ink/15"><IconSettings size={14} /> Commission &amp; deductions</button>}
          <button type="button" onClick={() => download('pdf')} disabled={Boolean(exporting)} className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-2 rounded-full border border-brand-ink/15 disabled:opacity-50">{exporting === 'pdf' ? <IconLoader2 size={14} className="animate-spin" /> : <IconFileTypePdf size={14} />} PDF</button>
          <button type="button" onClick={() => download('xlsx')} disabled={Boolean(exporting)} className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-2 rounded-full border border-brand-ink/15 disabled:opacity-50">{exporting === 'xlsx' ? <IconLoader2 size={14} className="animate-spin" /> : <IconFileSpreadsheet size={14} />} Excel</button>
        </div>
      </div>
      {exportError && <p role="alert" className="text-sm text-red-600">{exportError}</p>}
      {settingsOpen && <section className="bg-brand-surface rounded-2xl shadow-sm p-5"><h3 className="font-semibold mb-3 flex items-center gap-2"><IconSettings size={17} /> Commission &amp; deductions</h3><SettingsPanel onSaved={() => setTick((n) => n + 1)} /></section>}
      {error && <div className="bg-red-50 text-red-700 rounded-2xl p-4 text-sm flex items-center justify-between gap-3">{error}<button type="button" onClick={() => setTick((n) => n + 1)} className="inline-flex items-center gap-1 font-medium"><IconRefresh size={14} /> Try again</button></div>}
      {!data && !error && <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{[0, 1, 2, 3].map((i) => <div key={i} className="h-28 rounded-2xl bg-brand-surface shadow-sm animate-pulse" />)}</div>}

      {data && (
        <div className={`space-y-5 transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-6 gap-3">
            <Card icon={IconCash} tint="bg-emerald-100 text-emerald-700" label="Gross collections" value={peso(c.gross_collections)} sub="Verified subscription payments + sessions paid by residents" />
            <Card icon={IconCoin} tint="bg-sky-100 text-sky-700" label="Care Credit allocations" value={peso(c.care_credit_allocations)} sub="Not counted as earnings" />
            <Card icon={IconPercentage} tint="bg-brand-ink/5 text-brand-ink/70" label="Other deductions" value={peso(c.other_deductions)} />
            <Card icon={IconCash} tint="bg-brand-primary/10 text-brand-primary" label="Actual platform earnings" value={peso(c.platform_earnings)} sub={`${c.platform_earnings_pct}% of gross collections`} />
            <Card icon={IconStethoscope} tint="bg-violet-100 text-violet-700" label="Psychologist net earnings" value={peso(c.psychologist_net)} />
            <Card icon={IconPercentage} tint="bg-amber-100 text-amber-700" label="Session commission" value={peso(c.session_commission)} sub={data.sessions ? `${data.sessions.commission_pct_configured}% configured` : 'Not in this view'} />
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <Breakdown title="Resident subscriptions" icon={IconUser} s={data.resident} note="Resident plans do not include Care Credits, so nothing is allocated from them." />
            <Breakdown title="Barangay/LGU subscriptions" icon={IconBuildingCommunity} s={data.lgu} note={`Allocation = Care Credits in the plan × ₱${data.settings.care_credit_peso_value} per credit.`} />
          </div>

          {data.sessions && (
            <section className="bg-brand-surface rounded-2xl shadow-sm p-5">
              <h3 className="font-semibold flex items-center gap-2"><IconStethoscope size={18} className="text-brand-primary" /> Psychologist session earnings</h3>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-3 text-sm">
                {[['Successful session payments', data.sessions.successful_payments], ['Gross session revenue', peso(data.sessions.gross)], ['Paid by residents', peso(data.sessions.paid_by_resident)], ['Paid with Care Credits', peso(data.sessions.paid_by_care_credit)],
                  ['Platform commission', `${peso(data.sessions.platform_commission)} (${data.sessions.commission_pct_effective}%)`], ['Other deductions', peso(data.sessions.other_deductions)], ['Psychologist net earnings', peso(data.sessions.psychologist_net)],
                  ['Pending · refunded · cancelled', `${data.sessions.pending.count} · ${data.sessions.refunded.count} · ${data.sessions.cancelled.count}`]].map(([k, v]) => (
                  <div key={k} className="rounded-xl bg-brand-bg p-3"><p className="text-xs text-brand-ink/55">{k}</p><p className="font-semibold tabular-nums mt-0.5">{v}</p></div>
                ))}
              </div>
              <p className="text-[11px] text-brand-ink/45 mt-2">Only paid sessions count. Refunded, cancelled and unpaid sessions are excluded. Sessions paid with Care Credits are funded by LGU allocations, so they are not added again to gross collections.</p>
              {mode === 'reports' && data.sessions.by_psychologist.length > 0 && (
                <div className="overflow-x-auto mt-3">
                  <table className="w-full text-xs min-w-[480px]">
                    <thead><tr className="text-brand-ink/50 text-left"><th className="font-medium py-1">Psychologist</th><th className="font-medium text-right">Sessions</th><th className="font-medium text-right">Gross</th><th className="font-medium text-right">Commission</th><th className="font-medium text-right">Net</th></tr></thead>
                    <tbody>{data.sessions.by_psychologist.map((p) => <tr key={p.psychologist} className="border-t border-brand-ink/5"><td className="py-1">{p.psychologist}</td><td className="text-right">{p.sessions}</td><td className="text-right tabular-nums">{peso(p.gross)}</td><td className="text-right tabular-nums">{peso(p.commission)}</td><td className="text-right tabular-nums">{peso(p.net)}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {mode === 'reports' && (
            <div className="grid lg:grid-cols-[3fr_2fr] gap-4">
              <section className="bg-brand-surface rounded-2xl shadow-sm p-5">
                <h3 className="font-semibold">Earnings trend ({granularity === 'month' ? 'monthly' : granularity === 'quarter' ? 'quarterly' : 'yearly'})</h3>
                {chart.length === 0 ? <p className="text-sm text-brand-ink/50 mt-4">No paid transactions in this period.</p> : (
                  <div className="h-64 mt-3">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chart} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(28,36,32,0.08)" />
                        <XAxis dataKey="period" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                        <YAxis tickFormatter={pesoShort} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} width={70} />
                        <Tooltip formatter={(v) => peso(v)} cursor={{ fill: 'rgba(28,36,32,0.04)' }} />
                        <Legend wrapperStyle={{ fontSize: 12 }} />
                        <Bar dataKey="Gross collections" fill="#8FB8A8" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="Platform earnings" fill="#2F5D50" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </section>
              <section className="bg-brand-surface rounded-2xl shadow-sm p-5">
                <h3 className="font-semibold">Plan popularity</h3>
                {planChart.length === 0 ? <p className="text-sm text-brand-ink/50 mt-4">No paid subscriptions in this period.</p> : (
                  <ul className="mt-3 space-y-2">
                    {planChart.sort((a, b) => b.transactions - a.transactions).map((p) => {
                      const max = Math.max(...planChart.map((x) => x.transactions));
                      return (
                        <li key={p.plan} className="text-sm">
                          <div className="flex justify-between gap-2"><span className="truncate">{p.plan}</span><span className="tabular-nums text-brand-ink/60">{p.transactions} · {peso(p.gross)}</span></div>
                          <div className="h-2 rounded-full bg-brand-ink/5 mt-1"><div className="h-2 rounded-full bg-brand-primary" style={{ width: `${(p.transactions / max) * 100}%` }} /></div>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <div className="mt-4 text-xs text-brand-ink/60 space-y-1">
                  <p><b>Resident subscriptions:</b> {Object.entries(data.subscription_status.resident).map(([k, v]) => `${v} ${k.replace('_', ' ')}`).join(' · ') || 'none yet'}</p>
                  <p><b>Barangay/LGU subscriptions:</b> {Object.entries(data.subscription_status.lgu).map(([k, v]) => `${v} ${k.replace('_', ' ')}`).join(' · ') || 'none yet'}</p>
                  <p><b>Renewals paid:</b> {data.subscription_status.renewals} · <b>Cancellations:</b> {data.subscription_status.cancellations}</p>
                </div>
              </section>
            </div>
          )}

          <Transactions filters={filters} />
          <p className="text-[11px] text-brand-ink/45 flex items-center gap-1"><IconDownload size={12} /> Exports use exactly these figures, with the period and generation date. Generated {new Date(data.generated_at).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}.</p>
        </div>
      )}
    </div>
  );
}

export default FinanceDashboard;
