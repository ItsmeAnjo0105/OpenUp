import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  IconArrowLeft, IconAlertTriangle, IconUserCog, IconX, IconUsers, IconFlag3, IconShieldCheck, IconEye, IconSearch,
  IconClipboardList, IconUserOff, IconUserCheck, IconFlag,
} from '@tabler/icons-react';
import LguLayout from '../components/LguLayout';
import LguTopBar from '../components/LguTopBar';
import ExportReportButton from '../components/ExportReportButton';
import { buildResidents } from '../utils/lguReports';
import DataTable from '../components/DataTable';
import StatCard from '../components/StatCard';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';
import { avatarColorFor } from '../utils/avatar';
import { playHover, playClick } from '../utils/sound';

// Manage Barangay Residents: the Barangay Administrator's own residents only
// (the server takes the barangay from their account). Journals, recordings,
// AI conversations, assessment answers and counseling notes are never shown.

const MOOD_LABELS = { 1: 'Low', 2: 'Down', 3: 'Okay', 4: 'Good', 5: 'Calm' };
const PRIORITY = {
  critical: { label: 'Critical', pill: 'bg-red-100 text-red-800' },
  high: { label: 'High', pill: 'bg-orange-100 text-orange-800' },
  moderate: { label: 'Moderate', pill: 'bg-amber-100 text-amber-800' },
  low: { label: 'Low', pill: 'bg-emerald-100 text-emerald-800' },
};
const RANK = { critical: 4, high: 3, moderate: 2, low: 1 };
const fmtDay = (d) => (d ? new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString('en-PH', { dateStyle: 'medium' }) : '—');

