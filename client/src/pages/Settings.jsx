import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  IconPhoneCall, IconDiamond, IconUser, IconLanguage, IconPalette, IconBell, IconLock, IconShieldCheck, IconLifebuoy, IconBug,
  IconInfoCircle, IconFileText, IconChevronRight, IconSun, IconMoon, IconDeviceDesktop, IconCheck,
  IconEye, IconEyeOff, IconLoader2, IconExternalLink, IconPhone, IconLogout, IconBrandGoogle, IconMail,
  IconChevronDown, IconSettings,
} from '@tabler/icons-react';
import Layout from '../components/Layout';
import PsychologistLayout from '../components/PsychologistLayout';
import LguLayout from '../components/LguLayout';
import AdminLayout from '../components/AdminLayout';
import Profile from './Profile';
import LguEmergencyContacts from './LguEmergencyContacts';
import ResidentSubscription from './ResidentSubscription';
import AdminEmergencyContacts from '../components/AdminEmergencyContacts';
import PsychologistProfile from './PsychologistProfile';
import { API_URL } from '../config';
import { useT, tr } from '../utils/i18n';
import { usePreferences, savePreferences, LANGUAGES } from '../utils/preferences';
import { confirmLogout } from '../utils/confirm';
import { showToast } from '../utils/toast';

// Personal Settings, the same layout for every role. Only personal preferences,
// the user's own account, privacy information and support live here -- features
// that already have their own page (profile editing, notification topics,
// privacy controls, platform settings) are summarised and linked, never copied.

const SHELL = { resident: Layout, psychologist: PsychologistLayout, lgu: LguLayout, admin: AdminLayout };
const PROFILE_PATH = { resident: '/profile', psychologist: '/psychologist/profile', lgu: '/lgu/profile', admin: '/admin/profile' };
const ROLE_LABEL = { resident: 'Resident', psychologist: 'Psychologist', lgu: 'Barangay staff (LGU)', admin: 'Super Admin' };

const GROUPS = [
  { label: 'Personal', items: [{ key: 'profile', label: 'My Profile', icon: IconUser }] },
  { label: 'Preferences', items: [
    { key: 'language', label: 'Language', icon: IconLanguage },
    { key: 'appearance', label: 'Appearance', icon: IconPalette },
    { key: 'notifications', label: 'Notification Preferences', icon: IconBell },
  ] },
  { label: 'Account & Privacy', items: [
    { key: 'security', label: 'Account & Security', icon: IconLock },
    { key: 'privacy', label: 'Privacy & Safety', icon: IconShieldCheck },
  ] },
  { label: 'Membership', roles: ['resident'], items: [
    { key: 'subscription', label: 'Subscription Plans', icon: IconDiamond },
  ] },
  { label: 'Community Safety', roles: ['lgu', 'admin'], items: [
    { key: 'contacts', label: 'Emergency Contacts', icon: IconPhoneCall },
  ] },
  { label: 'Support', items: [
    { key: 'help', label: 'Help & Support', icon: IconLifebuoy },
    { key: 'report', label: 'Report a Problem', icon: IconBug },
  ] },
  { label: 'About', items: [
    { key: 'about', label: 'About OpenUp', icon: IconInfoCircle },
    { key: 'legal', label: 'Legal & Policies', icon: IconFileText },
  ] },
];
// Sections a role can open (Emergency Contacts: Barangay Admin and Super Admin only).
const groupsFor = (role) => GROUPS.filter((g) => !g.roles || g.roles.includes(role));

