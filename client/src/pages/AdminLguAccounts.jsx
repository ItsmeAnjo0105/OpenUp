import { useEffect, useMemo, useState } from 'react';
import {
  IconBuildingBank, IconCircleCheck, IconClockExclamation, IconHourglass,
  IconPlus, IconX, IconEye, IconUserOff, IconMapPin, IconPhone, IconCreditCard, IconUsers,
} from '@tabler/icons-react';
import { confirmAction } from '../utils/confirm';
import AdminLayout from '../components/AdminLayout';
import AdminTopBar from '../components/AdminTopBar';
import ConfirmDialog from '../components/ConfirmDialog';
import { API_URL, authHeader } from '../config';
import { playHover, playClick } from '../utils/sound';

// Subscription.status (active / expired / cancelled / inactive) from the real
// Subscription row. "Renewal Due" = active and within 30 days of expiry, and
// "Pending Approval" = a renewal request waiting for an admin -- both come
// from /admin/subscriptions (see the subscription lifecycle on the server).
const STATUS_META = {
  active: { label: 'Active', bg: 'bg-green-100', text: 'text-green-700' },
  expired: { label: 'Expired', bg: 'bg-gray-100', text: 'text-gray-600' },
  past_due: { label: 'Expired', bg: 'bg-gray-100', text: 'text-gray-600' },
  inactive: { label: 'No subscription', bg: 'bg-brand-ink/5', text: 'text-brand-ink/60' },
  cancelled: { label: 'Cancelled', bg: 'bg-red-100', text: 'text-red-700' },
};
const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'renewal_due', label: 'Renewal Due' },
  { key: 'pending_approval', label: 'Pending Approval' },
  { key: 'expired', label: 'Expired' },
  { key: 'deactivated', label: 'Deactivated' },
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;

// Same checks the server enforces, so mistakes are caught before the
// confirmation prompt instead of after it.
function validateAccount({ name, email, password }, { passwordRequired }) {
  const n = String(name || '').trim();
  if (!n) return 'Contact name is required.';
  if (n.length < 2 || n.length > 100) return 'Contact name must be 2–100 characters.';
  if (!EMAIL_RE.test(email.trim())) return 'Enter a valid email address.';
  if (passwordRequired && !password) return 'Password is required.';
  if (password && password.length < MIN_PASSWORD) return `Password must be at least ${MIN_PASSWORD} characters.`;
  return '';
}

