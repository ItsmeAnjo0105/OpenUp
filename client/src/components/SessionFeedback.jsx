import { useRef, useState } from 'react';
import { IconX, IconStarFilled, IconStar, IconLock, IconPaperclip, IconFlag, IconTrash } from '@tabler/icons-react';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';

// Private, post-session forms for residents:
//  - FeedbackModal: optional 1-5 stars and/or written feedback, or skip. One per session.
//  - ReportModal: report the psychologist (separate from feedback), with evidence.
// Answers go only to the OpenUp Super Admin team; residents never see ratings
// back, and the psychologist never learns who rated or reported them.

const STAR_WORDS = ['', 'Very poor', 'Poor', 'Okay', 'Good', 'Excellent'];
const ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
const MAX_FILES = 3;
const MAX_MB = 10;

function Shell({ title, subtitle, onClose, busy, children }) {
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-end sm:items-center justify-center sm:px-4" onClick={() => !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className="bg-white rounded-t-3xl sm:rounded-3xl shadow-xl w-full max-w-md p-5 sm:p-6 max-h-[92dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-display text-xl font-semibold">{title}</p>
            {subtitle && <p className="text-sm text-brand-ink/60 mt-0.5">{subtitle}</p>}
          </div>
          <button onClick={onClose} disabled={busy} aria-label="Close" className="text-brand-ink/40 hover:text-brand-ink/70 shrink-0"><IconX size={20} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

const PrivacyNote = ({ children }) => (
  <p className="text-xs text-brand-ink/60 bg-brand-bg rounded-xl px-3 py-2.5 mt-4 flex items-start gap-2">
    <IconLock size={14} className="shrink-0 mt-px text-brand-primary" /> <span>{children}</span>
  </p>
);

export function FeedbackModal({ booking, psychologistName, onClose, onDone, onReport }) {
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');

  const send = async (skip) => {
    if (!skip && !rating && !text.trim()) { setError('Choose a star rating or write some feedback — or tap Skip.'); return; }
    setBusy(skip ? 'skip' : 'send'); setError('');
    try {
      const res = await fetch(`${API_URL}/bookings/${booking.booking_id}/feedback`, {
        method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify(skip ? { skip: true } : { rating: rating || null, feedback: text.trim() || null }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok && res.status !== 409) { setError(d.error || 'Could not send your feedback.'); setBusy(null); return; }
      onDone(skip);
    } catch {
      setError('Could not reach the server.'); setBusy(null);
    }
  };
  const shown = hover || rating;

  return (
    <Shell title="How was your session?" subtitle={`With ${psychologistName}`} onClose={onClose} busy={Boolean(busy)}>
      <div className="mt-5">
        <p className="text-sm font-medium text-brand-ink">Your rating <span className="text-brand-ink/45 font-normal">(optional)</span></p>
        <div className="flex items-center gap-1 mt-2" role="radiogroup" aria-label="Rating" onMouseLeave={() => setHover(0)}>
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} star${n > 1 ? 's' : ''}`}
              onClick={() => setRating(rating === n ? 0 : n)} onMouseEnter={() => setHover(n)}
              className="p-1 rounded-lg hover:bg-amber-50 transition-colors"
            >
              {n <= shown ? <IconStarFilled size={30} className="text-amber-400" /> : <IconStar size={30} className="text-brand-ink/25" />}
            </button>
          ))}
          <span className="text-sm text-brand-ink/60 ml-2 min-w-[5rem]">{STAR_WORDS[shown]}</span>
        </div>
      </div>
      <label className="block mt-4">
        <span className="text-sm font-medium text-brand-ink">Feedback <span className="text-brand-ink/45 font-normal">(optional)</span></span>
        <textarea
          value={text} onChange={(e) => setText(e.target.value.slice(0, 2000))} rows={4}
          placeholder="What went well? What could be better?"
          className="mt-1.5 w-full border border-brand-ink/15 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-primary/30 resize-y"
        />
        <span className="block text-right text-[11px] text-brand-ink/40">{text.length}/2000</span>
      </label>
      <PrivacyNote>Private. Only the OpenUp admin team reads ratings and feedback, to keep care quality high. Your psychologist won't see who wrote it, and ratings are never shown publicly. You can respond once per session.</PrivacyNote>
      {error && <p className="text-sm text-red-600 mt-3">{error}</p>}
      <div className="flex flex-col-reverse sm:flex-row gap-2 mt-4">
        <button onClick={() => send(true)} disabled={Boolean(busy)} className="sm:flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20 text-brand-ink/70 hover:bg-brand-ink/5 disabled:opacity-60">
          {busy === 'skip' ? 'Skipping…' : 'Skip'}
        </button>
        <button onClick={() => send(false)} disabled={Boolean(busy)} className="sm:flex-1 text-sm font-semibold py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark disabled:opacity-60">
          {busy === 'send' ? 'Sending…' : 'Send privately'}
        </button>
      </div>
      {onReport && (
        <button onClick={onReport} disabled={Boolean(busy)} className="w-full mt-3 text-xs font-medium text-red-600 hover:underline inline-flex items-center justify-center gap-1">
          <IconFlag size={13} /> Something wrong? Report this psychologist instead
        </button>
      )}
    </Shell>
  );
}

export function ReportModal({ booking, psychologistName, reasons, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [text, setText] = useState('');
  const [files, setFiles] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  const reasonLabel = reasons.find((r) => r.value === reason)?.label;

  const addFiles = (list) => {
    setError('');
    const next = [...files];
    for (const f of list) {
      if (next.length >= MAX_FILES) { setError(`You can attach up to ${MAX_FILES} files.`); break; }
      if (!/\.(pdf|jpe?g|png)$/i.test(f.name)) { setError(`"${f.name}" isn't a PDF, JPG or PNG file.`); continue; }
      if (f.size > MAX_MB * 1024 * 1024) { setError(`"${f.name}" is larger than ${MAX_MB} MB.`); continue; }
      next.push(f);
    }
    setFiles(next);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!reason) { setError('Choose a reason for the report.'); return; }
    if (text.trim().length < 10) { setError('Please describe what happened (at least 10 characters).'); return; }
    setError('');
    setBusy(true);
    await confirmAction({
      title: 'Submit this report?',
      message: 'The OpenUp admin team will review it carefully and may contact you for more details. A psychologist is never penalised until the report has been properly reviewed.',
      details: [
        { label: 'Psychologist', value: psychologistName },
        { label: 'Reason', value: reasonLabel },
        { label: 'Evidence', value: files.length ? `${files.length} file${files.length > 1 ? 's' : ''}` : 'None' },
      ],
      question: 'Your report is confidential: the psychologist will not see your identity or what you wrote.',
      confirmLabel: 'Submit report', cancelLabel: 'Go back', tone: 'warning',
      onConfirm: async () => {
        const fd = new FormData();
        fd.append('reason', reason);
        fd.append('description', text.trim());
        for (const f of files) fd.append('evidence', f);
        try {
          const res = await fetch(`${API_URL}/bookings/${booking.booking_id}/report`, { method: 'POST', headers: authHeader(), body: fd });
          const d = await res.json().catch(() => ({}));
          if (!res.ok) return { error: d.error || 'Could not submit your report.' };
          onDone(d.reference_no);
          return undefined;
        } catch {
          return { error: 'Could not reach the server.' };
        }
      },
    });
    setBusy(false);
  };

  return (
    <Shell title="Report psychologist" subtitle={`${psychologistName} · confidential`} onClose={onClose} busy={busy}>
      <form onSubmit={submit} className="mt-4 space-y-4">
        <label className="block">
          <span className="text-sm font-medium text-brand-ink">Reason</span>
          <select
            value={reason} onChange={(e) => setReason(e.target.value)} required
            className="mt-1.5 w-full border border-brand-ink/15 rounded-xl px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-brand-primary/30"
          >
            <option value="">Choose a reason…</option>
            {reasons.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="text-sm font-medium text-brand-ink">What happened?</span>
          <textarea
            value={text} onChange={(e) => setText(e.target.value.slice(0, 4000))} rows={5} required
            placeholder="Describe what happened, when, and anything else that would help the review."
            className="mt-1.5 w-full border border-brand-ink/15 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-primary/30 resize-y"
          />
          <span className="block text-right text-[11px] text-brand-ink/40">{text.length}/4000</span>
        </label>
        <div>
          <p className="text-sm font-medium text-brand-ink">Supporting evidence <span className="text-brand-ink/45 font-normal">(optional)</span></p>
          <p className="text-xs text-brand-ink/50">Screenshots or documents · PDF, JPG or PNG · up to {MAX_FILES} files, {MAX_MB} MB each</p>
          {files.length > 0 && (
            <ul className="mt-2 space-y-1.5">
              {files.map((f, i) => (
                <li key={`${f.name}-${i}`} className="flex items-center gap-2 text-sm bg-brand-bg rounded-xl px-3 py-2">
                  <IconPaperclip size={15} className="text-brand-ink/50 shrink-0" />
                  <span className="truncate flex-1 min-w-0">{f.name}</span>
                  <span className="text-xs text-brand-ink/45 shrink-0">{(f.size / 1024 / 1024).toFixed(1)} MB</span>
                  <button type="button" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`} className="text-brand-ink/40 hover:text-red-600 shrink-0"><IconTrash size={15} /></button>
                </li>
              ))}
            </ul>
          )}
          {files.length < MAX_FILES && (
            <button type="button" onClick={() => inputRef.current?.click()} className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-full border border-dashed border-brand-ink/25 text-brand-ink/70 hover:bg-brand-ink/5">
              <IconPaperclip size={15} /> Attach files
            </button>
          )}
          <input ref={inputRef} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { addFiles([...e.target.files]); e.target.value = ''; }} />
        </div>
        <PrivacyNote>Confidential. Only authorized OpenUp Super Admins can read reports and open evidence. Reporting is separate from rating — you can report even if you skipped feedback.</PrivacyNote>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex flex-col-reverse sm:flex-row gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="sm:flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20 text-brand-ink/70 hover:bg-brand-ink/5">Cancel</button>
          <button type="submit" disabled={busy} className="sm:flex-1 text-sm font-semibold py-2.5 rounded-full bg-red-600 text-white hover:bg-red-700 disabled:opacity-60 inline-flex items-center justify-center gap-1.5">
            <IconFlag size={15} /> Review & submit
          </button>
        </div>
      </form>
    </Shell>
  );
}
