import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  IconCamera, IconPencil, IconX, IconLoader2, IconPhoto, IconUser, IconBriefcase, IconCash, IconCircleCheck, IconAlertTriangle, IconSend, IconLock,
} from '@tabler/icons-react';
import CredentialsSection from '../components/verification/CredentialsSection';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';
import BirthdateField from '../components/BirthdateField';
import PrivacyConsentCard from '../components/PrivacyConsentCard';
import { showToast } from '../utils/toast';
import { displayStatus, CONSULTATION_TYPE_LABEL, SESSION_DURATIONS } from '../utils/verificationStatus';

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
// Same rule as the server (PATCH /psychologists/me).
const validContact = (v) => !v || (/^\+?[0-9()\s.-]{7,30}$/.test(v) && (v.match(/\d/g) || []).length >= 7);
// Tells the account menu (top-right avatar and name) to refresh right away.
const announceProfile = (detail) => window.dispatchEvent(new CustomEvent('openup:profile-updated', { detail }));

function initials(name) {
  return (name || '?').split(' ').map((n) => n[0]).slice(0, 2).join('').toUpperCase();
}

const splitList = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
const joinList = (a) => (a || []).join(', ');

function formFromProfile(p) {
  return {
    name: p.name || '',
    professional_title: p.professional_title || '',
    contact_number: p.contact_number || '',
    bio: p.bio || '',
    specialties: joinList(p.specialties),
    expertise: joinList(p.expertise),
    years_experience: p.years_experience ?? '',
    languages: joinList(p.languages),
    education: p.education || '',
    consultation_types: p.consultation_types || [],
    session_duration_minutes: p.session_duration_minutes ?? '',
    session_price: p.session_price ?? '',
    services: joinList(p.services),
    availability: p.availability || '',
  };
}

async function readJson(res) {
  try { return await res.json(); } catch { return { error: 'Unexpected server response. Is the backend up to date?' }; }
}