async function send(path, method, body) {
  try {
    const res = await fetch(`${API_URL}${path}`, { method, headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { data } : { error: data.error || 'Something went wrong. Please try again.' };
  } catch {
    return { error: 'Could not reach the server.' };
  }
}

function LguResidents() {
  const navigate = useNavigate();
  const [residents, setResidents] = useState([]);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({ account: 'all', risk: 'all', registered: 'all', sort: 'name' });
  const [viewTarget, setViewTarget] = useState(null);
  const [caseTarget, setCaseTarget] = useState(null);
  const [accountTarget, setAccountTarget] = useState(null);
  const [tick, setTick] = useState(0);
  const [openedAt] = useState(() => Date.now()); // reference time for "registered in the last N days"

  useEffect(() => {
    fetch(`${API_URL}/lgu/me/residents`, { headers: authHeader() })
      .then((res) => res.json().then((body) => ({ ok: res.ok, body })))
      .then(({ ok, body }) => (ok && Array.isArray(body) ? (setResidents(body), setError('')) : setError(body?.error || 'Could not load residents.')))
      .catch(() => setError('Could not reach the server.'));
  }, [tick]);
  const reload = () => setTick((t) => t + 1);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const days = { '30': 30, '90': 90, '365': 365 }[filters.registered];
    const since = days ? openedAt - days * 86400000 : null;
    let rows = residents.filter((r) => {
      if (q && !(r.name?.toLowerCase().includes(q) || r.email?.toLowerCase().includes(q) || r.resident_ref?.toLowerCase().includes(q))) return false;
      if (filters.account === 'active' && r.status === 'suspended') return false;
      if (filters.account === 'deactivated' && r.status !== 'suspended') return false;
      if (filters.risk === 'any_case' && !r.case_id) return false;
      if (filters.risk === 'none' && (r.case_id || r.flagged)) return false;
      if (['critical', 'high', 'moderate', 'low'].includes(filters.risk) && r.case_priority !== filters.risk) return false;
      if (since && (!r.created_at || new Date(r.created_at).getTime() < since)) return false;
      return true;
    });
    rows = [...rows].sort((a, b) => {
      if (filters.sort === 'newest') return new Date(b.created_at) - new Date(a.created_at);
      if (filters.sort === 'checkin') return String(b.last_check_in || '').localeCompare(String(a.last_check_in || ''));
      if (filters.sort === 'risk') return (RANK[b.case_priority] || 0) - (RANK[a.case_priority] || 0) || a.name.localeCompare(b.name);
      return (a.name || '').localeCompare(b.name || '');
    });
    return rows;
  }, [residents, search, filters, openedAt]);

  const stats = {
    total: residents.length,
    withCase: residents.filter((r) => r.case_id).length,
    clear: residents.filter((r) => !r.case_id && !r.flagged).length,
  };

  // Reactivation is a simple confirmation; deactivation first asks for a reason (AccountModal).
  const toggleAccount = (r) => {
    if (r.status !== 'suspended') { setAccountTarget(r); return; }
    confirmAction({
      title: `Reactivate ${r.name}'s account?`,
      message: 'The resident will be able to sign in to OpenUp again. This is recorded in the audit log.',
      details: [{ label: 'Resident', value: `${r.name} (${r.resident_ref})` }],
      confirmLabel: 'Reactivate account', tone: 'important', successMessage: 'Account reactivated.',
      onConfirm: async () => {
        const res = await send(`/lgu/me/residents/${r.user_id}/status`, 'PATCH', { status: 'active' });
        if (!res.error) reload();
        return res;
      },
    });
  };

  const columns = [
    {
      key: 'name',
      label: 'Resident',
      render: (r) => (
        <div className="flex items-center gap-2.5 min-w-0">
          <span className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold text-white shrink-0 ${avatarColorFor(r.name)}`}>{(r.name || '?')[0]?.toUpperCase()}</span>
          <div className="min-w-0">
            <p className="font-medium truncate">{r.name}</p>
            <p className="text-[11px] text-brand-ink/50">{r.resident_ref}{r.status === 'suspended' ? ' · Deactivated' : ''}</p>
          </div>
        </div>
      ),
    },
    { key: 'created_at', label: 'Registered', render: (r) => <span className="text-brand-ink/60 text-xs">{fmtDay(r.created_at)}</span> },
    {
      key: 'last_check_in',
      label: 'Latest check-in',
      render: (r) => (
        <span className="text-xs text-brand-ink/60">
          {r.last_check_in ? fmtDay(r.last_check_in) : 'None yet'}
          {r.recent_mood_level != null && <span className="block text-brand-ink/45">{MOOD_LABELS[r.recent_mood_level]}</span>}
        </span>
      ),
    },
    {
      key: 'risk',
      label: 'Risk alert',
      render: (r) => (r.case_priority ? (
        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${PRIORITY[r.case_priority].pill}`}>{PRIORITY[r.case_priority].label}</span>
      ) : r.flagged ? (
        <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 inline-flex items-center gap-1"><IconAlertTriangle size={11} /> Flagged</span>
      ) : <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">None</span>),
    },
    {
      key: 'follow_up',
      label: 'Follow-up',
      render: (r) => (r.case_id
        ? <span className="text-xs">{r.case_status_label}{r.assigned_to && <span className="block text-brand-ink/50">{r.assigned_to}</span>}</span>
        : <span className="text-xs text-brand-ink/40">—</span>),
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (r) => (
        <div className="flex items-center gap-1.5 justify-end flex-wrap">
          <button onClick={() => { playClick(); setViewTarget(r); }} onMouseEnter={playHover} className="interactive text-xs font-medium px-2.5 py-1.5 rounded-full border border-brand-ink/20 inline-flex items-center gap-1 hover:bg-brand-primary/10 hover:border-brand-primary/50 hover:text-brand-primary transition-colors"><IconEye size={13} /> Profile</button>
          {r.case_id ? (
            <button onClick={() => navigate(`/lgu/risk-alerts?case=${r.case_id}`)} className="text-xs font-medium px-2.5 py-1.5 rounded-full bg-brand-primary text-white inline-flex items-center gap-1 hover:bg-brand-primary-dark transition-colors"><IconClipboardList size={13} /> Case</button>
          ) : (
            <button onClick={() => { playClick(); setCaseTarget(r); }} onMouseEnter={playHover} className="interactive text-xs font-medium px-2.5 py-1.5 rounded-full border border-orange-300 text-orange-800 inline-flex items-center gap-1 hover:bg-orange-50 hover:border-orange-400 transition-colors"><IconFlag size={13} /> Raise case</button>
          )}
          <button
            onClick={() => toggleAccount(r)}
            title={r.status === 'suspended' ? 'Reactivate account' : 'Deactivate account'}
            aria-label={r.status === 'suspended' ? `Reactivate ${r.name}` : `Deactivate ${r.name}`}
            className="p-1.5 rounded-full border border-brand-ink/15 text-brand-ink/60 hover:text-red-700 hover:bg-red-50 hover:border-red-300 transition-colors"
          >
            {r.status === 'suspended' ? <IconUserCheck size={14} /> : <IconUserOff size={14} />}
          </button>
        </div>
      ),
    },
  ];

  const sel = 'rounded-full border border-brand-ink/15 bg-brand-surface px-3 py-2 text-xs';
  return (
    <LguLayout>
      <Link to="/lgu/dashboard" onMouseEnter={playHover} onClick={playClick} className="interactive-nav inline-flex items-center gap-1.5 text-sm text-brand-ink/60 mb-4">
        <IconArrowLeft size={15} /> Back to Dashboard
      </Link>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2"><IconUserCog size={22} className="text-brand-primary" /> Manage Barangay Residents</h1>
          <p className="text-brand-ink/60 text-sm">Residents registered in your barangay, their latest check-in, and any open risk case.</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
          <ExportReportButton reportName="Registered Residents Report" auditKey="lgu-residents" periods={['custom', 'all']} personal build={buildResidents} />
          <LguTopBar />
        </div>
      </div>

      {error && <p className="text-sm text-red-600 mb-4 mt-4">{error}</p>}

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 mt-6 mb-6">
        <StatCard icon={<IconUsers size={19} />} label="Registered residents" value={stats.total} iconBg="bg-brand-primary/10 text-brand-primary" />
        <StatCard icon={<IconFlag3 size={19} />} label="With an open risk case" value={stats.withCase} iconBg="bg-orange-100 text-orange-700" />
        <StatCard icon={<IconShieldCheck size={19} />} label="No alerts" value={stats.clear} iconBg="bg-green-100 text-green-700" />
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="relative">
          <IconSearch size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-brand-ink/40" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, email or ID..." aria-label="Search residents" className="border border-brand-ink/15 rounded-full pl-9 pr-4 py-2 text-sm bg-brand-surface w-60" />
        </div>
        <select aria-label="Account status" value={filters.account} onChange={(e) => setFilters({ ...filters, account: e.target.value })} className={sel}>
          <option value="all">All accounts</option><option value="active">Active</option><option value="deactivated">Deactivated</option>
        </select>
        <select aria-label="Risk priority" value={filters.risk} onChange={(e) => setFilters({ ...filters, risk: e.target.value })} className={sel}>
          <option value="all">Any risk status</option><option value="any_case">Has open case</option>
          <option value="critical">Critical</option><option value="high">High</option><option value="moderate">Moderate</option><option value="low">Low</option>
          <option value="none">No alerts</option>
        </select>
        <select aria-label="Registration date" value={filters.registered} onChange={(e) => setFilters({ ...filters, registered: e.target.value })} className={sel}>
          <option value="all">Registered any time</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last 12 months</option>
        </select>
        <select aria-label="Sort" value={filters.sort} onChange={(e) => setFilters({ ...filters, sort: e.target.value })} className={sel}>
          <option value="name">Sort: Name</option><option value="risk">Sort: Most urgent</option><option value="newest">Sort: Newest</option><option value="checkin">Sort: Latest check-in</option>
        </select>
      </div>

      <div className="bg-brand-surface rounded-2xl shadow-sm overflow-hidden">
        <DataTable columns={columns} rows={visible} keyField="user_id" itemLabel="residents" emptyMessage={residents.length === 0 ? 'No residents registered yet.' : 'No residents match these filters.'} />
      </div>
      <p className="text-[11px] text-brand-ink/45 mt-3">
        Residents keep their own name, email and password up to date in their account. Journals, recordings, AI conversations, assessment answers and counseling notes are never shown to barangay staff.
      </p>

      {viewTarget && <ViewResidentModal resident={viewTarget} onClose={() => setViewTarget(null)} />}
      {accountTarget && <AccountModal resident={accountTarget} onClose={() => setAccountTarget(null)} onDone={() => { setAccountTarget(null); reload(); }} />}
      {caseTarget && <RaiseCaseModal resident={caseTarget} onClose={() => setCaseTarget(null)} onDone={(caseId) => { setCaseTarget(null); reload(); if (caseId) navigate(`/lgu/risk-alerts?case=${caseId}`); }} />}
    </LguLayout>
  );
}

