import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconAlertTriangle, IconTrash, IconCircleCheck, IconInfoCircle, IconLoader2 } from '@tabler/icons-react';
import { playHover, playClick } from '../utils/sound';
import { showToast } from '../utils/toast';
import { tr } from '../utils/i18n';

// OpenUp's one confirmation dialog, used for every important action.
//
// Pages keep a `dialog` object in state (null when closed) and pass it in:
//   title          action-specific title, e.g. "Delete Journal Entry"
//   message        what will happen
//   details        optional [{ label, value }] describing the item/action
//   question       optional explicit question, e.g. "Are you sure you want to…?"
//   confirmLabel   e.g. "Yes, Delete"            cancelLabel  e.g. "Keep Appointment"
//   tone           'neutral' | 'important' | 'warning' | 'destructive'
//                  (legacy: destructive:false -> important, otherwise destructive)
//   requireText    for irreversible actions: the user must type this word to enable Confirm
//   successMessage shown as a toast after the action succeeds
//   onConfirm      async; throw an Error (or return { error }) to keep the dialog
//                  open and show the message, so the user can retry or go back
//
// Confirm runs the action exactly once (further clicks are ignored while it
// runs); Cancel / Escape / clicking outside close without doing anything.
const TONES = {
  neutral: { button: 'bg-brand-primary hover:bg-brand-primary-dark', icon: IconInfoCircle, iconWrap: 'bg-brand-primary/10 text-brand-primary' },
  important: { button: 'bg-brand-primary hover:bg-brand-primary-dark', icon: IconCircleCheck, iconWrap: 'bg-emerald-50 text-emerald-700' },
  warning: { button: 'bg-amber-600 hover:bg-amber-700', icon: IconAlertTriangle, iconWrap: 'bg-amber-50 text-amber-700' },
  destructive: { button: 'bg-red-600 hover:bg-red-700', icon: IconTrash, iconWrap: 'bg-red-50 text-red-600' },
};

function toneOf(dialog) {
  if (dialog.tone && TONES[dialog.tone]) return dialog.tone;
  return dialog.destructive === false ? 'important' : 'destructive';
}

function ConfirmDialog({ dialog, onClose }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [typed, setTyped] = useState('');
  const running = useRef(false);
  const [shownFor, setShownFor] = useState(null);

  // Reset per dialog (derived during render, not in an effect).
  if (dialog !== shownFor) {
    setShownFor(dialog);
    setError('');
    setTyped('');
  }

  useEffect(() => {
    if (!dialog) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && !running.current) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog, onClose]);

  if (!dialog) return null;

  const tone = toneOf(dialog);
  const t = TONES[tone];
  const Icon = t.icon;
  const needsText = Boolean(dialog.requireText);
  const textOk = !needsText || typed.trim().toLowerCase() === String(dialog.requireText).toLowerCase();

  const handleConfirm = async () => {
    if (running.current || !textOk) return;
    running.current = true;
    playClick();
    setLoading(true);
    setError('');
    try {
      const result = await dialog.onConfirm();
      if (result && typeof result === 'object' && result.error) throw new Error(result.error);
      if (dialog.successMessage) showToast(dialog.successMessage);
      onClose();
    } catch (err) {
      setError(err?.message || 'Something went wrong. Please try again.');
    } finally {
      running.current = false;
      setLoading(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 bg-black/45 z-60 flex items-center justify-center px-4"
      onClick={() => !loading && onClose()}
    >
      <div
        role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message"
        className="bg-white rounded-3xl shadow-2xl p-6 max-w-md w-full"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${t.iconWrap}`}><Icon size={20} /></span>
          <div className="min-w-0 flex-1">
            <p id="confirm-title" className="font-display text-lg font-semibold text-brand-ink leading-snug">{dialog.title}</p>
            {dialog.message && <p id="confirm-message" className="text-sm text-brand-ink/65 mt-1.5 leading-relaxed">{dialog.message}</p>}
          </div>
        </div>

        {dialog.details?.length > 0 && (
          <dl className="mt-4 rounded-2xl bg-brand-bg px-4 py-3 space-y-1.5 text-sm">
            {dialog.details.filter((d) => d && d.value != null && d.value !== '').map((d) => (
              // Long explanations go under their label (one row would squeeze them
              // into a thin right-aligned column on phones); short values stay on one row.
              String(d.value).length > 40 ? (
                <div key={d.label} className="py-0.5">
                  <dt className="text-brand-ink/55 text-xs font-medium">{d.label}</dt>
                  <dd className="text-brand-ink mt-0.5 leading-relaxed wrap-break-word">{d.value}</dd>
                </div>
              ) : (
                <div key={d.label} className="flex justify-between gap-4">
                  <dt className="text-brand-ink/55 shrink-0">{d.label}</dt>
                  <dd className="font-medium text-brand-ink text-right wrap-break-word min-w-0">{d.value}</dd>
                </div>
              )
            ))}
          </dl>
        )}

        {dialog.question && <p className="text-sm font-semibold text-brand-ink mt-4">{dialog.question}</p>}

        {needsText && (
          <label className="block mt-4 text-sm text-brand-ink/70">
            Type <span className="font-semibold text-brand-ink">{dialog.requireText}</span> to confirm
            <input
              value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus disabled={loading}
              className="mt-1.5 w-full border border-brand-ink/20 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-400"
            />
          </label>
        )}

        {error && <p className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2 mt-4">{error}</p>}

        <div className="flex flex-col-reverse sm:flex-row gap-2 mt-6">
          <button
            onClick={() => { playClick(); onClose(); }}
            onMouseEnter={playHover}
            disabled={loading}
            className="interactive sm:flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20 text-brand-ink hover:bg-brand-ink/5 disabled:opacity-60"
          >
            {dialog.cancelLabel || tr('Cancel')}
          </button>
          <button
            onClick={handleConfirm}
            onMouseEnter={playHover}
            disabled={loading || !textOk}
            className={`interactive sm:flex-1 inline-flex items-center justify-center gap-2 text-sm font-semibold py-2.5 rounded-full text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${t.button}`}
          >
            {loading && <IconLoader2 size={16} className="animate-spin" />}
            {loading ? tr('Processing…') : dialog.confirmLabel || tr('Confirm')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default ConfirmDialog;
