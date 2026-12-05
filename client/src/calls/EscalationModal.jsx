import { useEffect, useState } from 'react';
import { IconUrgent, IconPhone, IconLoader2, IconCircleCheck, IconX } from '@tabler/icons-react';
import { API_URL, authHeader } from '../config';

// Emergency escalation from a counseling call (psychologist only). Two steps:
// fill in what is happening, then confirm. Nothing is sent before that, and
// OpenUp never calls emergency services by itself -- the psychologist is shown
// the numbers to call.
function EscalationModal({ bookingId, clientName, onClose }) {
  const [info, setInfo] = useState(null); // { contacts, reasons }
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [location, setLocation] = useState('');
  const [immediate, setImmediate] = useState(true);
  const [step, setStep] = useState('form'); // form | confirm | sending | done
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`${API_URL}/emergency/contacts`, { headers: authHeader() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setInfo(d || { contacts: [{ label: 'National Emergency Hotline', number: '911' }, { label: 'NCMH Crisis Hotline', number: '1553' }], reasons: { other: 'Immediate danger' } }))
      .catch(() => setInfo({ contacts: [{ label: 'National Emergency Hotline', number: '911' }, { label: 'NCMH Crisis Hotline', number: '1553' }], reasons: { other: 'Immediate danger' } }));
  }, []);

  const valid = reason && note.trim().length >= 10;
  const send = async () => {
    setStep('sending'); setError('');
    try {
      const r = await fetch(`${API_URL}/bookings/${bookingId}/escalate`, {
        method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason, note: note.trim(), location: location.trim(), immediate_danger: immediate, source: 'call' }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Could not record the escalation.');
      setStep('done');
    } catch (e) { setError(e.message === 'Failed to fetch' ? 'Could not reach the server.' : e.message); setStep('confirm'); }
  };

  const contacts = (
    <div className="rounded-xl bg-red-50 border border-red-200 p-3">
      <p className="text-xs font-semibold text-red-800 mb-1.5">Emergency numbers (call directly if there is immediate danger)</p>
      <ul className="space-y-1">
        {(info?.contacts || []).map((c) => (
          <li key={c.label} className="flex items-center justify-between gap-2 text-sm">
            <span className="text-red-900/80">{c.label}</span>
            <a href={`tel:${String(c.number).split('/')[0].replace(/[^0-9+]/g, '')}`} className="inline-flex items-center gap-1 font-semibold text-red-700 whitespace-nowrap"><IconPhone size={14} /> {c.number}</a>
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <div className="fixed inset-0 z-[80] bg-black/50 flex items-center justify-center p-3" onClick={() => step !== 'sending' && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="esc-title" className="bg-brand-surface rounded-3xl shadow-2xl w-full max-w-lg max-h-[94vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 p-5 pb-3">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-2xl bg-red-100 text-red-700 flex items-center justify-center"><IconUrgent size={21} /></span>
            <div>
              <h2 id="esc-title" className="font-display text-lg font-semibold">Escalate to emergency services</h2>
              <p className="text-xs text-brand-ink/55">For {clientName || 'your client'} · this session</p>
            </div>
          </div>
          {step !== 'sending' && <button type="button" onClick={onClose} aria-label="Close" className="text-brand-ink/40 p-1"><IconX size={19} /></button>}
        </div>

        <div className="px-5 pb-5 space-y-3">
          {step === 'done' ? (
            <>
              <p className="flex items-start gap-2 text-sm text-emerald-800 bg-emerald-50 rounded-xl p-3"><IconCircleCheck size={18} className="shrink-0" /> Escalation recorded. OpenUp admins and the client's barangay have been alerted for follow-up.</p>
              {contacts}
              <p className="text-xs text-brand-ink/55">OpenUp has not called emergency services for you. If your client is in danger, call the numbers above now and stay with them on the call if you can.</p>
              <button type="button" onClick={onClose} className="w-full text-sm font-semibold py-2.5 rounded-full bg-brand-primary text-white">Back to the call</button>
            </>
          ) : step === 'form' ? (
            <>
              {contacts}
              <label className="block text-sm font-medium">Reason <span className="text-red-600">*</span>
                <select value={reason} onChange={(e) => setReason(e.target.value)} className="mt-1 w-full border border-brand-ink/15 rounded-xl px-3 py-2 text-sm bg-brand-surface">
                  <option value="">Choose…</option>
                  {Object.entries(info?.reasons || {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <label className="block text-sm font-medium">What is happening <span className="text-red-600">*</span>
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} placeholder="What the client said or did, and any risk you see…"
                  className="mt-1 w-full border border-brand-ink/15 rounded-xl px-3 py-2 text-sm resize-none bg-brand-surface" />
              </label>
              <label className="block text-sm font-medium">Client's current location (if known)
                <input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={300} placeholder="e.g. at home in Barangay Inayawan"
                  className="mt-1 w-full border border-brand-ink/15 rounded-xl px-3 py-2 text-sm bg-brand-surface" />
              </label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={immediate} onChange={(e) => setImmediate(e.target.checked)} className="accent-red-600 w-4 h-4" /> The client is in immediate danger</label>
              <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end pt-1">
                <button type="button" onClick={onClose} className="text-sm font-medium px-5 py-2.5 rounded-full border border-brand-ink/20">Cancel</button>
                <button type="button" disabled={!valid} onClick={() => setStep('confirm')} className="text-sm font-semibold px-5 py-2.5 rounded-full bg-red-600 text-white disabled:opacity-45">Continue</button>
              </div>
            </>
          ) : (
            <>
              <div className="text-sm space-y-1.5 bg-brand-bg rounded-xl p-3">
                <p><span className="text-brand-ink/55">Reason:</span> {info?.reasons?.[reason]}</p>
                <p><span className="text-brand-ink/55">Immediate danger:</span> {immediate ? 'Yes' : 'No'}</p>
                {location && <p><span className="text-brand-ink/55">Location:</span> {location}</p>}
                <p className="whitespace-pre-wrap"><span className="text-brand-ink/55">Details:</span> {note}</p>
              </div>
              <p className="text-sm">Confirming records this escalation and alerts the OpenUp admins and the client's barangay right away. It does <strong>not</strong> call emergency services automatically.</p>
              {error && <p role="alert" className="text-sm text-red-600 bg-red-50 rounded-xl px-3 py-2">{error}</p>}
              <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end">
                <button type="button" onClick={() => setStep('form')} disabled={step === 'sending'} className="text-sm font-medium px-5 py-2.5 rounded-full border border-brand-ink/20">Back</button>
                <button type="button" onClick={send} disabled={step === 'sending'} className="inline-flex items-center justify-center gap-1.5 text-sm font-semibold px-5 py-2.5 rounded-full bg-red-600 text-white disabled:opacity-60">
                  {step === 'sending' && <IconLoader2 size={15} className="animate-spin" />} Confirm escalation
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default EscalationModal;
