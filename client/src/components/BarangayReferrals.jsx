import { useCallback, useEffect, useState } from 'react';
import { IconBuildingCommunity, IconCheck, IconX } from '@tabler/icons-react';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';

// Referrals a barangay office sent to this psychologist (server/riskCases.js).
// Shows only what is needed to respond: the resident's name and reference,
// the barangay and its contact, the priority, and the office's note.
const PRIORITY = {
  critical: 'bg-red-100 text-red-800', high: 'bg-orange-100 text-orange-800',
  moderate: 'bg-amber-100 text-amber-800', low: 'bg-emerald-100 text-emerald-800',
};
const fmt = (iso) => (iso ? new Date(iso).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : '');

function BarangayReferrals() {
  const [rows, setRows] = useState(null);
  const [notes, setNotes] = useState({});

  const load = useCallback(() => {
    fetch(`${API_URL}/psychologists/me/referrals`, { headers: authHeader() })
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setRows(Array.isArray(d) ? d : []))
      .catch(() => setRows([]));
  }, []);
  useEffect(() => { load(); }, [load]);

  const respond = (r, decision) => {
    const note = (notes[r.referral_id] || '').trim();
    confirmAction({
      title: decision === 'accepted' ? 'Accept this referral?' : 'Decline this referral?',
      message: decision === 'accepted'
        ? `Barangay ${r.barangay} will be told you accepted, so they can coordinate next steps with you.`
        : `Barangay ${r.barangay} will be told you declined, so they can refer the resident elsewhere.`,
      details: [{ label: 'Resident', value: `${r.resident_name} (${r.resident_ref})` }, ...(note ? [{ label: 'Your note', value: note }] : [])],
      confirmLabel: decision === 'accepted' ? 'Accept referral' : 'Decline referral',
      tone: decision === 'accepted' ? 'important' : 'warning',
      successMessage: decision === 'accepted' ? 'Referral accepted.' : 'Referral declined.',
      onConfirm: async () => {
        if (decision === 'declined' && !note) return { error: 'Add a short reason in the note box so the barangay can refer elsewhere.' };
        try {
          const res = await fetch(`${API_URL}/psychologists/me/referrals/${r.referral_id}/respond`, {
            method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ decision, note }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) return { error: data.error || 'Could not save your response.' };
          load();
          return undefined;
        } catch {
          return { error: 'Could not reach the server.' };
        }
      },
    });
  };

  if (!rows || rows.length === 0) return null;
  return (
    <section id="referrals" className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6 mb-6 scroll-mt-4">
      <h2 className="font-display text-base font-semibold flex items-center gap-2"><IconBuildingCommunity size={18} className="text-brand-primary" /> Barangay referrals</h2>
      <p className="text-xs text-brand-ink/50 mt-0.5">Residents a barangay office referred to you for support. Coordinate next steps with the barangay contact.</p>
      <ul className="mt-4 divide-y divide-brand-ink/8">
        {rows.map((r) => (
          <li key={r.referral_id} className="py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">{r.resident_name} <span className="text-brand-ink/50 font-normal">· {r.resident_ref} · Barangay {r.barangay}</span></p>
              <span className="flex items-center gap-1.5">
                {r.priority && <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full capitalize ${PRIORITY[r.priority]}`}>{r.priority}</span>}
                <span className="text-[11px] text-brand-ink/55 capitalize">{r.status === 'pending' ? 'Awaiting your reply' : r.status}</span>
              </span>
            </div>
            <p className="text-xs text-brand-ink/50">Sent {fmt(r.created_at)}{r.barangay_contact ? ` · Barangay contact: ${r.barangay_contact}` : ''}</p>
            {r.note && <p className="text-sm text-brand-ink/75 mt-1.5 bg-brand-bg rounded-xl px-3 py-2">{r.note}</p>}
            {r.status === 'pending' ? (
              <div className="mt-2 flex flex-col sm:flex-row gap-2">
                <input value={notes[r.referral_id] || ''} onChange={(e) => setNotes({ ...notes, [r.referral_id]: e.target.value })} placeholder="Note to the barangay (required if declining)" className="flex-1 rounded-xl border border-brand-ink/15 bg-white px-3 py-2 text-sm" />
                <div className="flex gap-1.5">
                  <button onClick={() => respond(r, 'accepted')} className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-2 rounded-full bg-brand-primary text-white"><IconCheck size={14} /> Accept</button>
                  <button onClick={() => respond(r, 'declined')} className="inline-flex items-center gap-1 text-xs font-medium px-3 py-2 rounded-full border border-red-200 text-red-700"><IconX size={14} /> Decline</button>
                </div>
              </div>
            ) : r.response_note && <p className="text-xs text-brand-ink/60 mt-1">Your note: {r.response_note}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default BarangayReferrals;
