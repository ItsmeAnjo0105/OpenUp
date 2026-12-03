import { useEffect, useState } from 'react';
import { IconWallet } from '@tabler/icons-react';
import Layout from '../components/Layout';
import ConfirmDialog from '../components/ConfirmDialog';
import PrivacyConsentCard from '../components/PrivacyConsentCard';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';

function Profile() {
  const [account, setAccount] = useState(null);
  const [form, setForm] = useState({ name: '', email: '', current_password: '', new_password: '' });
  const [accountError, setAccountError] = useState('');
  const [accountSuccess, setAccountSuccess] = useState('');
  const [saving, setSaving] = useState(false);

  const [contacts, setContacts] = useState([]);
  const [contactForm, setContactForm] = useState({ name: '', relationship: '', phone: '', email: '' });
  const [contactError, setContactError] = useState('');
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [careCredits, setCareCredits] = useState(null);

  const loadCareCredits = () => {
    fetch(`${API_URL}/care-credits/me`, { headers: authHeader() })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => { if (ok) setCareCredits(data); })
      .catch(() => {});
  };

  const loadAccount = () => {
    fetch(`${API_URL}/users/me`, { headers: authHeader() })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (ok) {
          setAccount(data);
          setForm((f) => ({ ...f, name: data.name, email: data.email }));
        } else {
          setAccountError(data?.error || 'Could not load your account.');
        }
      })
      .catch(() => setAccountError('Could not load your account.'));
  };

  const loadContacts = () => {
    fetch(`${API_URL}/trusted-contacts`, { headers: authHeader() })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => { if (ok && Array.isArray(data)) setContacts(data); })
      .catch(() => {});
  };

  useEffect(() => { loadAccount(); loadContacts(); loadCareCredits(); }, []);

  const saveAccount = async (e) => {
    e.preventDefault();
    setAccountError('');
    setAccountSuccess('');
    setSaving(true);
    try {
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
        setAccountError(data.error || 'Could not save changes.');
        setSaving(false);
        return;
      }
      setAccount(data);
      setForm((f) => ({ ...f, current_password: '', new_password: '' }));
      setAccountSuccess('Saved.');

      const storedUser = JSON.parse(localStorage.getItem('openup_user') || 'null');
      if (storedUser) {
        localStorage.setItem('openup_user', JSON.stringify({ ...storedUser, name: data.name, email: data.email }));
      }
      setSaving(false);
    } catch {
      setAccountError('Could not reach the server.');
      setSaving(false);
    }
  };

  const addContact = async (e) => {
    e.preventDefault();
    setContactError('');
    if (!contactForm.phone && !contactForm.email) {
      setContactError('Provide a phone number or email for this contact.');
      return;
    }
    try {
      const res = await fetch(`${API_URL}/trusted-contacts`, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify(contactForm),
      });
      const data = await res.json();
      if (!res.ok) {
        setContactError(data.error || 'Could not add contact.');
        return;
      }
      setContacts((prev) => [...prev, data]);
      setContactForm({ name: '', relationship: '', phone: '', email: '' });
    } catch {
      setContactError('Could not reach the server.');
    }
  };

  const removeContact = async (contactId) => {
    try {
      const res = await fetch(`${API_URL}/trusted-contacts/${contactId}`, {
        method: 'DELETE',
        headers: authHeader(),
      });
      if (res.ok) setContacts((prev) => prev.filter((c) => c.contact_id !== contactId));
    } catch {
      // leave the list as-is; the user can retry
    }
  };

  const confirmRemoveContact = (contactId, name) => {
    setConfirmDialog({
      title: 'Remove Trusted Contact',
      message: "You won't be able to alert them from the AI Crisis Companion anymore.",
      details: [{ label: 'Contact', value: name }],
      question: `Are you sure you want to remove ${name} from your trusted contacts?`,
      cancelLabel: 'Cancel', confirmLabel: 'Yes, Remove', tone: 'destructive',
      successMessage: 'Trusted contact removed.',
      onConfirm: () => removeContact(contactId),
    });
  };

  return (
    <Layout>
      <div className="max-w-2xl mx-auto space-y-6">
        <div>
          <h1 className="font-display text-2xl font-semibold mb-1">Profile</h1>
          <p className="text-brand-ink/60 text-sm">Manage your account and trusted contacts.</p>
        </div>

        <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
          <h2 className="font-medium mb-4">Account</h2>
          {accountError && <p className="text-sm text-red-600 mb-3">{accountError}</p>}
          {accountSuccess && <p className="text-sm text-brand-primary mb-3">{accountSuccess}</p>}

          {account && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const stored = JSON.parse(localStorage.getItem('openup_user') || '{}');
                const emailChanged = form.email.trim().toLowerCase() !== String(stored.email || '').toLowerCase();
                const pwChanged = Boolean(form.new_password);
                confirmAction({
                  title: pwChanged ? 'Change Password' : emailChanged ? 'Change Email Address' : 'Save Profile Changes',
                  message: pwChanged
                    ? 'You will use the new password the next time you log in.'
                    : emailChanged
                      ? 'You will log in with the new email address from now on.'
                      : 'Your account details will be updated.',
                  details: [
                    { label: 'Name', value: form.name },
                    { label: 'Email', value: form.email },
                    pwChanged ? { label: 'Password', value: 'Will be changed' } : null,
                  ].filter(Boolean),
                  question: pwChanged
                    ? 'Are you sure you want to change your password?'
                    : emailChanged
                      ? 'Are you sure you want to change your email address?'
                      : 'Are you sure you want to save the changes to your profile?',
                  cancelLabel: 'Go Back', confirmLabel: 'Yes, Save Changes', tone: 'neutral',
                  onConfirm: () => saveAccount({ preventDefault() {} }),
                });
              }}
              className="space-y-4"
            >
              <div>
                <label className="text-sm font-medium block mb-1">Name</label>
                <input
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                  className="w-full border border-brand-ink/15 rounded-lg px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-brand-primary"
                />
              </div>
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
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-sm font-medium block mb-1">Current password</label>
                  <input
                    type="password"
                    value={form.current_password}
                    onChange={(e) => setForm({ ...form, current_password: e.target.value })}
                    placeholder="Only if changing password"
                    className="w-full border border-brand-ink/15 rounded-lg px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-brand-primary"
                  />
                </div>
                <div>
                  <label className="text-sm font-medium block mb-1">New password</label>
                  <input
                    type="password"
                    value={form.new_password}
                    onChange={(e) => setForm({ ...form, new_password: e.target.value })}
                    className="w-full border border-brand-ink/15 rounded-lg px-4 py-2.5 focus:outline-none focus:ring-2 focus:ring-brand-primary"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={saving}
                className="bg-brand-primary text-white text-sm font-medium px-5 py-2.5 rounded-full disabled:opacity-60"
              >
                {saving ? 'Saving...' : 'Save changes'}
              </button>
            </form>
          )}
        </div>

        <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
          <h2 className="font-medium mb-1 flex items-center gap-2">
            <IconWallet size={18} className="text-brand-primary" /> Care Credits
          </h2>
          <p className="text-xs text-brand-ink/50 mb-4">
            Funded by your barangay to help cover counseling sessions.
          </p>

          {!careCredits ? (
            <p className="text-sm text-brand-ink/40">Loading…</p>
          ) : careCredits.available_count === 0 && careCredits.reserved_count === 0 ? (
            <p className="text-sm text-brand-ink/50">
              No Care Credits available right now. Check with your barangay about funded counseling sessions.
            </p>
          ) : (
            <div className="flex flex-wrap gap-3">
              <div className="flex-1 min-w-36 border border-brand-ink/10 rounded-xl p-4">
                <p className="text-2xl font-display font-semibold text-brand-primary">{careCredits.available_count}</p>
                <p className="text-xs text-brand-ink/50 mt-0.5">
                  Available {careCredits.available_count === 1 ? 'credit' : 'credits'} · ₱{careCredits.available_amount.toLocaleString()}
                </p>
              </div>
              {careCredits.reserved_count > 0 && (
                <div className="flex-1 min-w-36 border border-brand-ink/10 rounded-xl p-4">
                  <p className="text-2xl font-display font-semibold text-brand-ink/60">{careCredits.reserved_count}</p>
                  <p className="text-xs text-brand-ink/50 mt-0.5">
                    Reserved on a pending booking · ₱{careCredits.reserved_amount.toLocaleString()}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
          <h2 className="font-medium mb-1">Trusted contacts</h2>
          <p className="text-xs text-brand-ink/50 mb-4">
            Used by the AI Crisis Companion's "alert trusted person" option.
          </p>

          {contactError && <p className="text-sm text-red-600 mb-3">{contactError}</p>}

          {contacts.length > 0 && (
            <div className="space-y-2 mb-4">
              {contacts.map((c) => (
                <div key={c.contact_id} className="border border-brand-ink/10 rounded-xl p-3 flex items-center justify-between">
                  <div>
                    <p className="text-sm font-semibold">{c.name} {c.relationship && <span className="text-brand-ink/50 font-normal">· {c.relationship}</span>}</p>
                    <p className="text-xs text-brand-ink/60">{[c.phone, c.email].filter(Boolean).join(' · ')}</p>
                  </div>
                  <button onClick={() => confirmRemoveContact(c.contact_id, c.name)} className="text-xs text-red-600 font-medium">
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              confirmAction({
                title: 'Add Trusted Contact',
                message: 'This person can be alerted from the AI Crisis Companion if you ever need support.',
                question: 'Are you sure you want to add this trusted contact?',
                cancelLabel: 'Go Back', confirmLabel: 'Yes, Add Contact', tone: 'neutral',
                onConfirm: () => addContact({ preventDefault() {} }),
              });
            }}
            className="grid grid-cols-2 gap-3"
          >
            <input
              placeholder="Name" value={contactForm.name}
              onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })}
              required
              className="col-span-2 border border-brand-ink/15 rounded-lg px-3 py-2 text-sm"
            />
            <input
              placeholder="Relationship (e.g. Mother)" value={contactForm.relationship}
              onChange={(e) => setContactForm({ ...contactForm, relationship: e.target.value })}
              className="col-span-2 border border-brand-ink/15 rounded-lg px-3 py-2 text-sm"
            />
            <input
              placeholder="Phone" value={contactForm.phone}
              onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })}
              className="border border-brand-ink/15 rounded-lg px-3 py-2 text-sm"
            />
            <input
              placeholder="Email" value={contactForm.email}
              onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })}
              className="border border-brand-ink/15 rounded-lg px-3 py-2 text-sm"
            />
            <button type="submit" className="col-span-2 text-sm font-medium px-4 py-2 rounded-full border border-brand-ink/20">
              Add contact
            </button>
          </form>
        </div>
      </div>

      <div className="mt-6"><PrivacyConsentCard /></div>

      <ConfirmDialog dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />
    </Layout>
  );
}

export default Profile;