function ViewResidentModal({ resident, onClose }) {
  const row = (label, value) => <div className="flex justify-between gap-3"><dt className="text-brand-ink/50">{label}</dt><dd className="font-medium text-right truncate">{value}</dd></div>;
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center px-6" onClick={onClose}>
      <div role="dialog" aria-modal="true" className="bg-brand-surface rounded-2xl shadow-sm p-6 max-w-sm w-full" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <span className={`w-11 h-11 rounded-full flex items-center justify-center text-sm font-semibold text-white ${avatarColorFor(resident.name)}`}>{(resident.name || '?')[0]?.toUpperCase()}</span>
            <div><p className="font-display text-base font-semibold">{resident.name}</p><p className="text-xs text-brand-ink/50">{resident.resident_ref}</p></div>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-brand-ink/40 hover:text-brand-ink/70"><IconX size={18} /></button>
        </div>
        <dl className="space-y-2.5 text-sm">
          {row('Email', resident.email || '—')}
          {row('Account', resident.status === 'suspended' ? 'Deactivated' : 'Active')}
          {row('Registered', fmtDay(resident.created_at))}
          {row('Latest check-in', resident.last_check_in ? fmtDay(resident.last_check_in) : 'None yet')}
          {row('Mood that day', resident.recent_mood_level != null ? MOOD_LABELS[resident.recent_mood_level] : '—')}
          {row('Risk case', resident.case_id ? `${PRIORITY[resident.case_priority]?.label} · ${resident.case_status_label}` : 'None')}
        </dl>
        <div className="flex gap-2 mt-5">
          <Link to={`/lgu/risk-alerts?resident=${resident.resident_ref}`} className="flex-1 text-center text-sm font-medium py-2.5 rounded-full border border-brand-ink/20 hover:bg-brand-primary/10 hover:border-brand-primary/50 hover:text-brand-primary transition-colors">View risk alerts</Link>
          <button onClick={onClose} className="flex-1 text-sm font-medium py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark transition-colors">Close</button>
        </div>
      </div>
    </div>
  );
}