function AdminLguAccounts() {
  const [lguAccounts, setLguAccounts] = useState([]);
  const [finance, setFinance] = useState([]);
  const [accReport, setAccReport] = useState([]);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [barangays, setBarangays] = useState([]);
  const [toast, setToast] = useState(null); // { tone: 'success' | 'error', text }

  const [onboardOpen, setOnboardOpen] = useState(false);
  const [onboardForm, setOnboardForm] = useState({ name: '', email: '', password: '', confirm_password: '', barangay_id: '' });
  const [onboardError, setOnboardError] = useState('');
  const [onboardSaving, setOnboardSaving] = useState(false);

  const [viewTarget, setViewTarget] = useState(null);
  const [manageTarget, setManageTarget] = useState(null);
  const [manageForm, setManageForm] = useState({ name: '', email: '', password: '' });
  const [manageError, setManageError] = useState('');
  const [manageSaving, setManageSaving] = useState(false);

  const [personnel, setPersonnel] = useState([]);
  const loadPersonnel = () => fetch(`${API_URL}/admin/lgu-personnel`, { headers: authHeader() })
    .then((r) => (r.ok ? r.json() : null)).then((d) => setPersonnel(d?.personnel || [])).catch(() => {});

  const load = () => {
    loadPersonnel();
    Promise.all([
      fetch(`${API_URL}/admin/lgu-accounts`, { headers: authHeader() }).then((res) => res.json().then((data) => ({ ok: res.ok, data }))),
      fetch(`${API_URL}/admin/subscriptions`, { headers: authHeader() }).then((res) => res.json().then((data) => ({ ok: res.ok, data }))),
      fetch(`${API_URL}/admin/budgets`, { headers: authHeader() }).then((res) => res.json().then((data) => ({ ok: res.ok, data }))),
      fetch(`${API_URL}/admin/accomplishment-report`, { headers: authHeader() }).then((res) => res.json().then((data) => ({ ok: res.ok, data }))),
      fetch(`${API_URL}/barangays`).then((res) => res.json().then((data) => ({ ok: res.ok, data }))),
    ]).then(([lguRes, subRes, budRes, accRes, brgyRes]) => {
      if (brgyRes.ok && Array.isArray(brgyRes.data)) setBarangays(brgyRes.data);
      if (lguRes.ok && Array.isArray(lguRes.data)) setLguAccounts(lguRes.data);
      else setError(lguRes.data?.error || 'Could not load LGU accounts.');

      if (subRes.ok && Array.isArray(subRes.data) && budRes.ok && Array.isArray(budRes.data)) {
        const budgetByBarangay = Object.fromEntries(budRes.data.map((b) => [b.barangay_id, b]));
        setFinance(subRes.data.map((s) => ({ ...s, ...budgetByBarangay[s.barangay_id] })));
      }
      if (accRes.ok && Array.isArray(accRes.data)) setAccReport(accRes.data);
    }).catch(() => setError('Could not reach the server.'));
  };

  useEffect(load, []);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  // One row per barangay that HAS an LGU account -- the stat cards and table
  // are explicitly "LGU accounts", not "every barangay".
  const rows = useMemo(() => lguAccounts.map((l) => {
    const sub = finance.find((f) => f.barangay_id === l.barangay_id);
    const acc = accReport.find((r) => r.barangay_id === l.barangay_id);
    return {
      user_id: l.user_id,
      barangay_id: l.barangay_id,
      barangay_name: l.Barangay?.name || `Barangay #${l.barangay_id}`,
      city: l.Barangay?.city,
      contact_name: l.name,
      contact_number: l.contact_number || null,
      email: l.email,
      account_status: l.status, // 'active' | 'suspended' -- the login itself
      plan: sub?.plan_name || sub?.plan || null,
      plan_price: sub?.price ?? null,
      plan_credits: sub?.care_credits ?? null,
      started_at: sub?.started_at || null,
      expires_at: sub?.expires_at || null,
      days_remaining: sub?.days_remaining ?? null,
      upcoming_plan: sub?.upcoming_plan || null,
      subscription_status: sub?.status === 'past_due' ? 'expired' : (sub?.status || 'inactive'),
      renewal_due: Boolean(sub?.renewal_due),
      pending_approval: sub?.upcoming_status === 'pending',
      renewed_at: sub?.renewed_at || null,
      resident_count: acc?.resident_count ?? 0,
      budget_funded: sub?.total_funded ?? 0,
      budget_spent: sub?.total_spent ?? 0,
      budget_remaining: sub?.remaining ?? 0,
    };
  }), [lguAccounts, finance, accReport]);

  const counts = useMemo(() => ({
    total: rows.length,
    active: rows.filter((r) => r.subscription_status === 'active').length,
    renewal_due: rows.filter((r) => r.renewal_due).length,
    pending_approval: rows.filter((r) => r.pending_approval).length,
    expired: rows.filter((r) => r.subscription_status === 'expired').length,
    deactivated: rows.filter((r) => r.account_status === 'suspended').length,
  }), [rows]);

  const visible = rows
    .filter((r) => {
      if (statusFilter === 'all') return true;
      if (statusFilter === 'deactivated') return r.account_status === 'suspended';
      if (statusFilter === 'renewal_due') return r.renewal_due;
      if (statusFilter === 'pending_approval') return r.pending_approval;
      return r.subscription_status === statusFilter;
    })
    .filter((r) => !search || r.barangay_name.toLowerCase().includes(search.toLowerCase()));

  // Every barangay that doesn't have an LGU login yet (one account per barangay).
  const availableBarangays = barangays
    .filter((b) => !lguAccounts.some((l) => l.barangay_id === b.barangay_id))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));

  const closeOnboard = () => {
    setOnboardOpen(false);
    setOnboardError('');
    setOnboardForm({ name: '', email: '', password: '', confirm_password: '', barangay_id: '' });
  };

  const barangayName = (id) => barangays.find((b) => String(b.barangay_id) === String(id))?.name || 'this barangay';

  const createAccount = async () => {
    setOnboardSaving(true);
    try {
      const res = await fetch(`${API_URL}/admin/lgu-accounts`, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: onboardForm.name.trim(),
          email: onboardForm.email.trim(),
          password: onboardForm.password,
          barangay_id: Number(onboardForm.barangay_id),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setOnboardError(data.error || 'Could not onboard this barangay.'); return; }
      const name = barangayName(onboardForm.barangay_id);
      closeOnboard();
      setToast({ tone: 'success', text: `LGU account created for ${name}.` });
      load();
    } catch {
      setOnboardError('Could not reach the server.');
    } finally {
      setOnboardSaving(false);
    }
  };

  const submitOnboard = (e) => {
    e.preventDefault();
    const err = !onboardForm.barangay_id ? 'Select a barangay.' : validateAccount(onboardForm, { passwordRequired: true });
    if (err) { setOnboardError(err); return; }
    if (onboardForm.password !== onboardForm.confirm_password) { setOnboardError('Passwords do not match.'); return; }
    setOnboardError('');
    setConfirmDialog({
      title: 'Create this LGU account?',
      message: `A login for ${barangayName(onboardForm.barangay_id)} will be created for ${onboardForm.name.trim()} (${onboardForm.email.trim()}). They can sign in to the barangay dashboard right away.`,
      confirmLabel: 'Yes, create account',
      destructive: false,
      onConfirm: createAccount,
    });
  };

  const openManage = (row) => {
    setManageTarget(row);
    setManageForm({ name: row.contact_name || '', email: row.email, password: '' });
    setManageError('');
  };

  const manageChanges = manageTarget ? [
    manageForm.name.trim() !== (manageTarget.contact_name || '') && `contact name to ${manageForm.name.trim()}`,
    manageForm.email.trim().toLowerCase() !== String(manageTarget.email).toLowerCase() && `login email to ${manageForm.email.trim()}`,
    manageForm.password && 'the password',
  ].filter(Boolean) : [];

  const updateAccount = async () => {
    setManageSaving(true);
    try {
      const body = {};
      if (manageForm.name.trim() !== (manageTarget.contact_name || '')) body.name = manageForm.name.trim();
      if (manageForm.email.trim().toLowerCase() !== String(manageTarget.email).toLowerCase()) body.email = manageForm.email.trim();
      if (manageForm.password) body.password = manageForm.password;
      const res = await fetch(`${API_URL}/admin/lgu-accounts/${manageTarget.user_id}`, {
        method: 'PATCH',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setManageError(data.error || 'Could not save changes.'); return; }
      setToast({ tone: 'success', text: `${manageTarget.barangay_name} account updated.` });
      setManageTarget(null);
      load();
    } catch {
      setManageError('Could not reach the server.');
    } finally {
      setManageSaving(false);
    }
  };

  const saveManage = (e) => {
    e.preventDefault();
    const err = validateAccount(manageForm, { passwordRequired: false });
    if (err) { setManageError(err); return; }
    if (manageChanges.length === 0) { setManageError('No changes to save.'); return; }
    setManageError('');
    setConfirmDialog({
      title: 'Save changes to this LGU account?',
      message: `This will change the ${manageChanges.join(', ')} for ${manageTarget.barangay_name}.${
        manageForm.password ? ' The barangay office will need the new password to sign in.' : ''}`,
      confirmLabel: 'Yes, save changes',
      destructive: false,
      onConfirm: updateAccount,
    });
  };

  const setAccountStatus = async (row, status) => {
    try {
      const res = await fetch(`${API_URL}/admin/lgu-accounts/${row.user_id}/status`, {
        method: 'PATCH',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setToast({ tone: 'error', text: data.error || 'Could not update this account.' }); return; }
      setToast({
        tone: 'success',
        text: status === 'deactivated' ? `${row.barangay_name} account deactivated.` : `${row.barangay_name} account reactivated.`,
      });
      setManageTarget(null);
      load();
    } catch {
      setToast({ tone: 'error', text: 'Could not reach the server.' });
    }
  };

  const confirmToggleStatus = (row) => {
    const deactivating = row.account_status !== 'suspended';
    playClick();
    setConfirmDialog({
      title: deactivating ? 'Deactivate this LGU account?' : 'Reactivate this LGU account?',
      message: deactivating
        ? `${row.contact_name} will be signed out and can no longer log in to the ${row.barangay_name} dashboard. Its residents, Care Credits and subscription are kept, and you can reactivate it at any time.`
        : `${row.contact_name} will be able to log in to the ${row.barangay_name} dashboard again.`,
      confirmLabel: deactivating ? 'Yes, deactivate' : 'Yes, reactivate',
      destructive: deactivating,
      onConfirm: () => setAccountStatus(row, deactivating ? 'deactivated' : 'active'),
    });
  };

  const deleteAccount = async (row) => {
    try {
      const res = await fetch(`${API_URL}/admin/users/${row.user_id}`, { method: 'DELETE', headers: authHeader() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setToast({ tone: 'error', text: data.error || 'Could not delete this account.' }); return; }
      setToast({ tone: 'success', text: `${row.barangay_name} LGU login deleted.` });
      setManageTarget(null);
      load();
    } catch {
      setToast({ tone: 'error', text: 'Could not reach the server.' });
    }
  };

  const confirmDelete = (row) => {
    setConfirmDialog({
      title: 'Delete LGU Account',
      message: `This permanently deletes ${row.contact_name}'s login for ${row.barangay_name}. To only block access, use Deactivate instead.`,
      details: [{ label: 'Barangay', value: row.barangay_name }, { label: 'Account', value: row.contact_name }],
      question: 'Are you sure you want to permanently delete this LGU account? This action cannot be undone.',
      requireText: 'DELETE',
      cancelLabel: 'Cancel', confirmLabel: 'Yes, Delete Permanently', tone: 'destructive',
      onConfirm: () => deleteAccount(row),
    });
  };

  return (
    <AdminLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
            <IconBuildingBank size={22} className="text-brand-primary" /> Manage LGU Accounts
          </h1>
          <p className="text-brand-ink/60 text-sm">Onboard, approve, and oversee every barangay account on the platform.</p>
        </div>
        <div className="flex items-center gap-3">
          <AdminTopBar search={search} onSearchChange={setSearch} searchPlaceholder="Search barangay..." />
          <button
            onClick={() => { playClick(); setOnboardOpen(true); }}
            onMouseEnter={playHover}
            className="interactive flex items-center gap-1.5 text-sm font-medium px-4 py-2.5 rounded-full text-white whitespace-nowrap"
            style={{ backgroundColor: '#2b4d3f' }}
          >
            <IconPlus size={16} /> Onboard Barangay
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-red-600 mb-4 mt-4">{error}</p>}

      {toast && (
        <div
          role="status"
          className={`fixed top-5 left-1/2 -translate-x-1/2 z-70 flex items-center gap-2 text-white text-sm font-medium pl-4 pr-2 py-2.5 rounded-full shadow-lg max-w-[calc(100vw-2rem)] ${
            toast.tone === 'error' ? 'bg-red-600' : 'bg-brand-primary'
          }`}
        >
          {toast.tone === 'error' ? <IconX size={16} className="shrink-0" /> : <IconCircleCheck size={16} className="shrink-0" />}
          <span>{toast.text}</span>
          <button onClick={() => setToast(null)} className="p-1 rounded-full hover:bg-white/15" aria-label="Dismiss"><IconX size={14} /></button>
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-6 mb-6">
        <StatCard icon={<IconBuildingBank size={18} />} iconBg="bg-sky-100 text-sky-700" value={counts.total} label="Total LGU accounts" />
        <StatCard icon={<IconCircleCheck size={18} />} iconBg="bg-green-100 text-green-700" value={counts.active} label="Active" />
        <StatCard icon={<IconClockExclamation size={18} />} iconBg="bg-amber-100 text-amber-700" value={counts.renewal_due} label="Renewal due" />
        <StatCard icon={<IconHourglass size={18} />} iconBg="bg-sky-100 text-sky-700" value={counts.pending_approval} label="Pending approval" />
      </div>

      <div className="flex flex-wrap gap-2 mb-5">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => { playClick(); setStatusFilter(f.key); }}
            onMouseEnter={playHover}
            className={`interactive text-xs font-medium px-3.5 py-2 rounded-full ${
              statusFilter === f.key ? 'bg-brand-primary text-white' : 'border border-brand-ink/15 text-brand-ink/70'
            }`}
          >
            {f.label}
            {f.key === 'deactivated' && counts.deactivated > 0 && <span className="ml-1.5 opacity-70">{counts.deactivated}</span>}
          </button>
        ))}
      </div>

      <div className="bg-brand-surface rounded-2xl shadow-sm overflow-hidden">
        <div className="px-5 pt-4 pb-1">
          <h2 className="font-display text-base font-semibold">Barangay / LGU Accounts</h2>
        </div>
        {visible.length === 0 ? (
          <p className="text-sm text-brand-ink/50 p-5">No LGU accounts match this view.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-brand-ink/50 uppercase bg-brand-bg/60">
                  <th className="px-5 py-3 font-medium">Account</th>
                  <th className="px-5 py-3 font-medium">Plan</th>
                  <th className="px-5 py-3 font-medium">Residents</th>
                  <th className="px-5 py-3 font-medium">Last renewed</th>
                  <th className="px-5 py-3 font-medium">Subscription</th>
                  <th className="px-5 py-3 font-medium">Login</th>
                  <th className="px-5 py-3 font-medium"></th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const meta = STATUS_META[r.subscription_status] || STATUS_META.inactive;
                  return (
                    <tr key={r.user_id} className={`border-t border-brand-ink/10 ${r.account_status === 'suspended' ? 'bg-red-50/40' : ''}`}>
                      <td className="px-5 py-3">
                        <p className="font-medium">Barangay {r.barangay_name}</p>
                        <p className="text-xs text-brand-ink/50">{r.contact_name || '—'}</p>
                      </td>
                      <td className="px-5 py-3 text-brand-ink/60 capitalize">{r.plan || '—'}</td>
                      <td className="px-5 py-3 text-brand-ink/60">{r.resident_count}</td>
                      <td className="px-5 py-3 text-brand-ink/60 whitespace-nowrap">
                        {r.renewed_at ? new Date(r.renewed_at).toLocaleDateString('en-PH', { dateStyle: 'medium' }) : '—'}
                      </td>
                      <td className="px-5 py-3">
                        <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${meta.bg} ${meta.text}`}>{meta.label}</span>
                      </td>
                      <td className="px-5 py-3">
                        {r.account_status === 'suspended' ? (
                          <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-red-100 text-red-700 whitespace-nowrap">Deactivated</span>
                        ) : (
                          <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-green-100 text-green-700">Active</span>
                        )}
                      </td>
                      <td className="px-5 py-3 whitespace-nowrap">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => { playClick(); setViewTarget(r); }}
                            onMouseEnter={playHover}
                            className="interactive flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/20"
                          >
                            <IconEye size={13} /> View
                          </button>
                          <button
                            onClick={() => { playClick(); openManage(r); }}
                            onMouseEnter={playHover}
                            className="interactive text-xs font-medium px-3 py-1.5 rounded-full text-white"
                            style={{ backgroundColor: '#2b4d3f' }}
                          >
                            Manage
                          </button>
                          <button
                            onClick={() => confirmToggleStatus(r)}
                            onMouseEnter={playHover}
                            className={`interactive flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border ${
                              r.account_status === 'suspended' ? 'border-brand-primary/40 text-brand-primary' : 'border-red-300 text-red-600'
                            }`}
                          >
                            {r.account_status === 'suspended'
                              ? <><IconCircleCheck size={13} /> Reactivate</>
                              : <><IconUserOff size={13} /> Deactivate</>}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-brand-primary/10 text-brand-ink/70 rounded-2xl p-4 mt-5 text-xs">
        Approving a new LGU account provisions a barangay-scoped dashboard, Care Credits allocation,
        and resident risk registry -- isolated from other barangays' data.
      </div>

      {onboardOpen && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center px-6" onClick={() => !onboardSaving && closeOnboard()}>
          <div className="bg-brand-surface rounded-2xl shadow-sm p-6 max-w-sm w-full" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-1">
              <p className="font-display text-lg font-semibold">Onboard Barangay</p>
              <button onClick={() => !onboardSaving && closeOnboard()} className="text-brand-ink/40 hover:text-brand-ink/70"><IconX size={18} /></button>
            </div>
            <p className="text-sm text-brand-ink/60 mb-4">Creates one login for that barangay's office.</p>

            {onboardError && <p className="text-sm text-red-600 mb-3">{onboardError}</p>}

            <form onSubmit={submitOnboard} className="space-y-3">
              <div>
                <label className="text-xs font-medium text-brand-ink/60 block mb-1">Barangay</label>
                <select
                  required
                  value={onboardForm.barangay_id}
                  onChange={(e) => setOnboardForm({ ...onboardForm, barangay_id: e.target.value })}
                  className="w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm"
                >
                  <option value="" disabled>Select a barangay...</option>
                  {availableBarangays.map((b) => (
                    <option key={b.barangay_id} value={b.barangay_id}>{b.name}{b.city ? ` (${b.city})` : ''}</option>
                  ))}
                </select>
                {availableBarangays.length === 0 && (
                  <p className="text-[11px] text-brand-ink/50 mt-1">Every barangay already has an LGU account.</p>
                )}
              </div>
              <div>
                <label className="text-xs font-medium text-brand-ink/60 block mb-1">Contact name</label>
                <input
                  required maxLength={100} autoComplete="name" placeholder="e.g. Juan Dela Cruz (Barangay Secretary)" value={onboardForm.name}
                  onChange={(e) => setOnboardForm({ ...onboardForm, name: e.target.value })}
                  className="w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm"
                />
                <p className="text-[11px] text-brand-ink/45 mt-1">Phone numbers are managed in each barangay's Emergency Contacts.</p>
              </div>
              <div>
                <label className="text-xs font-medium text-brand-ink/60 block mb-1">Email</label>
                <input
                  type="email" required value={onboardForm.email}
                  onChange={(e) => setOnboardForm({ ...onboardForm, email: e.target.value })}
                  className="w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-brand-ink/60 block mb-1">Password (min. {MIN_PASSWORD} characters)</label>
                <input
                  type="password" required autoComplete="new-password" value={onboardForm.password}
                  onChange={(e) => setOnboardForm({ ...onboardForm, password: e.target.value })}
                  className="w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-brand-ink/60 block mb-1">Confirm password</label>
                <input
                  type="password" required autoComplete="new-password" value={onboardForm.confirm_password}
                  onChange={(e) => setOnboardForm({ ...onboardForm, confirm_password: e.target.value })}
                  className="w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div className="flex gap-2 pt-1">
                <button type="button" onClick={closeOnboard} disabled={onboardSaving} className="interactive flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20">
                  Cancel
                </button>
                <button type="submit" disabled={onboardSaving} className="interactive flex-1 text-sm font-medium py-2.5 rounded-full bg-brand-primary text-white disabled:opacity-60">
                  {onboardSaving ? 'Creating...' : 'Create account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {viewTarget && (
        <BarangayDetails
          row={viewTarget}
          personnel={personnel.filter((p) => p.barangay_id === viewTarget.barangay_id)}
          onPersonnelChanged={loadPersonnel}
          onClose={() => setViewTarget(null)}
          onManage={() => { const r = viewTarget; setViewTarget(null); openManage(r); }}
        />
      )}

      {manageTarget && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center px-6" onClick={() => setManageTarget(null)}>
          <div className="bg-brand-surface rounded-2xl shadow-sm p-6 max-w-sm w-full" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <p className="font-display text-lg font-semibold">Manage {manageTarget.barangay_name}</p>
              <button onClick={() => setManageTarget(null)} className="text-brand-ink/40 hover:text-brand-ink/70"><IconX size={18} /></button>
            </div>

            {manageError && <p className="text-sm text-red-600 mb-3">{manageError}</p>}

            <form onSubmit={saveManage} className="space-y-3 mb-4">
              <div>
                <label className="text-xs font-medium text-brand-ink/60 block mb-1">Contact name</label>
                <input
                  maxLength={100} value={manageForm.name}
                  onChange={(e) => setManageForm({ ...manageForm, name: e.target.value })}
                  className="w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-brand-ink/60 block mb-1">Email</label>
                <input
                  type="email"
                  value={manageForm.email}
                  onChange={(e) => setManageForm({ ...manageForm, email: e.target.value })}
                  className="w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-brand-ink/60 block mb-1">New password (optional)</label>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={manageForm.password}
                  onChange={(e) => setManageForm({ ...manageForm, password: e.target.value })}
                  placeholder="Leave blank to keep the current password"
                  className="w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <button type="submit" disabled={manageSaving} className="interactive w-full text-sm font-medium py-2.5 rounded-full bg-brand-primary text-white disabled:opacity-60">
                {manageSaving ? 'Saving...' : 'Save changes'}
              </button>
            </form>

            <div className="flex gap-2 pt-3 border-t border-brand-ink/10">
              <button
                onClick={() => confirmToggleStatus(manageTarget)}
                className={`interactive flex-1 text-sm font-medium py-2.5 rounded-full border ${
                  manageTarget.account_status === 'suspended' ? 'border-brand-primary/40 text-brand-primary' : 'border-amber-300 text-amber-700'
                }`}
              >
                {manageTarget.account_status === 'suspended' ? 'Reactivate account' : 'Deactivate account'}
              </button>
              <button
                onClick={() => confirmDelete(manageTarget)}
                className="interactive flex-1 text-sm font-medium py-2.5 rounded-full border border-red-300 text-red-600"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />
    </AdminLayout>
  );
}

function StatCard({ icon, iconBg, value, label }) {
  return (
    <div className="interactive-card bg-brand-surface rounded-2xl shadow-sm p-5">
      <span className={`w-9 h-9 rounded-full flex items-center justify-center ${iconBg}`}>{icon}</span>
      <p className="text-xs text-brand-ink/50 mt-3">{label}</p>
      <p className="text-2xl font-semibold mt-0.5">{value}</p>
    </div>
  );
}

const fmtDay = (iso) => (iso ? new Date(iso).toLocaleDateString('en-PH', { dateStyle: 'medium' }) : '—');
const pesoAmt = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;

function Section({ title, icon: Icon, children }) {
  return (
    <section className="rounded-2xl border border-brand-ink/10 p-4">
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-brand-ink/50 flex items-center gap-1.5 mb-2.5"><Icon size={14} /> {title}</h3>
      <dl className="space-y-2 text-sm">{children}</dl>
    </section>
  );
}
function Item({ label, children }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="text-brand-ink/55 shrink-0">{label}</dt>
      <dd className="font-medium text-right min-w-0 break-words">{children}</dd>
    </div>
  );
}

// Everything about one barangay's account at a glance: who to contact, the
// login, the subscription and the Care Credit budget.
// Super Admin oversight of a barangay's GAD / SK personnel (deactivate, never delete).
function PersonnelSection({ personnel, onChanged }) {
  const act = (p, action) => confirmAction({
    title: action === 'deactivate' ? 'Deactivate Personnel' : 'Reactivate Personnel',
    message: action === 'deactivate' ? `${p.name} (${p.role_label}) will no longer be able to sign in. Their history is kept.` : `${p.name} will be able to sign in again.`,
    cancelLabel: 'Go Back', confirmLabel: action === 'deactivate' ? 'Yes, Deactivate' : 'Yes, Reactivate', tone: action === 'deactivate' ? 'warning' : 'neutral',
    onConfirm: async () => {
      const res = await fetch(`${API_URL}/admin/lgu-personnel/${p.user_id}/${action}`, { method: 'POST', headers: authHeader() });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) return { error: d.error || 'Could not update this account.' };
      onChanged();
      return undefined;
    },
  });
  return (
    <Section title={`GAD / SK personnel (${personnel.length})`} icon={IconUsers}>
      {personnel.length === 0 ? <p className="text-xs text-brand-ink/50">None yet. The barangay's LGU Administrator invites them under User Management.</p> : personnel.map((p) => (
        <div key={p.user_id} className="flex items-center justify-between gap-2">
          <div className="min-w-0"><p className="text-sm font-medium truncate">{p.name} <span className="text-xs font-normal text-brand-ink/50">· {p.role_label}</span></p><p className="text-[11px] text-brand-ink/50 truncate">{p.email} · {p.status === 'suspended' ? 'Deactivated' : p.status === 'active' ? 'Active' : 'Invitation pending'}</p></div>
          {p.status === 'suspended'
            ? <button type="button" onClick={() => act(p, 'reactivate')} className="shrink-0 text-xs font-medium px-3 py-1 rounded-full border border-emerald-300 text-emerald-700">Reactivate</button>
            : <button type="button" onClick={() => act(p, 'deactivate')} className="shrink-0 text-xs font-medium px-3 py-1 rounded-full border border-red-300 text-red-600">Deactivate</button>}
        </div>
      ))}
    </Section>
  );
}

function BarangayDetails({ row: r, onClose, onManage, personnel = [], onPersonnelChanged }) {
  const sub = STATUS_META[r.subscription_status] || STATUS_META.inactive;
  const loginActive = r.account_status !== 'suspended';
  const funded = Number(r.budget_funded) || 0;
  const spent = Number(r.budget_spent) || 0;
  const usedPct = funded > 0 ? Math.min(100, Math.round((spent / funded) * 100)) : 0;
  const initials = (r.barangay_name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-3 sm:p-6" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="brgy-details-title" className="bg-brand-surface rounded-3xl shadow-xl w-full max-w-lg max-h-[94vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-start gap-3 p-5 sm:p-6 pb-4 border-b border-brand-ink/10">
          <span className="w-12 h-12 rounded-2xl bg-brand-primary/10 text-brand-primary flex items-center justify-center font-semibold shrink-0">{initials}</span>
          <div className="min-w-0 flex-1">
            <h2 id="brgy-details-title" className="font-display text-xl font-semibold leading-tight">Barangay {r.barangay_name}</h2>
            {r.city && <p className="text-sm text-brand-ink/55 flex items-center gap-1 mt-0.5"><IconMapPin size={14} /> {r.city}</p>}
            <div className="flex flex-wrap gap-1.5 mt-2">
              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${sub.bg} ${sub.text}`}>{sub.label}</span>
              {r.renewal_due && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">Renewal due</span>}
              {r.pending_approval && <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800">Request pending</span>}
              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${loginActive ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>Login {loginActive ? 'active' : 'deactivated'}</span>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-brand-ink/40 hover:text-brand-ink/70 p-1"><IconX size={19} /></button>
        </div>

        <div className="p-5 sm:p-6 space-y-3">
          <Section title="Contact" icon={IconPhone}>
            <Item label="Contact name">{r.contact_name || '—'}</Item>
            <Item label="Email"><a href={`mailto:${r.email}`} className="text-brand-primary hover:underline">{r.email}</a></Item>
            <Item label="Phone numbers"><span className="font-normal text-brand-ink/60">See the barangay's Emergency Contacts</span></Item>
          </Section>

          <Section title="Subscription" icon={IconCreditCard}>
            <Item label="Plan">{r.plan || <span className="text-brand-ink/45">No plan</span>}</Item>
            {r.plan_price != null && <Item label="Price">{pesoAmt(r.plan_price)}{r.plan_credits ? <span className="block text-[11px] font-normal text-brand-ink/50">includes {Number(r.plan_credits).toLocaleString()} Care Credits</span> : null}</Item>}
            <Item label="Started">{fmtDay(r.started_at)}</Item>
            <Item label="Last renewed">{fmtDay(r.renewed_at)}</Item>
            <Item label="Expires">
              {fmtDay(r.expires_at)}
              {r.days_remaining != null && r.subscription_status === 'active' && <span className={`block text-[11px] font-normal ${r.days_remaining <= 30 ? 'text-amber-700' : 'text-brand-ink/50'}`}>{r.days_remaining} day{r.days_remaining === 1 ? '' : 's'} left</span>}
            </Item>
            {r.upcoming_plan && <Item label="Next plan">{r.upcoming_plan}</Item>}
          </Section>

          <PersonnelSection personnel={personnel} onChanged={onPersonnelChanged} />

          <Section title="Residents & Care Credit budget" icon={IconUsers}>
            <Item label="Registered residents">{Number(r.resident_count).toLocaleString()}</Item>
            <div className="pt-1">
              <div className="flex justify-between text-xs text-brand-ink/55 mb-1"><span>{pesoAmt(spent)} spent of {pesoAmt(funded)}</span><span>{usedPct}% used</span></div>
              <div className="h-2 rounded-full bg-brand-ink/5 overflow-hidden" role="progressbar" aria-valuenow={usedPct} aria-valuemin={0} aria-valuemax={100} aria-label="Budget used">
                <div className={`h-full rounded-full ${usedPct >= 90 ? 'bg-red-500' : usedPct >= 70 ? 'bg-amber-500' : 'bg-brand-primary'}`} style={{ width: `${usedPct}%` }} />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2 pt-1">
              {[['Funded', funded], ['Spent', spent], ['Remaining', r.budget_remaining]].map(([k, v]) => (
                <div key={k} className="rounded-xl bg-brand-bg px-3 py-2">
                  <p className="text-[11px] text-brand-ink/50">{k}</p>
                  <p className={`font-semibold tabular-nums ${k === 'Remaining' && Number(v) <= 0 ? 'text-red-600' : ''}`}>{pesoAmt(v)}</p>
                </div>
              ))}
            </div>
          </Section>
        </div>

        <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end px-5 sm:px-6 pb-5 sm:pb-6">
          <button type="button" onClick={onClose} className="text-sm font-medium px-5 py-2.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5">Close</button>
          <button type="button" onClick={onManage} className="text-sm font-semibold px-5 py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">Manage account</button>
        </div>
      </div>
    </div>
  );
}

export default AdminLguAccounts;
