import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconShieldCheck, IconChevronRight } from '@tabler/icons-react';
import { API_URL, authHeader } from '../config';

const fmt = (iso) => (iso ? new Date(iso).toLocaleDateString('en-PH', { dateStyle: 'medium' }) : '—');

// Profile-page summary of the user's consent, linking to Privacy Settings
// where consent, optional permissions, data requests and downloads are managed.
function PrivacyConsentCard() {
  const [info, setInfo] = useState(null);

  useEffect(() => {
    fetch(`${API_URL}/consent/me`, { headers: authHeader() })
      .then((res) => res.json())
      .then(setInfo)
      .catch(() => {});
  }, []);

  if (info && !info.applies) return null;

  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
      <h2 className="font-display text-lg font-semibold flex items-center gap-2">
        <IconShieldCheck size={19} className="text-brand-primary" /> Privacy &amp; Consent
      </h2>
      <p className="text-sm text-brand-ink/60 mt-2">
        {info?.status === 'accepted'
          ? `You agreed to Privacy Policy version ${info.policy_version} on ${fmt(info.consented_at)}.`
          : 'Review your consent and how your information is used.'}
      </p>
      <Link
        to="/privacy-settings"
        className="mt-4 inline-flex items-center gap-1 text-sm font-semibold px-4 py-2 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5"
      >
        Open Privacy Settings <IconChevronRight size={15} />
      </Link>
    </div>
  );
}

export default PrivacyConsentCard;
