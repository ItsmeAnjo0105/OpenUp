import { useEffect, useState } from 'react';
import { IconDiamond, IconInfoCircle } from '@tabler/icons-react';
import { API_URL } from '../config';
import ResidentPlanEditor from './ResidentPlanEditor';

// Super Admin, read-only: residents' personal plans (Basic/Plus/Premium) and
// their transactions. No wellness records are shown here, and there is no way
// to change a resident's plan or act as them. Separate from barangay plans.
const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;
const fDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium' }) : '—');
const PLAN = { plus: 'Plus', premium: 'Premium', basic: 'Basic' };
const STATUS = { active: 'Active', pending_payment: 'Pending Payment', expiring_soon: 'Expiring Soon', cancelled: 'Cancelled', expired: 'Expired', basic: 'Basic' };

function ResidentPlansAdmin() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    fetch(`${API_URL}/admin/resident-subscriptions`).then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => (ok ? setData(d) : setError(d.error || 'Could not load resident plans.')))
      .catch(() => setError('Could not load resident plans.'));
  }, []);

  return (
    <section className="mt-10">
      <h2 className="font-display text-base font-semibold flex items-center gap-2"><IconDiamond size={18} className="text-brand-primary" /> Resident personal plans</h2>
      <p className="text-xs text-brand-ink/55 mb-3">Edit the resident plans below. Members and transactions are read-only. Separate from barangay subscriptions and Care Credits.</p>
      <ResidentPlanEditor />
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!data && !error && <p className="text-sm text-brand-ink/50">Loading…</p>}
      {data?.available === false && <p className="text-sm text-brand-ink/50">Resident subscriptions are not set up yet.</p>}
      {data?.available && (
        <>
          {data.mode === 'demo' && <p className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs text-amber-800"><IconInfoCircle size={14} /> Demo mode — payments are simulated and not real revenue.</p>}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-4">
            {[['Plus members', data.summary.plus], ['Premium members', data.summary.premium], ['Pending payment', data.summary.pending], ['Cancelling', data.summary.cancelling],
              [data.mode === 'demo' ? 'Demo payments this month' : 'Collected this month', peso(data.mode === 'demo' ? data.summary.demo_this_month : data.summary.collected_this_month)]].map(([l, v]) => (
              <div key={l} className="rounded-xl bg-brand-surface shadow-sm p-3"><p className="text-[11px] text-brand-ink/55">{l}</p><p className="font-display text-xl font-semibold">{v}</p></div>
            ))}
          </div>
          <div className="bg-brand-surface rounded-2xl shadow-sm overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead><tr className="border-b border-brand-ink/10 text-left text-[11px] uppercase tracking-wide text-brand-ink/45">
                <th className="px-4 py-2.5">Resident</th><th className="px-4 py-2.5">Item</th><th className="px-4 py-2.5">Amount</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5">Reference</th><th className="px-4 py-2.5">Date</th>
              </tr></thead>
              <tbody>
                {data.payments.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-brand-ink/50">No transactions yet.</td></tr>}
                {data.payments.map((p) => (
                  <tr key={p.payment_id} className="border-b border-brand-ink/[0.06] last:border-0">
                    <td className="px-4 py-2.5">{p.name || `Resident #${p.resident_id}`}</td>
                    <td className="px-4 py-2.5">{PLAN[p.plan]} · {p.kind}</td>
                    <td className="px-4 py-2.5 tabular-nums">{peso(p.amount)}</td>
                    <td className="px-4 py-2.5">{p.status}{p.payment_method === 'demo' ? ' (demo)' : ''}</td>
                    <td className="px-4 py-2.5 text-xs text-brand-ink/60">{p.reference || '—'}</td>
                    <td className="px-4 py-2.5 text-xs text-brand-ink/60">{fDate(p.paid_at || p.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.subscriptions.length > 0 && (
            <p className="mt-2 text-xs text-brand-ink/50">
              {data.subscriptions.map((s) => `${s.name || `#${s.resident_id}`}: ${PLAN[s.entitled_plan]} (${STATUS[s.display_status] || s.display_status}${s.current_period_end ? `, until ${fDate(s.current_period_end)}` : ''})`).join(' · ')}
            </p>
          )}
        </>
      )}
    </section>
  );
}

export default ResidentPlansAdmin;