function RaiseCaseModal({ resident, onClose, onDone }) {
  const [form, setForm] = useState({ priority: 'moderate', reason: '' });
  const submit = (e) => {
    e.preventDefault();
    confirmAction({
      title: `Raise a risk case for ${resident.name}?`,
      message: 'Your office flags this resident and opens a case you can assign, follow up, and refer. This is recorded in the audit log.',
      details: [{ label: 'Priority', value: PRIORITY[form.priority].label }, { label: 'Reason', value: form.reason || '(none)' }],
      confirmLabel: 'Raise case',
      tone: 'important',
      successMessage: 'Case opened.',
      onConfirm: async () => {
        const r = await send(`/lgu/me/residents/${resident.user_id}/open-case`, 'POST', form);
        if (!r.error) onDone(r.data.case_id);
        return r;
      },
    });
  };
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center px-6" onClick={onClose}>
      <form onSubmit={submit} role="dialog" aria-modal="true" className="bg-brand-surface rounded-2xl shadow-sm p-6 max-w-sm w-full space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <p className="font-display text-lg font-semibold">Raise a risk case</p>
          <button type="button" onClick={onClose} aria-label="Close" className="text-brand-ink/40 hover:text-brand-ink/70"><IconX size={18} /></button>
        </div>
        <p className="text-sm text-brand-ink/60">{resident.name} · {resident.resident_ref}</p>
        <label className="block"><span className="text-xs font-medium text-brand-ink/60">Priority</span>
          <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className="mt-1 w-full rounded-xl border border-brand-ink/15 bg-white px-3 py-2 text-sm">
            <option value="critical">Critical: immediate safety concern</option><option value="high">High: urgent follow-up</option>
            <option value="moderate">Moderate: monitoring and support</option><option value="low">Low: general wellness monitoring</option>
          </select>
        </label>
        <label className="block"><span className="text-xs font-medium text-brand-ink/60">Reason (required; no private conversation details)</span>
          <textarea required rows={3} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="e.g. Reported during a barangay home visit." className="mt-1 w-full rounded-xl border border-brand-ink/15 bg-white px-3 py-2 text-sm" />
        </label>
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose} className="flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5 transition-colors">Cancel</button>
          <button type="submit" disabled={!form.reason.trim()} className="flex-1 text-sm font-semibold py-2.5 rounded-full bg-orange-600 text-white hover:bg-orange-700 transition-colors disabled:opacity-50">Raise case</button>
        </div>
      </form>
    </div>
  );
}