// Psychologist > Profile. Sections 1-3 are ordinary profile details (Edit
// Profile -> Save Profile Changes, never affects verification). Sections 4-5
// (CredentialsSection) hold the regulated credentials, documents and the
// "Submit Documents for Verification" flow.
function PsychologistProfile() {
  const [profile, setProfile] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null); // { tone, text }
  const [photoUploading, setPhotoUploading] = useState(false);
  const [photoDraft, setPhotoDraft] = useState(null); // { file, preview } waiting for "Save photo"
  const [saveError, setSaveError] = useState('');
  const [verification, setVerification] = useState(null); // { status, isVerified }
  const fileInputRef = useRef(null);

  const load = useCallback(() => {
    return fetch(`${API_URL}/psychologists/me`, { headers: authHeader() })
      .then(async (res) => ({ ok: res.ok, data: await readJson(res) }))
      .then(({ ok, data }) => {
        if (!ok) { setLoadError(data?.error || 'Could not load your profile.'); return; }
        setProfile(data);
      })
      .catch(() => setLoadError('Could not load your profile.'));
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!message || message.tone === 'error') return undefined;
    const t = setTimeout(() => setMessage(null), 5000);
    return () => clearTimeout(t);
  }, [message]);

  const onVerificationStatus = useCallback((status, isVerified) => setVerification({ status, isVerified }), []);

  const startEdit = () => {
    setForm(formFromProfile(profile));
    setEditing(true);
    setMessage(null);
    setSaveError('');
  };

  const save = async (e) => {
    e.preventDefault();
    const fail = (text) => { setSaveError(text); setMessage({ tone: 'error', text }); showToast(text, 'error'); };
    setSaveError('');
    if (!form.name.trim()) { fail('Full name is required.'); return; }
    if (!form.session_price || Number(form.session_price) <= 0) { fail('Enter your standard consultation rate.'); return; }
    if (!validContact(form.contact_number.trim())) { fail('Enter a valid contact number (digits, spaces, dashes or a leading +), e.g. 0917 123 4567.'); return; }
    setSaving(true);
    try {
      const body = {
        professional_title: form.professional_title,
        contact_number: form.contact_number,
        bio: form.bio,
        specialties: splitList(form.specialties),
        expertise: splitList(form.expertise),
        years_experience: form.years_experience,
        languages: splitList(form.languages),
        education: form.education,
        consultation_types: form.consultation_types,
        session_duration_minutes: form.session_duration_minutes,
        session_price: form.session_price,
        services: splitList(form.services),
        availability: form.availability,
      };
      if (!profile.is_verified) body.name = form.name.trim();
      const res = await fetch(`${API_URL}/psychologists/me`, {
        method: 'PATCH',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await readJson(res);
      if (!res.ok) { fail(data.error || 'Could not save changes. Nothing was changed.'); return; }

      if (data.name && data.name !== profile.name) {
        try {
          const stored = JSON.parse(localStorage.getItem('openup_user')) || {};
          localStorage.setItem('openup_user', JSON.stringify({ ...stored, name: data.name }));
        } catch { /* storage unavailable -- the server copy is what matters */ }
      }
      setProfile((p) => ({ ...p, ...data, name: data.name || p.name, email: p.email }));
      setEditing(false);
      setMessage({ tone: 'success', text: 'Profile changes saved.' });
      showToast('Profile changes saved.');
      if (data.name) announceProfile({ name: data.name });
      load(); // show exactly what the server stored
    } catch {
      fail('Could not reach the server. Your changes were not saved.');
    } finally {
      setSaving(false);
    }
  };

  // Step 1: pick a file -> preview it (nothing is uploaded yet).
  const pickPhoto = (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) { setMessage({ tone: 'error', text: 'Please choose an image file (JPG, PNG or WebP).' }); return; }
    if (file.size > MAX_PHOTO_BYTES) { setMessage({ tone: 'error', text: 'Image must be 5MB or smaller.' }); return; }
    setPhotoDraft((d) => { if (d?.preview) URL.revokeObjectURL(d.preview); return { file, preview: URL.createObjectURL(file), error: '' }; });
  };
  const closeDraft = () => setPhotoDraft((d) => { if (d?.preview) URL.revokeObjectURL(d.preview); return null; });

  // Step 2: "Save photo" -> upload, store the new reference, show it everywhere.
  const handlePhotoChange = async (file) => {
    setPhotoUploading(true);
    try {
      const formData = new FormData();
      formData.append('photo', file);
      const res = await fetch(`${API_URL}/psychologists/me/photo`, { method: 'POST', headers: authHeader(), body: formData });
      const data = await readJson(res);
      if (!res.ok) { setPhotoDraft((d) => d && { ...d, error: data.error || 'Could not upload the photo. Your current photo was kept.' }); return; }
      setProfile((p) => ({ ...p, profile_photo_url: data.profile_photo_url }));
      announceProfile({ photo: data.profile_photo_url });
      closeDraft();
      setMessage({ tone: 'success', text: 'Profile picture updated.' });
      showToast('Profile picture updated.');
    } catch {
      setPhotoDraft((d) => d && { ...d, error: 'Could not reach the server. Your current photo was kept.' });
    } finally {
      setPhotoUploading(false);
    }
  };

  const handleRemovePhoto = async () => {
    setPhotoUploading(true);
    try {
      const res = await fetch(`${API_URL}/psychologists/me/photo`, { method: 'DELETE', headers: authHeader() });
      const data = await readJson(res);
      if (!res.ok) { setMessage({ tone: 'error', text: data.error || 'Could not remove photo.' }); return; }
      setProfile((p) => ({ ...p, profile_photo_url: null }));
      announceProfile({ photo: null });
      showToast('Profile picture removed.');
    } catch {
      setMessage({ tone: 'error', text: 'Could not reach the server.' });
    } finally {
      setPhotoUploading(false);
    }
  };

  const status = verification?.status || profile?.verification_status || (profile?.is_verified ? 'approved' : 'not_submitted');
  const statusMeta = displayStatus(status, verification ? verification.isVerified : profile?.is_verified);
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const toggleType = (t) => setForm({
    ...form,
    consultation_types: form.consultation_types.includes(t)
      ? form.consultation_types.filter((x) => x !== t)
      : [...form.consultation_types, t],
  });

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold">Profile</h1>
          <p className="text-brand-ink/60 text-sm">Your professional profile, credentials and verification.</p>
        </div>
        {profile && (
          <div className="flex flex-wrap gap-2">
            {!editing && (
              <button onClick={startEdit} className="interactive inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-full bg-brand-primary text-white">
                <IconPencil size={15} /> Edit Profile
              </button>
            )}
            <a href="#verification-status" className="interactive inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-full border border-brand-primary/40 text-brand-primary bg-brand-surface">
              <IconSend size={15} /> Submit Documents
            </a>
          </div>
        )}
      </div>

      {loadError && <p className="text-sm text-red-600 mt-4">{loadError}</p>}

      {message && (
        <p role="status" className={`mt-4 text-sm rounded-xl px-3 py-2 flex items-start gap-2 max-w-3xl ${
          message.tone === 'error' ? 'bg-red-50 text-red-700' : 'bg-brand-primary/10 text-brand-primary'
        }`}>
          {message.tone === 'error' ? <IconAlertTriangle size={16} className="mt-0.5 shrink-0" /> : <IconCircleCheck size={16} className="mt-0.5 shrink-0" />}
          {message.text}
        </p>
      )}

      {profile && (
        <div className="max-w-3xl mt-6 space-y-6">
          <BirthdateField role="psychologist" />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              confirmAction({
                title: 'Save Profile Changes',
                message: 'Your public profile will be updated. Residents see these details when they choose a psychologist.',
                question: 'Are you sure you want to save the changes to your profile?',
                cancelLabel: 'Go Back', confirmLabel: 'Yes, Save Changes', tone: 'neutral',
                onConfirm: () => save({ preventDefault() {} }),
              });
            }}
            className="space-y-6"
          >
            {/* 1. Profile information */}
            <section className="bg-brand-surface rounded-2xl shadow-sm p-6">
              <SectionTitle icon={IconUser} title="Profile Information" />
              <div className="flex items-center gap-4 mb-5">
                <div className="relative w-16 h-16 shrink-0">
                  {profile.profile_photo_url ? (
                    <img src={profile.profile_photo_url} alt="" className="w-16 h-16 rounded-full object-cover" />
                  ) : (
                    <div className="w-16 h-16 rounded-full bg-brand-primary text-white flex items-center justify-center text-lg font-semibold">
                      {initials(profile.name)}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={photoUploading}
                    title="Upload photo"
                    className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-brand-primary text-white flex items-center justify-center shadow-sm disabled:opacity-60"
                  >
                    <IconCamera size={14} />
                  </button>
                  <input ref={fileInputRef} type="file" accept="image/*" onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    pickPhoto(file);
                  }} className="hidden" />
                </div>
                <div className="min-w-0">
                  <p className="font-display text-lg font-semibold truncate">{profile.name}</p>
                  <p className="text-sm text-brand-ink/60">{profile.professional_title || profile.credentials}</p>
                  <span className={`inline-flex items-center gap-1.5 mt-1 text-xs font-medium px-2.5 py-0.5 rounded-full ${statusMeta.badge}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dot}`} /> {statusMeta.label}
                  </span>
                  <div className="flex gap-3 mt-1">
                    {!photoUploading && (
                      <button type="button" onClick={() => fileInputRef.current?.click()} className="text-xs font-medium text-brand-primary hover:underline">
                        {profile.profile_photo_url ? 'Change photo' : 'Upload photo'}
                      </button>
                    )}
                    {photoUploading && <span className="text-xs text-brand-ink/50">Uploading…</span>}
                    {profile.profile_photo_url && !photoUploading && (
                      <button
                        type="button"
                        onClick={() => confirmAction({
                          title: 'Remove Profile Picture',
                          message: 'Residents will see your initials instead of a photo.',
                          question: 'Are you sure you want to remove your profile picture?',
                          cancelLabel: 'Cancel', confirmLabel: 'Yes, Remove Photo', tone: 'destructive',
                          onConfirm: handleRemovePhoto,
                        })}
                        className="text-xs text-brand-ink/50 hover:text-red-600"
                      >
                        Remove photo
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {editing ? (
                <div className="grid sm:grid-cols-2 gap-4">
                  <Input label="Full name" value={form.name} onChange={set('name')} disabled={profile.is_verified} maxLength={100}
                    hint={profile.is_verified ? 'Locked: your name is tied to your verified PRC license. Contact an admin to change it.' : null} />
                  <Input label="Professional title" value={form.professional_title} onChange={set('professional_title')} maxLength={100} placeholder="e.g. Licensed Clinical Psychologist" />
                  <Input label="Email (login)" value={profile.email || ''} disabled hint="Your login email can only be changed by an admin." />
                  <Input label="Contact number (private, admin only)" value={form.contact_number} onChange={set('contact_number')} maxLength={30} placeholder="e.g. 0917 123 4567" />
                  <TextArea label="Professional biography (shown on your public card)" value={form.bio} onChange={set('bio')} maxLength={600} className="sm:col-span-2" />
                </div>
              ) : (
                <dl className="grid sm:grid-cols-2 gap-4">
                  <View label="Email (login)" value={profile.email} />
                  <View label="Contact number" value={profile.contact_number} />
                  <View label="Professional biography" value={profile.bio} className="sm:col-span-2" />
                </dl>
              )}
            </section>

            {/* 2. Professional information */}
            <section className="bg-brand-surface rounded-2xl shadow-sm p-6">
              <SectionTitle icon={IconBriefcase} title="Professional Information" />
              {editing ? (
                <div className="grid sm:grid-cols-2 gap-4">
                  <Input label="Specialization (comma-separated)" value={form.specialties} onChange={set('specialties')} placeholder="e.g. Anxiety, Depression" />
                  <Input label="Areas of expertise (comma-separated)" value={form.expertise} onChange={set('expertise')} placeholder="e.g. CBT, Trauma-informed care" />
                  <Input label="Years of professional experience" type="number" min="0" max="70" value={form.years_experience} onChange={set('years_experience')} />
                  <Input label="Languages spoken (comma-separated)" value={form.languages} onChange={set('languages')} placeholder="e.g. English, Filipino, Cebuano" />
                  <TextArea label="Educational background" value={form.education} onChange={set('education')} maxLength={1000} className="sm:col-span-2"
                    placeholder="e.g. MA Clinical Psychology, University of ..., 2018" />
                </div>
              ) : (
                <dl className="grid sm:grid-cols-2 gap-4">
                  <View label="Specialization" value={joinList(profile.specialties)} />
                  <View label="Areas of expertise" value={joinList(profile.expertise)} />
                  <View label="Years of experience" value={profile.years_experience ?? null} />
                  <View label="Languages" value={joinList(profile.languages)} />
                  <View label="Educational background" value={profile.education} className="sm:col-span-2" />
                </dl>
              )}
            </section>

            {/* 3. Services & consultation rates */}
            <section className="bg-brand-surface rounded-2xl shadow-sm p-6">
              <SectionTitle icon={IconCash} title="Services & Consultation Rates" />
              {editing ? (
                <div className="grid sm:grid-cols-2 gap-4">
                  <fieldset className="sm:col-span-2">
                    <legend className="text-xs text-brand-ink/60 mb-1.5">Consultation types offered</legend>
                    <div className="flex flex-wrap gap-2">
                      {Object.entries(CONSULTATION_TYPE_LABEL).map(([key, label]) => {
                        const on = form.consultation_types.includes(key);
                        return (
                          <button key={key} type="button" onClick={() => toggleType(key)} aria-pressed={on}
                            className={`text-sm px-4 py-1.5 rounded-full border ${on ? 'bg-brand-primary text-white border-brand-primary' : 'border-brand-ink/20 text-brand-ink/70'}`}>
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                  <label className="text-xs text-brand-ink/60">
                    Session duration
                    <select value={form.session_duration_minutes} onChange={set('session_duration_minutes')}
                      className="mt-1 w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm text-brand-ink bg-brand-surface">
                      <option value="">Not specified</option>
                      {SESSION_DURATIONS.map((d) => <option key={d} value={d}>{d} minutes</option>)}
                    </select>
                  </label>
                  <Input label="Standard consultation rate (₱)" type="number" min="1" value={form.session_price} onChange={set('session_price')} required />
                  <Input label="Available services (comma-separated)" value={form.services} onChange={set('services')} className="sm:col-span-2"
                    placeholder="e.g. Individual counseling, Couples therapy, Psychological assessment" />
                  <Input label="Availability note" value={form.availability} onChange={set('availability')} maxLength={120} className="sm:col-span-2"
                    placeholder="e.g. Mon-Fri, 9 AM-6 PM" hint="Bookable time slots are set in Schedule > Manage Availability." />
                </div>
              ) : (
                <dl className="grid sm:grid-cols-2 gap-4">
                  <View label="Consultation types" value={(profile.consultation_types || []).map((t) => CONSULTATION_TYPE_LABEL[t]).join(', ')} />
                  <View label="Session duration" value={profile.session_duration_minutes ? `${profile.session_duration_minutes} minutes` : null} />
                  <View label="Standard consultation rate" value={profile.session_price ? `₱${Number(profile.session_price).toLocaleString()}` : null} />
                  <View label="Availability note" value={profile.availability} />
                  <View label="Available services" value={joinList(profile.services)} className="sm:col-span-2" />
                </dl>
              )}
            </section>

            {editing && (
              <div className="sticky bottom-4 z-10 bg-brand-surface/95 backdrop-blur rounded-2xl shadow-md p-4 flex flex-wrap items-center gap-2">
                {saveError ? (
                  <p role="alert" className="text-xs text-red-700 bg-red-50 rounded-lg px-3 py-1.5 mr-auto flex items-center gap-1.5 w-full sm:w-auto">
                    <IconAlertTriangle size={13} className="shrink-0" /> {saveError}
                  </p>
                ) : (
                  <p className="text-xs text-brand-ink/55 mr-auto flex items-center gap-1.5">
                    <IconLock size={13} /> These details don't affect your verification status.
                  </p>
                )}
                <button type="button" onClick={() => { setEditing(false); setSaveError(''); }} disabled={saving}
                  className="interactive text-sm font-medium px-4 py-2 rounded-full border border-brand-ink/20">
                  Cancel
                </button>
                <button type="submit" disabled={saving} className="interactive text-sm font-medium px-5 py-2 rounded-full bg-brand-primary text-white disabled:opacity-60">
                  {saving ? 'Saving...' : 'Save Profile Changes'}
                </button>
              </div>
            )}
          </form>

          {/* 4 + 5. Credentials and verification status */}
          <CredentialsSection onStatus={onVerificationStatus} />

          <PrivacyConsentCard />
        </div>
      )}
      {photoDraft && (
        <PhotoPreviewDialog
          draft={photoDraft} current={profile?.profile_photo_url} name={profile?.name} busy={photoUploading}
          onChoose={() => fileInputRef.current?.click()}
          onCancel={() => { if (!photoUploading) closeDraft(); }}
          onSave={() => handlePhotoChange(photoDraft.file)}
        />
      )}
    </>
  );
}

// Preview before saving: current photo vs the new one. Nothing is uploaded
// until "Save photo"; a failed upload keeps the current photo.
function PhotoPreviewDialog({ draft, current, name, busy, onChoose, onCancel, onSave }) {
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div role="dialog" aria-modal="true" aria-label="Preview new profile picture" className="w-full max-w-md rounded-2xl bg-brand-surface p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold">New profile picture</h2>
            <p className="text-xs text-brand-ink/55">Residents see this on your card, profile, messages and appointments.</p>
          </div>
          <button type="button" onClick={onCancel} disabled={busy} aria-label="Close" className="rounded-full p-1.5 hover:bg-brand-ink/5"><IconX size={18} /></button>
        </div>
        <div className="mt-5 flex items-center justify-center gap-6">
          <figure className="text-center">
            {current
              ? <img src={current} alt="Current" className="w-20 h-20 rounded-full object-cover opacity-70 mx-auto" />
              : <span className="w-20 h-20 rounded-full bg-brand-primary/80 text-white flex items-center justify-center text-xl font-semibold mx-auto">{initials(name)}</span>}
            <figcaption className="text-[11px] text-brand-ink/50 mt-1.5">Current</figcaption>
          </figure>
          <span className="text-brand-ink/30 text-xl">→</span>
          <figure className="text-center">
            <img src={draft.preview} alt="New" className="w-28 h-28 rounded-full object-cover ring-4 ring-brand-primary/25 mx-auto" />
            <figcaption className="text-[11px] font-medium text-brand-primary mt-1.5">New</figcaption>
          </figure>
        </div>
        <p className="mt-4 text-center text-xs text-brand-ink/50 truncate">{draft.file.name} · {Math.max(1, Math.round(draft.file.size / 1024))} KB</p>
        {draft.error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{draft.error}</p>}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" onClick={onChoose} disabled={busy} className="interactive inline-flex items-center gap-1.5 rounded-full border border-brand-ink/20 px-4 py-2 text-sm font-medium mr-auto"><IconPhoto size={15} /> Choose another</button>
          <button type="button" onClick={onCancel} disabled={busy} className="interactive rounded-full border border-brand-ink/20 px-4 py-2 text-sm font-medium">Cancel</button>
          <button type="button" onClick={onSave} disabled={busy} className="interactive inline-flex items-center gap-1.5 rounded-full bg-brand-primary px-5 py-2 text-sm font-semibold text-white disabled:opacity-60">
            {busy && <IconLoader2 size={15} className="animate-spin" />} {busy ? 'Saving…' : 'Save photo'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function SectionTitle({ icon: Icon, title }) {
  return (
    <h2 className="font-display text-lg font-semibold flex items-center gap-2 mb-4">
      <Icon size={19} className="text-brand-primary" /> {title}
    </h2>
  );
}

function View({ label, value, className = '' }) {
  const empty = value === null || value === undefined || value === '';
  return (
    <div className={className}>
      <dt className="text-xs text-brand-ink/50 mb-1">{label}</dt>
      <dd className={`text-sm whitespace-pre-wrap wrap-break-word ${empty ? 'text-brand-ink/35' : ''}`}>{empty ? '—' : value}</dd>
    </div>
  );
}

function Input({ label, hint, className = '', ...props }) {
  return (
    <label className={`text-xs text-brand-ink/60 ${className}`}>
      {label}
      <input {...props} className="mt-1 w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm text-brand-ink disabled:bg-brand-ink/5 disabled:text-brand-ink/50" />
      {hint && <span className="block text-[11px] text-brand-ink/45 mt-1">{hint}</span>}
    </label>
  );
}

function TextArea({ label, className = '', ...props }) {
  return (
    <label className={`text-xs text-brand-ink/60 ${className}`}>
      {label}
      <textarea rows={3} {...props} className="mt-1 w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm text-brand-ink resize-none" />
    </label>
  );
}

export default PsychologistProfile;
