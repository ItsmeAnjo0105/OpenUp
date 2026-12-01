import { useEffect, useState } from 'react';
import { IconShieldCheck, IconExternalLink } from '@tabler/icons-react';
import ConfirmDialog from './ConfirmDialog';
import { API_URL, authHeader } from '../config';
import { CONSENT_EVENT } from './PrivacyConsentGate';

const fmt = (iso) => (iso ? new Date(iso).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

// Profile-page card: shows the user's recorded consent and lets them withdraw it.
function PrivacyConsentCard() {
  const [info, setInfo] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`${API_URL}/consent/me`, { headers: authHeader() })
      .then((res) => res.json())
      .then(setInfo)
      .catch(() => setError('Could not load your consent details.'));
  }, []);

  const withdraw = async () => {
    setError('');
    try {
      const res = await fetch(`${API_URL}/consent/me/withdraw`, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error || 'Could not withdraw consent.'); return; }
      // The consent screen takes over and locks the app until they agree again.
      window.dispatchEvent(new Event(CONSENT_EVENT));
    } catch {
      setError('Could not reach the server.');
    }
  };

  if (info && !info.applies) return null;

  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
      <h2 className="font-display text-lg font-semibold flex items-center gap-2">
        <IconShieldCheck size={19} className="text-brand-primary" /> Privacy &amp; Consent
      </h2>
      {info?.setup_error ? (
        <p className="text-sm text-brand-ink/60 mt-2">{info.setup_error}</p>
      ) : (
        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4 text-sm">
          <div>
            <dt className="text-xs text-brand-ink/50">Status</dt>
            <dd className="font-medium capitalize">{info?.status || '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-brand-ink/50">Policy version</dt>
            <dd className="font-medium">{info?.policy_version || '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-brand-ink/50">Agreed on</dt>
            <dd className="font-medium">{fmt(info?.consented_at)}</dd>
          </div>
        </dl>
      )}
      {error && <p className="text-sm text-red-600 mt-3">{error}</p>}
      <div className="flex flex-wrap items-center gap-3 mt-5">
        <a href="/privacy-policy" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-primary hover:underline">
          View Full Privacy Policy <IconExternalLink size={14} />
        </a>
        {info?.status === 'accepted' && (
          <button
            onClick={() => setDialog({
              title: 'Withdraw your consent?',
              message: 'Features that use your personal information (such as mood check-ins, journals, counseling and messages) will be locked until you agree again. Records that must be kept for legal or safety reasons are not deleted; to request deletion, contact the system administrator.',
              confirmLabel: 'Withdraw consent',
              destructive: true,
              onConfirm: withdraw,
            })}
            className="text-sm font-medium px-4 py-2 rounded-full border border-red-300 text-red-600 hover:bg-red-50"
          >
            Withdraw consent
          </button>
        )}
      </div>
      <ConfirmDialog dialog={dialog} onClose={() => setDialog(null)} />
    </div>
  );
}

export default PrivacyConsentCard;
