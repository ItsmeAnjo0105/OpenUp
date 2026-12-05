import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconX, IconUserShield, IconLoader2 } from '@tabler/icons-react';

// "Review conditions" before a resident shares their identity with one
// psychologist in Messages. Sharing only happens after they tick the box and
// press "Share my identity".
//   psychologistName, anonymousLabel, onConfirm() (async; throw to show an error), onClose()
function IdentityConsentModal({ psychologistName, anonymousLabel, onConfirm, onClose }) {
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const confirm = async () => {
    setBusy(true); setError('');
    try { await onConfirm(); } catch (e) { setError(e.message || 'Could not update your privacy setting.'); setBusy(false); }
  };

  const who = psychologistName || 'this psychologist';
  const conditions = [
    { t: 'What they will see', d: `Your full name, your barangay and when you joined OpenUp, instead of “${anonymousLabel}”. Your email, phone number, birthdate, mood logs, journals and assessment answers are never shared.` },
    { t: 'Only this psychologist', d: `Your identity is shown to ${who} only. Other psychologists keep seeing you as anonymous unless you share with them too.` },
    { t: 'Confidentiality', d: `${who} must keep your identity and everything you discuss confidential, under the Data Privacy Act and their professional code of ethics.` },
    { t: 'Limits of confidentiality', d: 'If there is a serious risk of harm to you or others, a psychologist may need to act to keep someone safe, as explained in the Privacy Policy.' },
    { t: 'You can change your mind', d: 'You can go back to anonymous at any time. They will no longer see your name from then on, but they may remember what they already saw. A booked session always shows your name to the psychologist providing it.' },
  ];

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-3 sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="identity-title" className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-3xl bg-brand-surface shadow-2xl">
        <div className="flex items-start gap-3 px-6 pt-6">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-brand-primary/10 text-brand-primary"><IconUserShield size={21} /></span>
          <div className="flex-1">
            <h2 id="identity-title" className="font-display text-lg font-semibold">Review conditions</h2>
            <p className="text-sm text-brand-ink/60">Before you share your identity with {who}</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="interactive rounded-full p-1.5 text-brand-ink/40 hover:bg-brand-bg hover:text-brand-ink/70"><IconX size={19} /></button>
        </div>

        <ol className="mx-6 mt-4 flex-1 min-h-0 space-y-3 overflow-y-auto rounded-2xl bg-brand-bg/70 p-4">
          {conditions.map((c, i) => (
            <li key={c.t} className="flex gap-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-primary text-[11px] font-semibold text-white">{i + 1}</span>
              <div>
                <p className="text-sm font-semibold text-brand-ink">{c.t}</p>
                <p className="text-xs leading-relaxed text-brand-ink/65 mt-0.5">{c.d}</p>
              </div>
            </li>
          ))}
        </ol>

        <div className="px-6 pb-6 pt-4">
          <label htmlFor="identity-agree" className="flex cursor-pointer items-start gap-2.5 text-sm text-brand-ink/75">
            <input id="identity-agree" type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#2F5D50]" />
            <span>I have read these conditions and I want to share my identity with {who}.</span>
          </label>
          {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={onClose} disabled={busy} className="interactive rounded-full bg-brand-bg px-5 py-2.5 text-sm font-medium text-brand-ink/70 hover:bg-brand-ink/10">Stay anonymous</button>
            <button
              type="button" onClick={confirm} disabled={!agreed || busy}
              className="interactive inline-flex items-center gap-1.5 rounded-full bg-brand-primary px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary-dark disabled:cursor-not-allowed disabled:opacity-45"
            >
              {busy && <IconLoader2 size={15} className="animate-spin" />} Share my identity
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default IdentityConsentModal;
