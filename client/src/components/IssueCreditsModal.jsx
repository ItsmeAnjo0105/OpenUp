import { useEffect, useMemo, useState } from 'react';
import { IconX, IconSearch, IconSortAscendingLetters, IconSortDescendingLetters, IconCircleCheck, IconUser, IconUsers, IconLoader2 } from '@tabler/icons-react';
import { API_URL, authHeader, getStoredUser } from '../config';
import { confirmAction } from '../utils/confirm';

// Shared by the LGU Dashboard's quick action and the OpenUp Care Credits page.
// Always scoped server-side to the caller's own barangay (POST /lgu/me/care-credits/issue),
// which also checks the subscription and the remaining allocation.
//
// One resident: search by name or email, A–Z / Z–A, pick exactly one (only
// active accounts), see their details, enter the amount, confirm.
// Every resident: the same amount to each active resident in the barangay.
const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`;
const STATUS_CLS = { active: 'bg-emerald-50 text-emerald-700', suspended: 'bg-amber-50 text-amber-800', deactivated: 'bg-red-50 text-red-700' };

function IssueCreditsModal({ barangay, onClose, onIssued }) {
  const me = getStoredUser();
  const [residents, setResidents] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [mode, setMode] = useState('one'); // 'one' | 'all'
  const [query, setQuery] = useState('');
  const [sortAsc, setSortAsc] = useState(true);
  const [selectedId, setSelectedId] = useState(null);
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);

  useEffect(() => {
    fetch(`${API_URL}/lgu/me/residents`, { headers: authHeader() })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => { if (ok && Array.isArray(data)) setResidents(data); else setLoadError(data?.error || 'Could not load residents.'); })
      .catch(() => setLoadError('Could not reach the server.'));
  }, []);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const rows = (residents || []).filter((r) => !q || (r.name || '').toLowerCase().includes(q) || (r.email || '').toLowerCase().includes(q) || String(r.user_id) === q);
    rows.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'en', { sensitivity: 'base' }) * (sortAsc ? 1 : -1));
    return rows;
  }, [residents, query, sortAsc]);
  const selected = (residents || []).find((r) => r.user_id === selectedId) || null;
  const activeCount = (residents || []).filter((r) => String(r.status || 'active').toLowerCase() === 'active').length;
  const amt = Number(amount);
  const amountOk = amt > 0 && amt <= 100000 && Math.round(amt * 100) === amt * 100;
  const canSubmit = amountOk && (mode === 'all' ? activeCount > 0 : Boolean(selected));

  const issue = async () => {
    setError('');
    const res = await fetch(`${API_URL}/lgu/me/care-credits/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader() },
      body: JSON.stringify({ amount: amt, resident_id: mode === 'one' ? selected.user_id : undefined }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { setError(body.error || 'Could not issue credits.'); return { error: body.error || 'Could not issue credits.' }; }
    setDone({ ...body, who: mode === 'one' ? selected.name : `${body.credits_issued ?? activeCount} residents` });
    return undefined;
  };

  const review = (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    confirmAction({
      title: 'Issue Care Credits',
      message: 'The Care Credits will be added to the resident account(s) and deducted from your barangay allocation.',
      details: [
        { label: 'Recipient', value: mode === 'one' ? `${selected.name} (${selected.email})` : `Every active resident in ${barangay.name} (${activeCount})` },
        { label: mode === 'one' ? 'Amount' : 'Amount per resident', value: peso(amt) },
        ...(mode === 'all' ? [{ label: 'Total', value: peso(amt * activeCount) }] : []),
        { label: 'Issued by', value: `${me?.name || 'Your account'} · Barangay ${barangay.name}` },
      ],
      question: 'Are you sure you want to issue these Care Credits?',
      cancelLabel: 'Go Back', confirmLabel: 'Yes, Issue Credits', tone: 'important',
      onConfirm: issue,
    });
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-3 sm:p-6" onClick={onClose}>
      <div className="bg-brand-surface rounded-2xl shadow-xl w-full max-w-lg max-h-[94vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 pt-5">
          <p className="font-display text-lg font-semibold">Issue Care Credits</p>
          <button onClick={onClose} aria-label="Close" className="text-brand-ink/40 hover:text-brand-ink/70"><IconX size={18} /></button>
        </div>
        <p className="text-sm text-brand-ink/60 px-5 mb-3">Funds come out of Barangay {barangay.name}&apos;s allocation.</p>

        {done ? (
          <div className="px-5 pb-5 space-y-3">
            <p className="flex items-start gap-2 text-sm text-emerald-800 bg-emerald-50 rounded-xl p-3"><IconCircleCheck size={18} className="shrink-0" /> Issued {peso(done.total_amount)} in Care Credits to {done.who}.</p>
            <dl className="text-sm grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 bg-brand-bg rounded-xl p-3">
              <dt className="text-brand-ink/55">Reference</dt><dd className="font-mono">{done.reference}</dd>
              <dt className="text-brand-ink/55">Issued by</dt><dd>{done.issued_by || me?.name}</dd>
              <dt className="text-brand-ink/55">Date</dt><dd>{new Date().toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}</dd>
            </dl>
            <button type="button" onClick={() => onIssued()} className="w-full text-sm font-semibold py-2.5 rounded-full bg-brand-primary text-white">Done</button>
          </div>
        ) : (
          <form onSubmit={review} className="flex flex-col min-h-0 flex-1">
            <div className="px-5 flex gap-1 bg-brand-ink/5 rounded-full p-1 mx-5 mb-3" role="tablist">
              {[['one', 'One resident', IconUser], ['all', 'Every resident', IconUsers]].map(([k, label, Icon]) => (
                <button key={k} type="button" role="tab" aria-selected={mode === k} onClick={() => setMode(k)}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 text-sm font-medium py-1.5 rounded-full ${mode === k ? 'bg-brand-surface shadow-sm' : 'text-brand-ink/55'}`}>
                  <Icon size={15} /> {label}
                </button>
              ))}
            </div>

            {mode === 'one' && (
              <div className="px-5 flex flex-col min-h-0 flex-1">
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <IconSearch size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-brand-ink/40" />
                    <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name or email" aria-label="Search residents"
                      className="w-full border border-brand-ink/15 rounded-full pl-9 pr-3 py-2 text-sm bg-brand-surface" />
                  </div>
                  <button type="button" onClick={() => setSortAsc((v) => !v)} aria-label={sortAsc ? 'Sorted A to Z' : 'Sorted Z to A'}
                    className="shrink-0 inline-flex items-center gap-1 text-xs font-medium px-3 rounded-full border border-brand-ink/15">
                    {sortAsc ? <IconSortAscendingLetters size={16} /> : <IconSortDescendingLetters size={16} />} {sortAsc ? 'A–Z' : 'Z–A'}
                  </button>
                </div>
                <div className="mt-2 border border-brand-ink/10 rounded-xl overflow-y-auto max-h-56 min-h-24" role="listbox" aria-label="Residents">
                  {!residents && !loadError && <p className="text-sm text-brand-ink/50 p-3 flex items-center gap-2"><IconLoader2 size={15} className="animate-spin" /> Loading residents…</p>}
                  {loadError && <p className="text-sm text-red-600 p-3">{loadError}</p>}
                  {residents && list.length === 0 && <p className="text-sm text-brand-ink/50 p-3">{query ? 'No resident matches that search.' : 'No residents are registered in your barangay yet.'}</p>}
                  {list.map((r) => {
                    const st = String(r.status || 'active').toLowerCase();
                    const usable = st === 'active';
                    const isSel = r.user_id === selectedId;
                    return (
                      <button key={r.user_id} type="button" role="option" aria-selected={isSel} disabled={!usable} onClick={() => setSelectedId(r.user_id)}
                        className={`w-full text-left px-3 py-2 flex items-center gap-3 border-b border-brand-ink/5 last:border-0 ${isSel ? 'bg-brand-primary/10' : usable ? 'hover:bg-brand-ink/5' : 'opacity-50 cursor-not-allowed'}`}>
                        <span className={`w-4 h-4 rounded-full border-2 shrink-0 ${isSel ? 'border-brand-primary bg-brand-primary' : 'border-brand-ink/25'}`} />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium truncate">{r.name || 'Resident'}</span>
                          <span className="block text-xs text-brand-ink/50 truncate">{r.email} · Barangay {barangay.name}</span>
                        </span>
                        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full capitalize ${STATUS_CLS[st] || 'bg-brand-ink/5'}`}>{st}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-brand-ink/45 mt-1">{residents ? `${list.length} of ${residents.length} residents` : ''}</p>
                {selected && (
                  <div className="mt-2 rounded-xl bg-brand-bg p-3 text-sm">
                    <p className="text-xs text-brand-ink/50">Selected resident</p>
                    <p className="font-semibold">{selected.name}</p>
                    <p className="text-xs text-brand-ink/60">{selected.email} · Barangay {barangay.name} · Joined {new Date(selected.created_at).toLocaleDateString('en-PH', { dateStyle: 'medium' })}</p>
                  </div>
                )}
              </div>
            )}
            {mode === 'all' && (
              <p className="px-5 text-sm text-brand-ink/65">Each of the {activeCount} active residents in Barangay {barangay.name} receives the amount below.</p>
            )}

            <div className="px-5 pt-3">
              <label className="text-xs font-medium text-brand-ink/60 block mb-1" htmlFor="cc-amount">{mode === 'all' ? 'Amount per resident (₱)' : 'Care Credit amount (₱)'}</label>
              <input id="cc-amount" type="number" min="1" max="100000" step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)}
                className="w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm bg-brand-surface" />
              {amount && !amountOk && <p className="text-xs text-red-600 mt-1">Enter an amount from ₱1 to ₱100,000.</p>}
            </div>
            {error && <p role="alert" className="text-sm text-red-600 mx-5 mt-3 bg-red-50 rounded-lg px-3 py-2">{error}</p>}
            <div className="flex gap-2 p-5">
              <button type="button" onClick={onClose} className="interactive flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20">Cancel</button>
              <button type="submit" disabled={!canSubmit} className="interactive flex-1 text-sm font-semibold py-2.5 rounded-full bg-brand-primary text-white disabled:opacity-50">Review &amp; issue</button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export default IssueCreditsModal;
