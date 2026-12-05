import { useEffect, useState } from 'react';
import { IconShieldLock, IconUserShare, IconLoader2, IconX } from '@tabler/icons-react';

const drName = (n) => (/^dr\.?\s/i.test(n || '') ? n : `Dr. ${n}`);
// Same wording the server records (identityStatement in server/index.js).
const identityStatement = (psychName) => `I agree to share my identity (my name and the booking details of this request) with ${psychName ? drName(psychName) : 'this psychologist'} for counseling purposes, for this appointment only.`;

// Shown when a resident clicks "Request Appointment". Nothing is sent until
// they tick the (unticked) consent box and press "Agree and Submit Request".
// The consent covers this one appointment with this one psychologist.
function RequestConsentModal({ psychologist, details, onSubmit, onCancel }) {
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const name = psychologist?.User?.name;

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onCancel(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);

  const submit = async () => {
    if (!agreed || busy) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit();
    } catch (err) {
      setError(err.message || 'Could not submit your request. Please try again.');
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/45 flex items-center justify-center p-3 sm:p-6" onClick={() => !busy && onCancel()}>
      <div
        role="dialog" aria-modal="true" aria-labelledby="req-consent-title"
        className="bg-brand-surface rounded-3xl shadow-2xl w-full max-w-lg max-h-[94vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 p-5 sm:p-6 pb-0">
          <div className="flex items-center gap-3">
            <span className="w-11 h-11 rounded-2xl bg-brand-primary/10 text-brand-primary flex items-center justify-center shrink-0"><IconUserShare size={22} /></span>
            <div>
              <h2 id="req-consent-title" className="font-display text-xl font-semibold">Before you send your request</h2>
              <p className="text-xs text-brand-ink/55 mt-0.5">Identity sharing for this appointment</p>
            </div>
          </div>
          <button type="button" onClick={onCancel} disabled={busy} aria-label="Cancel" className="text-brand-ink/40 hover:text-brand-ink/70 p-1"><IconX size={20} /></button>
        </div>

        <div className="p-5 sm:p-6 space-y-4">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm bg-brand-bg rounded-2xl p-4">
            {details.map((d) => (
              <div key={d.label} className="contents">
                <dt className="text-brand-ink/55">{d.label}</dt>
                <dd className="font-medium text-right sm:text-left">{d.value}</dd>
              </div>
            ))}
          </dl>

          <div className="text-sm text-brand-ink/75 leading-relaxed space-y-2">
            <p>
              Booking a counseling session means <strong>{name ? drName(name) : 'the psychologist'}</strong> will see who you are, so they can
              prepare for and provide your care. Once you send this request, they will see your <strong>name</strong> and the
              details of this request (date, time, consultation type and the reason you wrote). If they accept it, your session
              goes ahead as described in My Appointments.
            </p>
            <p className="flex items-start gap-2 text-xs text-brand-ink/60 bg-brand-primary/5 rounded-xl p-3">
              <IconShieldLock size={16} className="text-brand-primary shrink-0 mt-0.5" />
              Your identity is shared only with this psychologist and only for this appointment. Other residents never see it, and it
              isn't used for anything else. No payment is taken now.
            </p>
          </div>

          <label className="flex items-start gap-3 cursor-pointer select-none rounded-2xl border border-brand-ink/15 p-3.5 hover:bg-brand-ink/[0.02]">
            <input
              type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} disabled={busy}
              className="mt-0.5 w-4.5 h-4.5 shrink-0 accent-brand-primary cursor-pointer"
            />
            <span className="text-sm font-medium leading-relaxed">{identityStatement(name)}</span>
          </label>

          {error && <p role="alert" className="text-sm text-red-600 bg-red-50 rounded-xl px-3 py-2">{error}</p>}

          <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end pt-1">
            <button type="button" onClick={onCancel} disabled={busy} className="text-sm font-medium px-5 py-2.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5 disabled:opacity-50">
              Cancel
            </button>
            <button
              type="button" onClick={submit} disabled={!agreed || busy}
              className="inline-flex items-center justify-center gap-2 text-sm font-semibold px-5 py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {busy && <IconLoader2 size={16} className="animate-spin" />}
              {busy ? 'Sending request…' : 'Agree and Submit Request'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default RequestConsentModal;