async function api(path, opts = {}) {
  const res = await fetch(`${API_URL}${path}`, { ...opts, headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

const card = 'bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6';
const btnPrimary = 'interactive inline-flex items-center justify-center gap-1.5 rounded-full bg-brand-primary px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-primary-dark disabled:opacity-45';
const btnGhost = 'interactive inline-flex items-center justify-center gap-1.5 rounded-full border border-brand-ink/15 px-5 py-2.5 text-sm font-medium hover:bg-brand-ink/5';
const input = 'w-full rounded-xl border border-brand-ink/15 bg-brand-surface px-3.5 py-2.5 text-sm focus:border-brand-primary focus:outline-none focus:ring-2 focus:ring-brand-primary/20';

function SectionTitle({ icon: Icon, title, subtitle }) {
  return (
    <div className="mb-5 flex items-start gap-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-primary/10 text-brand-primary"><Icon size={20} /></span>
      <div>
        <h2 className="font-display text-xl font-semibold">{title}</h2>
        {subtitle && <p className="text-sm text-brand-ink/60 mt-0.5">{subtitle}</p>}
      </div>
    </div>
  );
}

function Row({ label, children }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 py-3 border-b border-brand-ink/[0.07] last:border-0">
      <span className="text-sm text-brand-ink/55">{label}</span>
      <span className="text-sm font-medium sm:text-right break-all">{children}</span>
    </div>
  );
}

function LinkCard({ to, icon: Icon, title, text, external }) {
  const inner = (
    <>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-bg text-brand-primary"><Icon size={18} /></span>
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-semibold">{title}</span>
        {text && <span className="block text-xs text-brand-ink/55 mt-0.5">{text}</span>}
      </span>
      {external ? <IconExternalLink size={16} className="text-brand-ink/35" /> : <IconChevronRight size={16} className="text-brand-ink/35" />}
    </>
  );
  const cls = 'interactive flex items-center gap-3 rounded-xl border border-brand-ink/10 p-3.5 hover:border-brand-primary/40 hover:bg-brand-bg/50 transition';
  return external ? <a href={to} target="_blank" rel="noopener noreferrer" className={cls}>{inner}</a> : <Link to={to} className={cls}>{inner}</Link>;
}

function ChoiceCard({ selected, onClick, children, label }) {
  return (
    <button
      type="button" role="radio" aria-checked={selected} aria-label={label} onClick={onClick}
      className={`interactive relative rounded-2xl border p-4 text-left transition ${selected ? 'border-brand-primary ring-2 ring-brand-primary/25 bg-brand-primary/[0.05]' : 'border-brand-ink/12 hover:border-brand-ink/25'}`}
    >
      {selected && <span className="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-brand-primary text-white"><IconCheck size={13} /></span>}
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------
function ProfileSection({ account, role }) {
  const t = useT();
  return (
    <div className={card}>
      <SectionTitle icon={IconUser} title={t('My Profile')} subtitle={t('Your basic account details. Edit them on your profile page.')} />
      {!account ? <p className="text-sm text-brand-ink/50"><IconLoader2 size={15} className="inline animate-spin" /> {t('Loading…')}</p> : (
        <>
          <div className="flex items-center gap-4 mb-3">
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-brand-primary text-white text-lg font-semibold">{(account.name || '?').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()}</span>
            <div className="min-w-0">
              <p className="font-semibold truncate">{account.name}</p>
              <p className="text-sm text-brand-ink/55">{t(ROLE_LABEL[role])}</p>
            </div>
          </div>
          <Row label={t('Email')}>{account.email}</Row>
          {account.barangay && <Row label={t('Barangay')}>{account.barangay}</Row>}
          <Row label={t('Member since')}>{new Date(account.member_since).toLocaleDateString('en-PH', { dateStyle: 'long' })}</Row>
          <div className="mt-5"><Link to={PROFILE_PATH[role]} className={btnPrimary}>{t('Edit my profile')} <IconChevronRight size={15} /></Link></div>
        </>
      )}
    </div>
  );
}

function LanguageSection() {
  const t = useT();
  const { language } = usePreferences();
  const choose = async (code) => {
    if (code === language) return;
    const r = await savePreferences({ language: code });
    // Confirm in the language just chosen.
    showToast(r.error || tr('Language updated.', undefined, code), r.error ? 'error' : 'success');
  };
  return (
    <div className={card}>
      <SectionTitle icon={IconLanguage} title={t('Language')} subtitle={t('Choose the language for menus, buttons and messages. Saved to your account.')} />
      <div role="radiogroup" aria-label={t('Language')} className="grid gap-3 sm:grid-cols-3">
        {LANGUAGES.map((l) => (
          <ChoiceCard key={l.code} selected={language === l.code} onClick={() => choose(l.code)} label={l.label}>
            <span className="block text-base font-semibold">{l.label}</span>
            <span className="block text-xs text-brand-ink/55 mt-0.5">{l.native}</span>
          </ChoiceCard>
        ))}
      </div>
      <p className="mt-4 rounded-xl bg-brand-bg/70 px-4 py-3 text-xs text-brand-ink/60">
        {t('Menus, Settings and the main pages are translated. Some pages and published articles are still in English. Wellness check-in statements stay in English, the language the questionnaire was validated in.')}
      </p>
    </div>
  );
}

function AppearanceSection() {
  const t = useT();
  const { theme } = usePreferences();
  const options = [
    { key: 'light', label: t('Light'), icon: IconSun, preview: ['#F1F4F0', '#FFFFFF', '#2F5D50'] },
    { key: 'dark', label: t('Dark'), icon: IconMoon, preview: ['#111815', '#1A231F', '#3E8A6B'] },
    { key: 'system', label: t('System default'), icon: IconDeviceDesktop, preview: ['#F1F4F0', '#1A231F', '#2F5D50'] },
  ];
  const choose = async (key) => {
    if (key === theme) return;
    const r = await savePreferences({ theme: key });
    showToast(r.error || t('Appearance updated.'), r.error ? 'error' : 'success');
  };
  return (
    <div className={card}>
      <SectionTitle icon={IconPalette} title={t('Appearance')} subtitle={t('Light, dark, or follow your device. Saved to your account.')} />
      <div role="radiogroup" aria-label={t('Appearance')} className="grid gap-3 sm:grid-cols-3">
        {options.map((o) => (
          <ChoiceCard key={o.key} selected={theme === o.key} onClick={() => choose(o.key)} label={o.label}>
            <span className="flex h-16 overflow-hidden rounded-xl ring-1 ring-black/10" aria-hidden="true">
              <span className="w-1/3" style={{ background: o.preview[0] }} />
              <span className="flex-1 p-2" style={{ background: o.preview[1] }}>
                <span className="block h-2 w-3/4 rounded-full opacity-30" style={{ background: o.key === 'dark' ? '#fff' : '#1C2420' }} />
                <span className="mt-1.5 block h-2 w-1/2 rounded-full" style={{ background: o.preview[2] }} />
              </span>
            </span>
            <span className="mt-3 flex items-center gap-2 text-sm font-semibold"><o.icon size={16} /> {o.label}</span>
          </ChoiceCard>
        ))}
      </div>
    </div>
  );
}

function NotificationsSection() {
  const t = useT();
  const [prefs, setPrefs] = useState(null);
  useEffect(() => { api('/notifications/preferences').then(setPrefs).catch(() => setPrefs({ topics: [] })); }, []);
  const topics = prefs?.topics || [];
  const on = topics.filter((x) => x.enabled || x.mandatory).length;
  return (
    <div className={card}>
      <SectionTitle icon={IconBell} title={t('Notification Preferences')} subtitle={t('Choose which kinds of notifications you receive.')} />
      {!prefs ? <p className="text-sm text-brand-ink/50"><IconLoader2 size={15} className="inline animate-spin" /> {t('Loading…')}</p> : (
        <>
          <p className="text-sm">{t('{on} of {total} notification types are on.', { on, total: topics.length })}</p>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {topics.map((x) => (
              <span key={x.topic} className={`rounded-full px-2.5 py-1 text-xs ${x.enabled || x.mandatory ? 'bg-emerald-50 text-emerald-800' : 'bg-brand-ink/5 text-brand-ink/50 line-through'}`}>{x.label}</span>
            ))}
          </div>
          <p className="mt-4 text-xs text-brand-ink/55">{t('Safety, security, account and privacy notices are always sent.')}</p>
          <div className="mt-5"><Link to="/notifications?tab=preferences" className={btnPrimary}>{t('Manage notification preferences')} <IconChevronRight size={15} /></Link></div>
        </>
      )}
    </div>
  );
}

function PasswordInput({ id, value, onChange, autoComplete, label }) {
  const [show, setShow] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium mb-1.5">{label}</label>
      <div className="relative">
        <input id={id} type={show ? 'text' : 'password'} value={value} onChange={onChange} autoComplete={autoComplete} className={`${input} pr-11`} />
        <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-brand-ink/40 hover:text-brand-ink/70">
          {show ? <IconEyeOff size={18} /> : <IconEye size={18} />}
        </button>
      </div>
    </div>
  );
}

function SecuritySection({ account, role }) {
  const t = useT();
  const navigate = useNavigate();
  const [form, setForm] = useState({ current: '', next: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const googleOnly = account?.sign_in_method === 'google';
  const rule = form.next.length >= 8 && /[A-Za-z]/.test(form.next) && /\d/.test(form.next);

  const change = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.current || !form.next || !form.confirm) return setError(t('Please fill in all three fields.'));
    if (!rule) return setError(t('Use at least 8 characters with letters and numbers.'));
    if (form.next !== form.confirm) return setError(t('The new passwords do not match.'));
    if (form.next === form.current) return setError(t('Choose a password different from your current one.'));
    setBusy(true);
    try {
      await api('/users/me', { method: 'PATCH', body: JSON.stringify({ current_password: form.current, new_password: form.next }) });
      setForm({ current: '', next: '', confirm: '' });
      showToast(t('Password changed.'));
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };

  const logout = () => confirmLogout(() => {
    localStorage.removeItem('openup_token');
    localStorage.removeItem('openup_user');
    navigate('/', { state: { authMode: 'login' } });
  });

  return (
    <div className="space-y-5">
      <div className={card}>
        <SectionTitle icon={IconLock} title={t('Account & Security')} subtitle={t('Your own sign-in and password.')} />
        {account && (
          <>
            <Row label={t('Email')}>{account.email}</Row>
            <Row label={t('Sign-in method')}>
              {account.sign_in_method === 'google' ? <span className="inline-flex items-center gap-1.5"><IconBrandGoogle size={15} /> Google</span>
                : account.sign_in_method === 'password+google' ? <span className="inline-flex items-center gap-1.5"><IconMail size={15} /> {t('Email & password')} · <IconBrandGoogle size={15} /> Google</span>
                  : <span className="inline-flex items-center gap-1.5"><IconMail size={15} /> {t('Email & password')}</span>}
            </Row>
            <Row label={t('Account status')}><span className="capitalize">{t(account.status === 'active' ? 'Active' : account.status)}</span></Row>
          </>
        )}
      </div>

      <div className={card}>
        <h3 className="font-semibold">{t('Change password')}</h3>
        {googleOnly ? (
          <p className="mt-2 text-sm text-brand-ink/60">{t('You sign in with Google, so your password is managed by your Google account.')}</p>
        ) : (
          <form onSubmit={change} className="mt-4 space-y-3 max-w-md" noValidate>
            <PasswordInput id="pw-current" label={t('Current password')} autoComplete="current-password" value={form.current} onChange={(e) => setForm({ ...form, current: e.target.value })} />
            <PasswordInput id="pw-new" label={t('New password')} autoComplete="new-password" value={form.next} onChange={(e) => setForm({ ...form, next: e.target.value })} />
            <p className={`text-xs ${form.next && !rule ? 'text-amber-700' : 'text-brand-ink/50'}`}>{t('At least 8 characters, with letters and numbers.')}</p>
            <PasswordInput id="pw-confirm" label={t('Confirm new password')} autoComplete="new-password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} />
            {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <button type="submit" disabled={busy} className={btnPrimary}>{busy && <IconLoader2 size={15} className="animate-spin" />} {t('Update password')}</button>
          </form>
        )}
      </div>

      <div className={card}>
        <h3 className="font-semibold">{t('Session')}</h3>
        <p className="mt-1 text-sm text-brand-ink/60">{t('Sign out of OpenUp on this device. Sessions also end automatically after 8 hours.')}</p>
        <button type="button" onClick={logout} className={`${btnGhost} mt-4`}><IconLogout size={16} /> {t('Log out')}</button>
        {role === 'admin' && (
          <p className="mt-4 rounded-xl bg-brand-bg/70 px-4 py-3 text-xs text-brand-ink/60">
            {t('This page covers only your own account. Platform-wide security is managed in')} <Link to="/admin/settings" className="font-medium text-brand-primary underline">{t('System Settings')}</Link>.
          </p>
        )}
      </div>
    </div>
  );
}

function PrivacySection({ role }) {
  const t = useT();
  const links = {
    resident: [
      { to: '/privacy-settings', icon: IconShieldCheck, title: t('Privacy Settings'), text: t('Consent, sharing your wellness data with psychologists, downloading or deleting your data.') },
      { to: '/messages', icon: IconLock, title: t('Anonymous messaging'), text: t('Choose per conversation whether a psychologist sees your name.') },
    ],
    psychologist: [
      { to: '/privacy-settings', icon: IconShieldCheck, title: t('Privacy Settings'), text: t('Your consent and personal data requests.') },
    ],
    lgu: [
      { to: '/privacy-settings', icon: IconShieldCheck, title: t('My consent & personal data'), text: t('Your own Barangay Administrator agreement and data requests.') },
      { to: '/lgu/data-governance', icon: IconFileText, title: t('Data Governance & Consent'), text: t('How residents’ data is protected in your barangay.') },
    ],
    admin: [
      { to: '/admin/privacy', icon: IconShieldCheck, title: t('Privacy Management'), text: t('Platform privacy policy, data requests and audit logs.') },
    ],
  }[role];
  return (
    <div className="space-y-5">
      <div className={card}>
        <SectionTitle icon={IconShieldCheck} title={t('Privacy & Safety')} subtitle={t('Your privacy controls live on their own pages, so nothing is repeated here.')} />
        <div className="grid gap-3">{links.map((l) => <LinkCard key={l.to} {...l} />)}</div>
      </div>
      <div className={card}>
        <h3 className="font-semibold">{t('Your information is protected')}</h3>
        <ul className="mt-3 space-y-2 text-sm text-brand-ink/70">
          <li className="flex gap-2"><IconCheck size={16} className="text-brand-primary shrink-0 mt-0.5" /> {t('Journals, mood check-ins, assessment answers and AI conversations are private to the resident.')}</li>
          <li className="flex gap-2"><IconCheck size={16} className="text-brand-primary shrink-0 mt-0.5" /> {t('Messages are encrypted on OpenUp’s servers.')}</li>
          <li className="flex gap-2"><IconCheck size={16} className="text-brand-primary shrink-0 mt-0.5" /> {t('Access to sensitive records is logged in the audit log.')}</li>
        </ul>
      </div>
      {(role === 'resident' || role === 'psychologist') && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5">
          <h3 className="font-semibold text-rose-900">{t('If you or someone else is in danger')}</h3>
          <p className="mt-1 text-sm text-rose-900/80">{t('OpenUp is not an emergency service. Please call for help right away.')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a href="tel:1553" className="interactive inline-flex items-center gap-1.5 rounded-full bg-rose-700 px-4 py-2 text-sm font-semibold text-white"><IconPhone size={15} /> NCMH 1553</a>
            <a href="tel:911" className="interactive inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-medium text-rose-800 ring-1 ring-rose-200"><IconPhone size={15} /> 911</a>
          </div>
        </div>
      )}
    </div>
  );
}

const FAQ = {
  resident: [
    ['How do I book a counseling session?', 'Open Book Counseling, choose a psychologist and an available time, then send your request. After the psychologist accepts, pay within the time shown to confirm it.'],
    ['Can I message a psychologist without booking?', 'Yes. Use Message on a psychologist’s card. You stay anonymous unless you choose to share your identity.'],
    ['Who can see my mood logs and check-ins?', 'Only you. Psychologists you booked can see them only if you turn on sharing in Privacy Settings.'],
    ['How do I use a Care Credit?', 'Care Credits from your barangay appear when you pay for a confirmed session. Choose “Use Care Credit” at payment.'],
    ['How often can I take the wellness check-in?', 'Once a month. Your past results and trend stay on the Wellness Check-In page.'],
  ],
  psychologist: [
    ['How do I set my available hours?', 'Open Schedule to set your weekly hours and date-specific changes. Residents only see times you have opened.'],
    ['Why do some residents appear as “Anonymous”?', 'Residents can message you anonymously. Their name appears once they share their identity or book a session with you.'],
    ['When does the audio call open?', 'From 15 minutes before a confirmed session until 3 hours after its start.'],
    ['How are my earnings calculated?', 'Paid and completed sessions count as earnings, after the platform fee. See Reports for details.'],
  ],
  lgu: [
    ['How do I issue Care Credits?', 'Open OpenUp Care Credits, choose residents and the amount. Each credit uses funds from your barangay budget.'],
    ['Can I see residents’ assessment answers or journals?', 'No. Barangay staff only see safety alerts and community-level summaries, never private answers, journals or consultation notes.'],
    ['How do I export reports?', 'Use Export Report on each module and choose the period and format (PDF or CSV).'],
  ],
  admin: [
    ['Where are platform settings?', 'System Settings controls platform-wide configuration. This Settings page is only for your own account.'],
    ['Where do problem reports go?', 'Reports from users appear below. You are notified when a new one arrives.'],
  ],
};

function HelpSection({ role }) {
  const t = useT();
  const [open, setOpen] = useState(0);
  return (
    <div className="space-y-5">
      <div className={card}>
        <SectionTitle icon={IconLifebuoy} title={t('Help & Support')} subtitle={t('Answers to common questions.')} />
        <div className="divide-y divide-brand-ink/[0.07]">
          {FAQ[role].map(([q, a], i) => (
            <div key={q}>
              <button type="button" onClick={() => setOpen(open === i ? -1 : i)} aria-expanded={open === i} className="interactive flex w-full items-center justify-between gap-3 py-3.5 text-left text-sm font-medium">
                {t(q)} <IconChevronDown size={17} className={`shrink-0 text-brand-ink/40 transition-transform ${open === i ? 'rotate-180' : ''}`} />
              </button>
              {open === i && <p className="pb-4 text-sm text-brand-ink/65">{t(a)}</p>}
            </div>
          ))}
        </div>
      </div>
      <div className={card}>
        <h3 className="font-semibold">{t('Still need help?')}</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <LinkCard to="/settings?section=report" icon={IconBug} title={t('Report a Problem')} text={t('Tell the OpenUp team what went wrong.')} />
          {role === 'resident' && <LinkCard to="/resources" icon={IconFileText} title={t('Wellness Resources')} text={t('Articles, guides and exercises.')} />}
          {role !== 'admin' && <LinkCard to="/privacy-policy" icon={IconShieldCheck} title={t('Privacy questions')} text={t('Contact the system administrator through your barangay health office.')} />}
        </div>
      </div>
      {role === 'admin' && <ProblemReportsInbox />}
    </div>
  );
}

const CAT_LABEL = { bug: 'Something isn’t working', account: 'Account or sign-in', appointment: 'Appointments', payment: 'Payments or Care Credits', content: 'Content or messages', privacy: 'Privacy concern', other: 'Something else' };
const STATUS_LABEL = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved' };
const STATUS_TONE = { open: 'bg-amber-50 text-amber-800', in_progress: 'bg-sky-50 text-sky-800', resolved: 'bg-emerald-50 text-emerald-800' };

function ProblemReportsInbox() {
  const t = useT();
  const [rows, setRows] = useState(null);
  const [filter, setFilter] = useState('open');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    api(`/admin/problem-reports${filter ? `?status=${filter}` : ''}`).then((d) => alive && setRows(d)).catch(() => alive && setRows([]));
    return () => { alive = false; };
  }, [filter, tick]);
  const setStatus = async (id, status) => {
    try { await api(`/admin/problem-reports/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }); showToast(t('Report updated.')); setTick((n) => n + 1); } catch (e) { showToast(e.message, 'error'); }
  };
  return (
    <div className={card}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold">{t('Problem reports from users')}</h3>
        <select value={filter} onChange={(e) => { setRows(null); setFilter(e.target.value); }} className="rounded-lg border border-brand-ink/15 bg-brand-surface px-3 py-1.5 text-sm">
          <option value="open">{t('Open')}</option><option value="in_progress">{t('In progress')}</option><option value="resolved">{t('Resolved')}</option><option value="">{t('All')}</option>
        </select>
      </div>
      {!rows ? <p className="mt-4 text-sm text-brand-ink/50"><IconLoader2 size={15} className="inline animate-spin" /> {t('Loading…')}</p>
        : rows.length === 0 ? <p className="mt-4 text-sm text-brand-ink/50">{t('No reports here.')}</p> : (
          <ul className="mt-3 divide-y divide-brand-ink/[0.07]">
            {rows.map((r) => (
              <li key={r.report_id} className="py-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium text-sm">{r.subject}</p>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_TONE[r.status]}`}>{t(STATUS_LABEL[r.status])}</span>
                  <span className="text-[11px] text-brand-ink/45">{t(CAT_LABEL[r.category])} · {r.User?.name || t('Deleted user')} ({r.reporter_role}) · {new Date(r.created_at).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                </div>
                <p className="mt-1 text-sm text-brand-ink/70 whitespace-pre-wrap">{r.description}</p>
                {r.page && <p className="mt-1 text-[11px] text-brand-ink/45">{t('Page')}: {r.page}</p>}
                <div className="mt-2 flex gap-2">
                  {r.status !== 'in_progress' && r.status !== 'resolved' && <button type="button" onClick={() => setStatus(r.report_id, 'in_progress')} className="text-xs font-medium text-sky-700 hover:underline">{t('Mark in progress')}</button>}
                  {r.status !== 'resolved' && <button type="button" onClick={() => setStatus(r.report_id, 'resolved')} className="text-xs font-medium text-emerald-700 hover:underline">{t('Mark resolved')}</button>}
                </div>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}

function ReportSection() {
  const t = useT();
  const [form, setForm] = useState({ category: '', subject: '', description: '', page: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [mine, setMine] = useState(null);
  const [tick, setTick] = useState(0);
  useEffect(() => { api('/support/reports/mine').then(setMine).catch(() => setMine([])); }, [tick]);
  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (!form.category) return setError(t('Choose what the problem is about.'));
    if (form.subject.trim().length < 4) return setError(t('Add a short title (at least 4 characters).'));
    if (form.description.trim().length < 10) return setError(t('Describe the problem (at least 10 characters).'));
    setBusy(true);
    try {
      await api('/support/reports', { method: 'POST', body: JSON.stringify(form) });
      setForm({ category: '', subject: '', description: '', page: '' });
      showToast(t('Thank you. Your report was sent to the OpenUp team.'));
      setTick((n) => n + 1);
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-5">
      <div className={card}>
        <SectionTitle icon={IconBug} title={t('Report a Problem')} subtitle={t('Something not working, or a concern? The OpenUp team will look into it.')} />
        <form onSubmit={submit} className="space-y-4 max-w-xl" noValidate>
          <div>
            <label htmlFor="rp-cat" className="block text-sm font-medium mb-1.5">{t('What is it about?')}</label>
            <select id="rp-cat" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={input}>
              <option value="">{t('Choose one')}</option>
              {Object.entries(CAT_LABEL).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="rp-subject" className="block text-sm font-medium mb-1.5">{t('Title')}</label>
            <input id="rp-subject" maxLength={120} value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder={t('e.g. Payment page does not load')} className={input} />
          </div>
          <div>
            <label htmlFor="rp-desc" className="block text-sm font-medium mb-1.5">{t('What happened?')}</label>
            <textarea id="rp-desc" rows={5} maxLength={2000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder={t('What were you doing, and what went wrong?')} className={input} />
            <p className="mt-1 text-xs text-brand-ink/50">{t('Please don’t include passwords or private health details.')}</p>
          </div>
          <div>
            <label htmlFor="rp-page" className="block text-sm font-medium mb-1.5">{t('Which page? (optional)')}</label>
            <input id="rp-page" maxLength={200} value={form.page} onChange={(e) => setForm({ ...form, page: e.target.value })} placeholder={t('e.g. My Appointments')} className={input} />
          </div>
          {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <button type="submit" disabled={busy} className={btnPrimary}>{busy && <IconLoader2 size={15} className="animate-spin" />} {t('Send report')}</button>
        </form>
      </div>
      {mine?.length > 0 && (
        <div className={card}>
          <h3 className="font-semibold">{t('Your reports')}</h3>
          <ul className="mt-3 divide-y divide-brand-ink/[0.07]">
            {mine.map((r) => (
              <li key={r.report_id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                <span className="font-medium">{r.subject}</span>
                <span className="flex items-center gap-2 text-xs text-brand-ink/50">
                  {new Date(r.created_at).toLocaleDateString('en-PH', { dateStyle: 'medium' })}
                  <span className={`rounded-full px-2 py-0.5 font-medium ${STATUS_TONE[r.status]}`}>{t(STATUS_LABEL[r.status])}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function AboutSection() {
  const t = useT();
  return (
    <div className={card}>
      <SectionTitle icon={IconInfoCircle} title={t('About OpenUp')} />
      <p className="text-sm text-brand-ink/75 leading-relaxed">{t('OpenUp is a community mental-health platform for participating barangays. It connects residents with licensed psychologists and offers wellness tools such as mood tracking, journaling, a monthly wellness check-in, wellness resources and an AI Crisis Companion.')}</p>
      <div className="mt-4">
        <Row label={t('Version')}>1.0</Row>
        <Row label={t('Developed by')}>University of Cebu – Main Campus, College of Computer Studies</Row>
        <Row label={t('Wellness check-in')}>DASS-21 (Lovibond & Lovibond, 1995)</Row>
      </div>
      <p className="mt-4 rounded-xl bg-brand-bg/70 px-4 py-3 text-xs text-brand-ink/60">{t('OpenUp is not an emergency service. In a crisis, call NCMH 1553 (free, 24/7) or 911.')}</p>
    </div>
  );
}

function LegalSection({ role }) {
  const t = useT();
  return (
    <div className={card}>
      <SectionTitle icon={IconFileText} title={t('Legal & Policies')} subtitle={t('The documents you agreed to when you signed up.')} />
      <div className="grid gap-3">
        <LinkCard to="/terms" icon={IconFileText} title={t('Terms and Conditions')} text={t('Rules for using OpenUp.')} external />
        <LinkCard to={role === 'lgu' ? '/privacy-policy?for=lgu' : '/privacy-policy'} icon={IconShieldCheck} title={role === 'lgu' ? t('Barangay Administrator Privacy & Confidentiality Agreement') : t('Privacy Policy')} text={t('How your information is collected, used and protected.')} external />
      </div>
      <p className="mt-4 text-xs text-brand-ink/50">{t('OpenUp follows the Data Privacy Act of 2012 (Republic Act No. 10173).')}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
function Settings() {
  const t = useT();
  const user = JSON.parse(localStorage.getItem('openup_user') || 'null');
  const role = user?.role;
  const [params, setParams] = useSearchParams();
  const groups = groupsFor(role);
  const section = groups.some((g) => g.items.some((s) => s.key === params.get('section'))) ? params.get('section') : 'profile';
  const [account, setAccount] = useState(null);
  useEffect(() => { if (user) api('/users/me/account').then(setAccount).catch(() => {}); }, [user?.user_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const Shell = SHELL[role];
  const go = (key) => setParams({ section: key }, { replace: false });
  const content = {
    // Residents and psychologists edit their full profile right here (the
    // sidebar's "Profile" opens this page); LGU and admin see a summary.
    profile: role === 'resident' ? <Profile /> : role === 'psychologist' ? <PsychologistProfile /> : <ProfileSection account={account} role={role} />,
    language: <LanguageSection />,
    appearance: <AppearanceSection />,
    notifications: <NotificationsSection />,
    security: <SecuritySection account={account} role={role} />,
    privacy: <PrivacySection role={role} />,
    help: <HelpSection role={role} />,
    report: <ReportSection />,
    about: <AboutSection />,
    legal: <LegalSection role={role} />,
    subscription: role === 'resident' ? <ResidentSubscription embedded /> : null,
    contacts: role === 'lgu' ? <LguEmergencyContacts /> : role === 'admin' ? <AdminEmergencyContacts /> : null,
  };

  if (!user || !Shell) return null;

  return (
    <Shell>
      <div className="mb-5">
        <h1 className="font-display text-2xl font-semibold flex items-center gap-2"><IconSettings size={22} className="text-brand-primary" /> {t('Settings')}</h1>
        <p className="text-sm text-brand-ink/60">{t('Your preferences, account and support.')}</p>
      </div>

      {/* Mobile: section picker */}
      <label className="md:hidden block mb-4">
        <span className="sr-only">{t('Settings section')}</span>
        <select value={section} onChange={(e) => go(e.target.value)} className={input}>
          {groups.map((g) => (
            <optgroup key={g.label} label={t(g.label)}>
              {g.items.map((i) => <option key={i.key} value={i.key}>{t(i.label)}</option>)}
            </optgroup>
          ))}
        </select>
      </label>

      <div className="grid gap-5 md:grid-cols-[230px_minmax(0,1fr)] items-start">
        <nav aria-label={t('Settings sections')} className="hidden md:block bg-brand-surface rounded-2xl shadow-sm p-3 md:sticky md:top-4">
          {groups.map((g) => (
            <div key={g.label} className="mb-2 last:mb-0">
              <p className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-brand-ink/40">{t(g.label)}</p>
              {g.items.map((i) => {
                const active = section === i.key;
                return (
                  <button
                    key={i.key} type="button" onClick={() => go(i.key)} aria-current={active ? 'page' : undefined}
                    className={`interactive flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors ${active ? 'bg-brand-primary/10 text-brand-primary font-semibold' : 'text-brand-ink/70 hover:bg-brand-ink/5'}`}
                  >
                    <i.icon size={17} /> {t(i.label)}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
        <div key={section} className="checkin-enter min-w-0">{content[section]}</div>
      </div>
    </Shell>
  );
}

export default Settings;
