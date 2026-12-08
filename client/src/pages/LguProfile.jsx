import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconUserCircle } from '@tabler/icons-react';
import LguLayout from '../components/LguLayout';
import LguTopBar from '../components/LguTopBar';
import { API_URL, authHeader, getStoredUser } from '../config';
import { lguRoleOf } from '../utils/lguAccess';
import { confirmAction } from '../utils/confirm';
import PrivacyConsentCard from '../components/PrivacyConsentCard';
import { playHover, playClick } from '../utils/sound';

function initials(name) {
  return (name || '?').split(' ').map((n) => n[0]).slice(0, 2).join('').toUpperCase();
}

function LguProfile() {
  // The barangay's contact number is managed by the LGU Administrator only.
  const isPersonnel = lguRoleOf(getStoredUser()) !== 'admin';
  const [account, setAccount] = useState(null);
  const [barangay, setBarangay] = useState(null);
  const [form, setForm] = useState({ name: '', email: '', contact_number: '', current_password: '', new_password: '' });
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [saving, setSaving] = useState(false);
  const [savedContact, setSavedContact] = useState('');

  useEffect(() => {
    fetch(`${API_URL}/users/me`, { headers: authHeader() })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (!ok) { setError(data?.error || 'Could not load your account.'); return; }
        setAccount(data);
        setForm((f) => ({ ...f, name: data.name, email: data.email }));
        // The barangay's official contact number (replaces the old "Contact name").
        fetch(`${API_URL}/lgu/me/contact`, { headers: authHeader() })
          .then((res) => (res.ok ? res.json() : null))
          .then((c) => { if (c) { setSavedContact(c.contact_number || ''); setForm((f) => ({ ...f, contact_number: c.contact_number || '' })); } })
          .catch(() => {});
        if (data.barangay_id) {
          fetch(`${API_URL}/barangays`)
            .then((res) => res.json())
            .then((barangays) => { if (Array.isArray(barangays)) setBarangay(barangays.find((b) => b.barangay_id === data.barangay_id)); })
            .catch(() => {});
        }
      })
      .catch(() => setError('Could not reach the server.'));
  }, []);

  const save = async (e) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setSaving(true);
    try {
      if (!isPersonnel && form.contact_number.trim() !== savedContact) {
        const cr = await fetch(`${API_URL}/lgu/me/contact`, {
          method: 'PATCH', headers: { ...authHeader(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ contact_number: form.contact_number.trim() }),
        });
        const cd = await cr.json().catch(() => ({}));
        if (!cr.ok) { setError(cd.error || 'Could not save the contact number.'); setSaving(false); return; }
        setSavedContact(cd.contact_number); setForm((f) => ({ ...f, contact_number: cd.contact_number }));
      }
      const payload = { name: form.name, email: form.email };
      if (form.new_password) {
        payload.current_password = form.current_password;
        payload.new_password = form.new_password;
      }
      const res = await fetch(`${API_URL}/users/me`, {
        method: 'PATCH',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not save changes.');
        setSaving(false);
        return;
      }
      setAccount(data);
      setForm((f) => ({ ...f, current_password: '', new_password: '' }));
      setSuccess('Saved.');

      const storedUser = JSON.parse(localStorage.getItem('openup_user') || 'null');
      if (storedUser) {
        localStorage.setItem('openup_user', JSON.stringify({ ...storedUser, name: data.name, email: data.email }));
      }
      setSaving(false);
    } catch {
      setError('Could not reach the server.');
      setSaving(false);
    }
  };

  return (
    <LguLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
            <IconUserCircle size={22} className="text-brand-primary" /> Profile
          </h1>
          <p className="text-brand-ink/60 text-sm">Your barangay office's account.</p>
        </div>
        <LguTopBar />
      </div>

      {error && <p className="text-sm text-red-600 mb-4 mt-4">{error}</p>}

      {account && (
        <div className="bg-brand-surface rounded-2xl shadow-sm p-6 mt-6 max-w-xl">
          <div className="flex items-center gap-4 mb-6">
            <div className="w-14 h-14 shrink-0 rounded-full bg-brand-primary text-white flex items-center justify-center text-lg font-semibold">
              {initials(account.name)}
            </div>
            <div>
              <p className="font-display text-lg font-semibold">{account.name}</p>
              <p className="text-sm text-brand-ink/60">
                {barangay ? `Barangay ${barangay.name}${barangay.city ? `, ${barangay.city}` : ''}` : 'LGU / Barangay account'}
              </p>
            </div>
          </div>

          {success && <p className="text-sm text-brand-primary mb-3">{success}</p>}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              confirmAction({
                title: 'Save Profile Changes',
                message: 'Your account details will be updated.',
                question: 'Are you sure you want to save the changes to your profile?',
                cancelLabel: 'Go Back', confirmLabel: 'Yes, Save Changes', tone: 'neutral',
                onConfirm: () => save({ preventDefault() {} }),
              });
            }}
            className="space-y-4"
          >
            {!isPersonnel && <div>
              <label className="text-sm font-medium block mb-1">Barangay contact number</label>
              <input
                type="tel" inputMode="tel" autoComplete="tel" placeholder="e.g. 0917 123 4567 or (032) 123 4567"
                value={form.contact_number}
                onChange={(e) => setForm({ ...form, contact_number: e.target.value })}
                required
                className="w-full border border-brand-ink/15 rounded-lg px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>}
            <div>
              <label className="text-sm font-medium block mb-1">Email</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                required
                className="w-full border border-brand-ink/15 rounded-lg px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
            </div>
            <p className="text-sm text-brand-ink/60">
              To change your password, go to{' '}
              <Link to="/settings?section=security" className="font-medium text-brand-primary underline underline-offset-2">Settings → Account &amp; Security</Link>.
            </p>
            <button
              type="submit"
              disabled={saving}
              onMouseEnter={playHover}
              onClick={playClick}
              className="interactive bg-brand-primary text-white text-sm font-medium px-5 py-2.5 rounded-full disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save changes'}
            </button>
          </form>
        </div>
      )}

      <div className="mt-6"><PrivacyConsentCard /></div>
    </LguLayout>
  );
}

export default LguProfile;
