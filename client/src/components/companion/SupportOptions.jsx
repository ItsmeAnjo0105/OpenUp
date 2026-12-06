import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconPhone, IconUserHeart, IconLoader2, IconCircleCheck, IconAlertTriangle, IconSettings } from '@tabler/icons-react';
import { API_URL, authHeader } from '../../config';

// Hotlines + the resident's trusted people. A trusted person can be notified
// only if the resident allowed it for that contact (Profile → Trusted contacts);
// the result shown is the real delivery result (sent / not sent), never assumed.
const DEFAULT_HOTLINES = [
  { name: 'Emergency (police, fire, ambulance)', phone: '911' },
  { name: 'NCMH Crisis Hotline (24/7, free)', phone: '1553' },
  { name: 'NCMH Crisis Hotline (mobile)', phone: '0917-899-8727' },
];

function SupportOptions({ incidentId = null, compact = false }) {
  const [hotlines, setHotlines] = useState(DEFAULT_HOTLINES);
  const [contacts, setContacts] = useState(null);
  const [state, setState] = useState({}); // contact_id -> { busy, status, error }

  useEffect(() => {
    fetch(`${API_URL}/me/emergency-contacts`, { headers: authHeader() })
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => {
        if (!Array.isArray(list) || !list.length) return;
        const extra = list.filter((c) => c.phone && !DEFAULT_HOTLINES.some((d) => d.phone === c.phone)).map((c) => ({ name: c.name, phone: c.phone, description: c.description }));
        setHotlines([...DEFAULT_HOTLINES, ...extra].slice(0, 7));
      })
      .catch(() => {});
    fetch(`${API_URL}/trusted-contacts`, { headers: authHeader() })
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setContacts(Array.isArray(d) ? d : []))
      .catch(() => setContacts([]));
  }, []);

  const notify = async (c) => {
    setState((s) => ({ ...s, [c.contact_id]: { busy: true } }));
    try {
      const r = await fetch(`${API_URL}/trusted-contacts/${c.contact_id}/alert`, {
        method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ incident_id: incidentId }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) setState((s) => ({ ...s, [c.contact_id]: { status: 'failed', error: d.error || 'Could not notify them.' } }));
      else setState((s) => ({ ...s, [c.contact_id]: { status: d.status, error: d.error } }));
    } catch { setState((s) => ({ ...s, [c.contact_id]: { status: 'failed', error: 'Could not reach the server.' } })); }
  };

  return (
    <div className={`space-y-3 ${compact ? 'text-sm' : ''}`}>
      <div className="rounded-2xl border border-red-200 bg-red-50/60 p-3.5">
        <p className="text-xs font-semibold uppercase tracking-wide text-red-800 mb-2">Call now if you are in danger</p>
        <ul className="space-y-1.5">
          {hotlines.map((h) => (
            <li key={h.phone} className="flex items-center justify-between gap-2 text-sm">
              <span className="text-red-950/80 min-w-0">{h.name}</span>
              <a href={`tel:${String(h.phone).replace(/[^0-9+]/g, '')}`} className="inline-flex items-center gap-1 font-semibold text-red-700 whitespace-nowrap"><IconPhone size={14} /> {h.phone}</a>
            </li>
          ))}
        </ul>
      </div>

      <div className="rounded-2xl border border-brand-ink/10 p-3.5">
        <p className="text-xs font-semibold uppercase tracking-wide text-brand-ink/55 mb-1 flex items-center gap-1.5"><IconUserHeart size={14} /> Your trusted people</p>
        {contacts === null ? <p className="text-sm text-brand-ink/50">Loading…</p> : contacts.length === 0 ? (
          <p className="text-sm text-brand-ink/60">You haven&apos;t added a trusted person yet. <Link to="/settings?section=profile" className="underline">Add one in your profile</Link> so they can be told when you need support.</p>
        ) : (
          <ul className="space-y-2 mt-1.5">
            {contacts.map((c) => {
              const st = state[c.contact_id] || {};
              const allowed = c.notify_consent !== false; // undefined = before the consent setting existed
              return (
                <li key={c.contact_id} className="text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0"><span className="font-medium">{c.name}</span>{c.relationship ? <span className="text-brand-ink/50"> · {c.relationship}</span> : null}</span>
                    {st.status === 'sent' ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700"><IconCircleCheck size={14} /> Email sent</span>
                    ) : allowed ? (
                      <button type="button" onClick={() => notify(c)} disabled={st.busy} className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-full bg-brand-primary text-white disabled:opacity-60">
                        {st.busy && <IconLoader2 size={13} className="animate-spin" />} {st.status === 'failed' ? 'Try again' : 'Notify'}
                      </button>
                    ) : (
                      <Link to="/settings?section=profile" className="inline-flex items-center gap-1 text-xs text-brand-ink/55 underline"><IconSettings size={13} /> Allow first</Link>
                    )}
                  </div>
                  {st.status === 'failed' && <p className="text-xs text-red-600 mt-1 flex items-start gap-1"><IconAlertTriangle size={13} className="shrink-0 mt-px" /> Not sent: {st.error}{c.phone ? ` You can call them at ${c.phone}.` : ''}</p>}
                  {!allowed && <p className="text-[11px] text-brand-ink/45 mt-0.5">You haven&apos;t allowed OpenUp to contact {c.name} yet.</p>}
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-[11px] text-brand-ink/45 mt-2">They only get a short message that you may need support and the emergency numbers — never what you wrote here.</p>
      </div>
    </div>
  );
}

export default SupportOptions;
