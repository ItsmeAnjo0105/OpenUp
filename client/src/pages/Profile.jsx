import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  IconWallet, IconDiamond, IconUserCircle,
  IconUsers, IconTrash, IconPhone, IconMail, IconMapPin, IconCalendar, IconLock,
} from '@tabler/icons-react';
import ConfirmDialog from '../components/ConfirmDialog';
import PrivacyConsentCard from '../components/PrivacyConsentCard';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';
import BirthdateField from '../components/BirthdateField';

// Resident profile, shown in Settings > My Profile (the sidebar's "Profile"):
// account details, Care Credits, trusted contacts and privacy consent.
const PLAN_LABEL = { basic: 'OpenUp Basic', plus: 'OpenUp Plus', premium: 'OpenUp Premium' };
const input = 'w-full border border-brand-ink/15 rounded-xl px-4 py-2.5 text-sm bg-brand-surface focus:outline-none focus:ring-2 focus:ring-brand-primary/30 focus:border-brand-primary';

function Profile() {
  const [account, setAccount] = useState(null);
  const [details, setDetails] = useState(null); // /users/me/account: barangay, member since
  const [plan, setPlan] = useState(null);
  const [form, setForm] = useState({ name: '', email: '' });
  const [accountError, setAccountError] = useState('');
  const [accountSuccess, setAccountSuccess] = useState('');
  const [saving, setSaving] = useState(false);

  const [contacts, setContacts] = useState([]);
  const [contactForm, setContactForm] = useState({ name: '', relationship: '', phone: '', email: '' });
  const [contactError, setContactError] = useState('');
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [careCredits, setCareCredits] = useState(null);

  useEffect(() => {
    const get = (path) => fetch(`${API_URL}${path}`, { headers: authHeader() }).then((res) => res.json().then((data) => ({ ok: res.ok, data })));
    get('/users/me').then(({ ok, data }) => {
      if (ok) { setAccount(data); setForm({ name: data.name, email: data.email }); } else setAccountError(data?.error || 'Could not load your account.');
    }).catch(() => setAccountError('Could not load your account.'));
    get('/users/me/account').then(({ ok, data }) => { if (ok) setDetails(data); }).catch(() => {});
    get('/resident/subscription').then(({ ok, data }) => { if (ok) setPlan(data.plan || 'basic'); }).catch(() => {});
    get('/trusted-contacts').then(({ ok, data }) => { if (ok && Array.isArray(data)) setContacts(data); }).catch(() => {});
    get('/care-credits/me').then(({ ok, data }) => { if (ok) setCareCredits(data); }).catch(() => {});
  }, []);


  const saveAccount = async () => {
    setAccountError('');
    setAccountSuccess('');
    setSaving(true);
    try {
      const res = await fetch(`${API_URL}/users/me`, {
        method: 'PATCH',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: form.name, email: form.email }),
      });
      const data = await res.json();
      if (!res.ok) { setAccountError(data.error || 'Could not save changes.'); return; }
      setAccount(data);
      setAccountSuccess('Your profile was updated.');
      const storedUser = JSON.parse(localStorage.getItem('openup_user') || 'null');
      if (storedUser) localStorage.setItem('openup_user', JSON.stringify({ ...storedUser, name: data.name, email: data.email }));
    } catch {
      setAccountError('Could not reach the server.');
    } finally {
      setSaving(false);
    }
  };

  const addContact = async () => {
    setContactError('');
    try {
      const res = await fetch(`${API_URL}/trusted-contacts`, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify(contactForm),
      });
      const data = await res.json();
      if (!res.ok) { setContactError(data.error || 'Could not add contact.'); return; }
      setContacts((prev) => [...prev, data]);
      setContactForm({ name: '', relationship: '', phone: '', email: '' });
    } catch {
      setContactError('Could not reach the server.');
    }
  };

  const removeContact = async (contactId) => {
    try {
      const res = await fetch(`${API_URL}/trusted-contacts/${contactId}`, { method: 'DELETE', headers: authHeader() });
      if (res.ok) setContacts((prev) => prev.filter((c) => c.contact_id !== contactId));
    } catch {
      // leave the list as-is; the user can retry
    }
  };

  // Notification consent per contact (saved with the date it was given).
  const toggleConsent = (c, key, value) => {
    const apply = async () => {
      setContactError('');
      try {
        const res = await fetch(`${API_URL}/trusted-contacts/${c.contact_id}`, {
          method: 'PATCH', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ [key]: value }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { setContactError(data.error || 'Could not save this setting.'); return { error: data.error }; }
        setContacts((prev) => prev.map((x) => (x.contact_id === c.contact_id ? data : x)));
        return undefined;
      } catch { setContactError('Could not reach the server.'); return { error: 'Could not reach the server.' }; }
    };
    if (!value) { apply(); return; }
    confirmAction({
      title: key === 'notify_consent' ? `Allow notifying ${c.name}` : `Automatic alerts to ${c.name}`,
      message: key === 'notify_consent'
        ? `OpenUp may send ${c.name} a short message that you may need support, with emergency numbers, when you choose to notify them. They will not see your conversations.`
        : `If the AI Companion detects you may be in immediate danger, OpenUp will email ${c.name} once for that situation, without waiting for you to press Notify. You can turn this off anytime.`,
      question: 'Do you agree?', cancelLabel: 'Not now', confirmLabel: 'Yes, I agree', tone: 'important',
      onConfirm: apply,
    });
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

  const submitAccount = (e) => {
    e.preventDefault();
    const stored = JSON.parse(localStorage.getItem('openup_user') || '{}');
    const emailChanged = form.email.trim().toLowerCase() !== String(stored.email || '').toLowerCase();
    confirmAction({
      title: emailChanged ? 'Change Email Address' : 'Save Profile Changes',
      message: emailChanged ? 'You will log in with the new email address from now on.' : 'Your account details will be updated.',
      details: [{ label: 'Name', value: form.name }, { label: 'Email', value: form.email }],
      question: emailChanged ? 'Are you sure you want to change your email address?' : 'Are you sure you want to save the changes to your profile?',
      cancelLabel: 'Go Back', confirmLabel: 'Yes, Save Changes', tone: 'neutral',
      onConfirm: saveAccount,
    });
  };

  const submitContact = (e) => {
    e.preventDefault();
    if (!contactForm.phone && !contactForm.email) { setContactError('Provide a phone number or email for this contact.'); return; }
    confirmAction({
      title: 'Add Trusted Contact',
      message: 'This person can be alerted from the AI Crisis Companion if you ever need support.',
      question: 'Are you sure you want to add this trusted contact?',
      cancelLabel: 'Go Back', confirmLabel: 'Yes, Add Contact', tone: 'neutral',
      onConfirm: addContact,
    });
  };

  const name = account?.name || '';
  const initials = (name || '?').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const changed = account && (form.name !== account.name || form.email !== account.email);

  return (
    <>
      <div className="space-y-6">
        {/* Header */}
        <section className="bg-brand-surface rounded-3xl shadow-sm p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center gap-5">
          <span className="flex h-20 w-20 shrink-0 items-center justify-center rounded-full bg-brand-primary text-2xl font-semibold text-white">{initials}</span>
          <div className="min-w-0 flex-1">
            <h1 className="font-display text-2xl font-semibold truncate">{name || 'Profile'}</h1>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-brand-ink/60">
              {account?.email && <span className="inline-flex items-center gap-1.5"><IconMail size={15} /> {account.email}</span>}
              {details?.barangay && <span className="inline-flex items-center gap-1.5"><IconMapPin size={15} /> {details.barangay}</span>}
              {details?.member_since && <span className="inline-flex items-center gap-1.5"><IconCalendar size={15} /> Member since {new Date(details.member_since).toLocaleDateString('en-PH', { month: 'long', year: 'numeric' })}</span>}
            </div>
          </div>
          {plan && (
            <Link to="/resident/subscription" className="shrink-0 inline-flex items-center gap-1.5 self-start sm:self-center rounded-full bg-brand-primary/10 px-3 py-1.5 text-xs font-semibold text-brand-primary hover:bg-brand-primary/15">
              <IconDiamond size={14} /> {PLAN_LABEL[plan] || 'OpenUp Basic'}
            </Link>
          )}
        </section>

        {/* Account */}
        <section className="bg-brand-surface rounded-2xl shadow-sm p-6">
          <h2 className="font-semibold flex items-center gap-2"><IconUserCircle size={19} className="text-brand-primary" /> Account details</h2>
          <p className="text-xs text-brand-ink/55 mt-1 mb-4">Your name and the email you sign in with.</p>
          {accountError && <p role="alert" className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2 mb-3">{accountError}</p>}
          {accountSuccess && <p role="status" className="text-sm text-brand-primary bg-brand-primary/10 rounded-xl px-3 py-2 mb-3">{accountSuccess}</p>}
          {!account && !accountError && <p className="text-sm text-brand-ink/50">Loading…</p>}
          {account && (
            <form onSubmit={submitAccount} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-sm font-medium">Name
                  <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required className={`${input} mt-1.5`} />
                </label>
                <label className="block text-sm font-medium">Email
                  <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required className={`${input} mt-1.5`} />
                </label>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Link to="/settings?section=security" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-primary hover:underline">
                  <IconLock size={15} /> Change password
                </Link>
                <button type="submit" disabled={saving || !changed} className="bg-brand-primary text-white text-sm font-semibold px-5 py-2.5 rounded-full hover:bg-brand-primary-dark disabled:opacity-50">
                  {saving ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </form>
          )}
        </section>

        <BirthdateField role="resident" />

        {/* Care Credits */}
        <section className="bg-brand-surface rounded-2xl shadow-sm p-6">
          <h2 className="font-semibold flex items-center gap-2"><IconWallet size={19} className="text-brand-primary" /> Care Credits</h2>
          <p className="text-xs text-brand-ink/55 mt-1 mb-4">Funded by your barangay to help cover counseling sessions.</p>
          {!careCredits ? (
            <p className="text-sm text-brand-ink/40">Loading…</p>
          ) : careCredits.available_count === 0 && careCredits.reserved_count === 0 ? (
            <div className="rounded-xl bg-brand-bg/70 px-4 py-3 text-sm text-brand-ink/60">
              No Care Credits available right now. Check with your barangay about funded counseling sessions.
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl bg-brand-primary/[0.06] p-4">
                <p className="text-2xl font-display font-semibold text-brand-primary">{careCredits.available_count}</p>
                <p className="text-xs text-brand-ink/55 mt-0.5">Available {careCredits.available_count === 1 ? 'credit' : 'credits'} · ₱{careCredits.available_amount.toLocaleString()}</p>
              </div>
              {careCredits.reserved_count > 0 && (
                <div className="rounded-xl bg-brand-bg/70 p-4">
                  <p className="text-2xl font-display font-semibold text-brand-ink/60">{careCredits.reserved_count}</p>
                  <p className="text-xs text-brand-ink/55 mt-0.5">Reserved on a pending booking · ₱{careCredits.reserved_amount.toLocaleString()}</p>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Trusted contacts */}
        <section className="bg-brand-surface rounded-2xl shadow-sm p-6">
          <h2 className="font-semibold flex items-center gap-2"><IconUsers size={19} className="text-brand-primary" /> Trusted contacts</h2>
          <p className="text-xs text-brand-ink/55 mt-1">People OpenUp can tell when you may need support.</p>
          <div className="mt-3 mb-4 rounded-xl bg-brand-bg/70 px-4 py-3 text-xs text-brand-ink/65 space-y-1">
            <p className="font-semibold text-brand-ink/80">When and why they may be notified</p>
            <p>• Only if you allow it for that person below. Nothing is sent without your permission.</p>
            <p>• When you press <b>Notify</b> in the AI Crisis Companion, or — only if you turn it on — automatically when the companion detects you may be in <b>immediate danger</b> (not for ordinary sad or stressful moments). At most once per situation.</p>
            <p>• They get an email saying you may need support, with emergency numbers. They never see your conversations. Text messages aren&apos;t available yet, so a contact with only a phone number can&apos;t be notified automatically.</p>
          </div>
          {contactError && <p role="alert" className="text-sm text-red-700 bg-red-50 rounded-xl px-3 py-2 mb-3">{contactError}</p>}

          {contacts.length > 0 ? (
            <ul className="space-y-2 mb-5">
              {contacts.map((c) => (
                <li key={c.contact_id} className="flex flex-wrap items-center gap-3 rounded-xl border border-brand-ink/10 p-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-bg text-xs font-semibold text-brand-primary">{(c.name || '?').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold truncate">{c.name}{c.relationship && <span className="font-normal text-brand-ink/50"> · {c.relationship}</span>}</p>
                    <p className="text-xs text-brand-ink/55 flex flex-wrap gap-x-3">
                      {c.phone && <span className="inline-flex items-center gap-1"><IconPhone size={12} /> {c.phone}</span>}
                      {c.email && <span className="inline-flex items-center gap-1"><IconMail size={12} /> {c.email}</span>}
                    </p>
                  </div>
                  <button type="button" onClick={() => confirmRemoveContact(c.contact_id, c.name)} aria-label={`Remove ${c.name}`} className="rounded-full p-2 text-red-600 hover:bg-red-50"><IconTrash size={16} /></button>
                  {'notify_consent' in c && (
                    <div className="basis-full pl-12 space-y-1.5">
                      <label className="flex items-start gap-2 text-xs cursor-pointer">
                        <input type="checkbox" checked={Boolean(c.notify_consent)} onChange={(e) => toggleConsent(c, 'notify_consent', e.target.checked)} className="mt-0.5 accent-brand-primary" />
                        <span>I allow OpenUp to notify {c.name} when I ask it to{c.notify_consent_at ? <span className="text-brand-ink/45"> · allowed {new Date(c.notify_consent_at).toLocaleDateString('en-PH', { dateStyle: 'medium' })}</span> : null}</span>
                      </label>
                      <label className={`flex items-start gap-2 text-xs ${c.notify_consent ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'}`}>
                        <input type="checkbox" disabled={!c.notify_consent} checked={Boolean(c.auto_notify_critical)} onChange={(e) => toggleConsent(c, 'auto_notify_critical', e.target.checked)} className="mt-0.5 accent-brand-primary" />
                        <span>Also notify {c.name} automatically if the AI Companion detects I may be in immediate danger{!c.email ? ' (needs an email address)' : ''}</span>
                      </label>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : <p className="mb-4 rounded-xl bg-brand-bg/70 px-4 py-3 text-sm text-brand-ink/60">No trusted contacts yet. Adding one is optional.</p>}

          <form onSubmit={submitContact} className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-medium">Name
              <input value={contactForm.name} onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })} required className={`${input} mt-1.5`} />
            </label>
            <label className="block text-sm font-medium">Relationship <span className="font-normal text-brand-ink/45">(optional)</span>
              <input placeholder="e.g. Mother" value={contactForm.relationship} onChange={(e) => setContactForm({ ...contactForm, relationship: e.target.value })} className={`${input} mt-1.5`} />
            </label>
            <label className="block text-sm font-medium">Phone
              <input type="tel" value={contactForm.phone} onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })} className={`${input} mt-1.5`} />
            </label>
            <label className="block text-sm font-medium">Email
              <input type="email" value={contactForm.email} onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })} className={`${input} mt-1.5`} />
            </label>
            <p className="sm:col-span-2 text-xs text-brand-ink/50">Add a phone number or an email (or both).</p>
            <div className="sm:col-span-2">
              <button type="submit" className="rounded-full border border-brand-primary px-5 py-2 text-sm font-semibold text-brand-primary hover:bg-brand-primary/5">Add contact</button>
            </div>
          </form>
        </section>

        <PrivacyConsentCard />
      </div>

      <ConfirmDialog dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />
    </>
  );
}

export default Profile;