function AccountModal({ resident, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const submit = (e) => {
    e.preventDefault();
    confirmAction({
      title: `Deactivate ${resident.name}'s account?`,
      message: "Are you sure you want to deactivate this resident's account? They will not be able to sign in to OpenUp until it is reactivated. Their records are kept, and this action is recorded in the audit log.",
      details: [{ label: 'Resident', value: `${resident.name} (${resident.resident_ref})` }, { label: 'Reason', value: reason }],
      requireText: 'DEACTIVATE',
      confirmLabel: 'Deactivate account', tone: 'destructive', successMessage: 'Account deactivated.',
      onConfirm: async () => {
        const res = await send(`/lgu/me/residents/${resident.user_id}/status`, 'PATCH', { status: 'suspended', reason });
        if (!res.error) onDone();
        return res;
      },
    });
  };
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center px-6" onClick={onClose}>
      <form onSubmit={submit} role="dialog" aria-modal="true" className="bg-brand-surface rounded-2xl shadow-sm p-6 max-w-sm w-full space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <p className="font-display text-lg font-semibold">Deactivate account</p>
          <button type="button" onClick={onClose} aria-label="Close" className="text-brand-ink/40 hover:text-brand-ink/70"><IconX size={18} /></button>
        </div>
        <p className="text-sm text-brand-ink/60">{resident.name} · {resident.resident_ref}</p>
        <label className="block"><span className="text-xs font-medium text-brand-ink/60">Reason (required, recorded)</span>
          <textarea required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Resident moved out of the barangay." className="mt-1 w-full rounded-xl border border-brand-ink/15 bg-white px-3 py-2 text-sm" />
        </label>
        <div className="flex gap-2 pt-1">
          <button type="button" onClick={onClose} className="flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5 transition-colors">Cancel</button>
          <button type="submit" disabled={!reason.trim()} className="flex-1 text-sm font-semibold py-2.5 rounded-full bg-red-600 text-white hover:bg-red-700 transition-colors disabled:opacity-50">Continue</button>
        </div>
      </form>
    </div>
  );
}

export default LguResidents;
