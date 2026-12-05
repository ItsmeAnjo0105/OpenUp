import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  IconShieldLock, IconShieldCheck, IconLock, IconFileCheck, IconAlertTriangle, IconUserCheck, IconUser,
  IconStethoscope, IconBuildingCommunity, IconFileText, IconLogout, IconMail, IconRefresh, IconInfoCircle,
  IconChartLine,
} from '@tabler/icons-react';
import { API_URL, authHeader, getStoredUser } from '../config';
import {
  SECTIONS, ROLE_SECTION, ROLE_LABEL, CONSENT_STATEMENT, LGU_CONSENT_STATEMENT, CONTACT_TEXT, POLICY_EFFECTIVE_DATE,
} from '../utils/privacyPolicy';
import PolicyContent from './PolicyContent';
import { CONSENT_EVENT } from '../utils/consentEvents';

// Roles that must consent (mirrors CONSENT_ROLES on the server).
const CONSENT_ROLES = ['resident', 'psychologist', 'lgu'];
// Pages anyone can open without consent.
// Privacy Settings stays open so someone who declined or withdrew consent can
// still request a copy or deletion of their data.
const PUBLIC_PATHS = ['/', '/login', '/signup', '/privacy-policy', '/terms', '/privacy-settings'];

const SECTION_ICON = { privacy: IconLock, purpose: IconFileCheck, limits: IconAlertTriangle, rights: IconUserCheck };
const ROLE_ICON = { resident: IconUser, psychologist: IconStethoscope, lgu: IconBuildingCommunity };

// The server (User_Consent table) decides whether consent is needed. This tab
// only remembers the last "you're fine" answer for this account, so pages open
// at once instead of flashing a "checking" screen, and a slow or waking server
// doesn't lock out someone who already agreed. The server is still asked on
// every load and still enforces consent on every request.
const OK_KEY = 'openup_consent_ok';
const readOk = (userId) => { try { const v = JSON.parse(localStorage.getItem(OK_KEY) || 'null'); return v && v.userId === userId ? v : null; } catch { return null; } };
const writeOk = (userId, version) => { try { localStorage.setItem(OK_KEY, JSON.stringify({ userId, version })); } catch { /* storage off */ } };
const clearOk = () => { try { localStorage.removeItem(OK_KEY); } catch { /* storage off */ } };

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-PH', { dateStyle: 'medium' }) : '');

// Shield tile + wordmark, as in the approved layout.
function Logo() {
  return (
    <div className="flex items-center gap-3">
      <span className="w-12 h-12 rounded-2xl bg-brand-primary/10 text-brand-primary flex items-center justify-center shrink-0" aria-hidden="true">
        <IconShieldCheck size={24} />
      </span>
      <div className="text-left">
        <p className="font-semibold text-lg leading-tight text-brand-ink">OpenUp</p>
        <p className="text-sm text-brand-ink/55 leading-tight">Privacy &amp; Data Protection</p>
      </div>
    </div>
  );
}

function Section({ icon: Icon, title, intro, points, paragraphs }) {
  return (
    <section>
      <h3 className="flex items-center gap-2.5 font-semibold text-brand-ink text-base sm:text-lg">
        <Icon size={20} className="text-brand-primary shrink-0" />
        {title}
      </h3>
      {intro && <p className="text-sm sm:text-[15px] text-brand-ink/65 mt-2 leading-relaxed">{intro}</p>}
      {paragraphs?.map((p) => <p key={p} className="text-sm sm:text-[15px] text-brand-ink/65 mt-2 leading-relaxed">{p}</p>)}
      {points && (
        <ul className="mt-2 space-y-1.5">
          {points.map((p) => (
            <li key={p} className="flex gap-2 text-sm text-brand-ink/65 leading-relaxed">
              <span className="mt-2 w-1 h-1 rounded-full bg-brand-primary/70 shrink-0" />
              <span>{p}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// Dimmed backdrop that the pop-up sits on. Nothing from the app renders behind
// it, so no dashboard data is requested until consent is given.
function Screen({ children }) {
  return (
    <div className="fixed inset-0 z-100 bg-brand-bg">
      <div className="absolute inset-0 bg-brand-ink/40 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6">
        {children}
      </div>
    </div>
  );
}

function ConsentModal({ role, info, onAgree, onDecline, busy, error }) {
  const [checked, setChecked] = useState(false);
  // The checkbox unlocks once the whole policy has been scrolled through.
  const [readAll, setReadAll] = useState(false);
  // Optional: residents may let psychologists they book see their mood
  // check-ins and assessment results. Off unless they turn it on.
  const [shareWellness, setShareWellness] = useState(Boolean(info.optional_consents?.share_wellness));
  const bodyRef = useRef(null);
  const roleSection = ROLE_SECTION[role];
  const RoleIcon = ROLE_ICON[role];
  const policy = info.policy || {};
  // Barangay Administrators get their own agreement once it is published
  // (policy.audience === 'lgu'); its text already covers their role.
  const lguAgreement = role === 'lgu' && policy.audience === 'lgu';
  const effective = policy.effective_date
    ? new Date(`${policy.effective_date}T00:00:00`).toLocaleDateString('en-PH', { dateStyle: 'long' })
    : POLICY_EFFECTIVE_DATE;

  const measure = () => {
    const el = bodyRef.current;
    if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - 12) setReadAll(true);
  };
  // Short enough to fit without scrolling counts as read.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <Screen>
      <div
        role="dialog" aria-modal="true" aria-labelledby="consent-title"
        className="relative bg-white w-full max-w-2xl max-h-[94vh] rounded-3xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="shrink-0 px-5 sm:px-8 pt-5 sm:pt-7">
          <Logo />
          <h2 id="consent-title" className="font-semibold text-2xl sm:text-[28px] text-brand-ink mt-5">{lguAgreement ? 'Barangay Administrator Privacy & Confidentiality Agreement' : 'Your Privacy Matters to Us'}</h2>
          <p className="text-sm sm:text-base text-brand-ink/60 mt-2 leading-relaxed">
            {lguAgreement
              ? 'Before entering the Barangay Dashboard, please read what resident information you can access, what you must protect, and the limits of your role.'
              : 'Before continuing, please review how OpenUp collects, uses, and protects your personal information.'}
          </p>
          <p className="text-xs text-brand-ink/40 mt-1.5">
            {ROLE_LABEL[role]} · {lguAgreement ? 'Agreement' : 'Privacy Policy'} version {info.current_version} · Effective {effective}
          </p>
          <div className="border-t border-brand-ink/10 mt-5" />
        </div>

        {/* Scrollable policy text */}
        <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
          <div
            ref={bodyRef} onScroll={measure} tabIndex={0} aria-label="Privacy Policy text"
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-8 py-5 space-y-6 focus:outline-none"
          >
            {info.outdated && (
              <div className="flex items-start gap-2 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-2xl p-3">
                <IconInfoCircle size={17} className="shrink-0 mt-0.5" />
                <div>
                  <p>Our Privacy Policy has been updated since you last agreed. Please review it and give your consent again to continue.</p>
                  {policy.summary_of_changes && <p className="mt-1.5 text-amber-900/80"><span className="font-medium">What changed:</span> {policy.summary_of_changes}</p>}
                </div>
              </div>
            )}
            {info.status === 'withdrawn' && (
              <p className="flex items-start gap-2 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-2xl p-3">
                <IconInfoCircle size={17} className="shrink-0 mt-0.5" />
                You withdrew your consent{info.updated_at ? ` on ${fmtDate(info.updated_at)}` : ''}. To use OpenUp again, please review and agree below.
              </p>
            )}
            {roleSection && !lguAgreement && <Section icon={RoleIcon} title={roleSection.title} intro={roleSection.intro} points={roleSection.points} />}
            {policy.content
              ? <PolicyContent content={policy.content} />
              : SECTIONS.map((sec) => <Section key={sec.key} icon={SECTION_ICON[sec.key]} {...sec} />)}
            {role === 'resident' && info.optional_consents && (
              <div className="rounded-2xl border border-brand-ink/10 bg-brand-bg/60 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-brand-ink/50">Optional</p>
                <label className="flex items-start gap-3 mt-2 cursor-pointer select-none">
                  <input
                    type="checkbox" checked={shareWellness} onChange={(e) => setShareWellness(e.target.checked)}
                    className="mt-1 w-4.5 h-4.5 shrink-0 accent-brand-primary cursor-pointer"
                  />
                  <span className="text-sm text-brand-ink leading-relaxed">
                    <span className="flex items-center gap-1.5 font-medium"><IconChartLine size={16} className="text-brand-primary" /> Share my wellness data with my psychologists</span>
                    <span className="block text-brand-ink/60 mt-0.5">
                      Psychologists you book can see your mood check-ins and assessment results to support your care. You can use OpenUp without this and change it anytime in Privacy Settings.
                    </span>
                  </span>
                </label>
              </div>
            )}
            <div className="border-t border-brand-ink/10 pt-5">
              <a
                href={lguAgreement ? '/privacy-policy?for=lgu' : '/privacy-policy'} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-2 text-base font-medium text-brand-primary underline underline-offset-4 hover:text-brand-primary-dark"
              >
                <IconFileText size={19} className="shrink-0" /> {lguAgreement ? 'Open the full agreement in a new tab' : 'Read Full Privacy Policy'}
              </a>
            </div>
          </div>
        </div>

        {/* Fixed footer: consent checkbox and actions */}
        <div className="relative z-10 shrink-0 px-5 sm:px-8 pt-4 pb-5 sm:pb-6 border-t border-brand-ink/10 bg-white">
          <label className={`flex items-start gap-3 select-none ${readAll ? 'cursor-pointer' : 'cursor-not-allowed opacity-60'}`}>
            <input
              type="checkbox" checked={checked} disabled={!readAll} onChange={(e) => setChecked(e.target.checked)}
              aria-describedby={readAll ? undefined : 'consent-read-hint'}
              className="mt-1 w-4.5 h-4.5 shrink-0 accent-brand-primary cursor-pointer disabled:cursor-not-allowed"
            />
            <span className="text-sm font-medium text-brand-ink leading-relaxed">{lguAgreement ? LGU_CONSENT_STATEMENT : CONSENT_STATEMENT}</span>
          </label>
          {!readAll && (
            <p id="consent-read-hint" className="text-xs text-brand-ink/50 mt-2 ml-7.5">Scroll to the end of the policy to continue.</p>
          )}
          {error && <p className="text-sm text-red-600 mt-3">{error}</p>}
          <div className="flex flex-col gap-3 mt-4">
            <button
              type="button" onClick={() => onAgree({ share_wellness: shareWellness })} disabled={!checked || !readAll || busy}
              className="w-full text-base font-semibold py-3.5 rounded-2xl bg-brand-primary text-white hover:bg-brand-primary-dark transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {busy ? 'Saving…' : 'Agree & Continue'}
            </button>
            <button
              type="button" onClick={onDecline} disabled={busy}
              className="w-full text-base font-medium py-3.5 rounded-2xl border border-brand-ink/15 text-brand-ink hover:bg-brand-ink/5 disabled:opacity-60"
            >
              Decline
            </button>
          </div>
        </div>
      </div>
    </Screen>
  );
}

function DeclinedScreen({ onReview, onLogout, role }) {
  return (
    <Screen>
      <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl p-6 sm:p-8 flex flex-col justify-center text-center">
        <div className="mx-auto"><Logo /></div>
        <span className="mx-auto mt-6 w-14 h-14 rounded-full bg-amber-50 text-amber-700 flex items-center justify-center">
          <IconShieldLock size={28} />
        </span>
        <h2 className="font-display text-xl font-semibold mt-4">Consent is required to continue</h2>
        <p className="text-sm text-brand-ink/70 mt-2 leading-relaxed">
          {role === 'lgu'
            ? 'You need to agree to the Barangay Administrator Privacy & Confidentiality Agreement before you can open the Barangay Dashboard or any resident information. Your choice has been recorded.'
            : 'OpenUp needs your consent to collect and process your information before you can use its services, including mood check-ins, journals, counseling and messages. Your choice has been recorded and no further information will be collected.'}
        </p>
        <p className="flex items-start gap-2 text-left text-xs text-brand-ink/60 bg-brand-bg rounded-2xl p-3 mt-4">
          <IconMail size={15} className="shrink-0 mt-0.5" /> {CONTACT_TEXT}
        </p>
        <div className="flex flex-col gap-2 mt-6">
          <button onClick={onReview} className="text-sm font-semibold py-3 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">
            Review Privacy &amp; Consent again
          </button>
          <a href="/privacy-settings" className="text-sm font-medium py-3 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5">
            Request a copy or deletion of my data
          </a>
          <button onClick={onLogout} className="inline-flex items-center justify-center gap-1.5 text-sm font-medium py-3 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5">
            <IconLogout size={16} /> Log out
          </button>
        </div>
      </div>
    </Screen>
  );
}

// Wraps every page. For residents, psychologists and LGU accounts it asks the
// server for their consent status and renders NOTHING from the app (no
// dashboard, no mood check-in, no data requests) until consent for the
// current policy version is on record. The server enforces the same rule on
// its side, so skipping this screen can't unlock any data.
function PrivacyConsentGate({ children }) {
  const location = useLocation();
  const navigate = useNavigate();
  const user = getStoredUser();
  const userId = user?.user_id;
  const gated = Boolean(userId) && CONSENT_ROLES.includes(user?.role) && !PUBLIC_PATHS.includes(location.pathname);

  // { userId, phase: 'ok' | 'required' | 'declined' | 'error', info }
  const [result, setResult] = useState(null);
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!gated) return undefined;
    let cancelled = false;
    fetch(`${API_URL}/consent/me`, { headers: authHeader() })
      .then((res) => res.json().catch(() => null).then((data) => ({ ok: res.ok, status: res.status, data })))
      .then(({ ok, status, data }) => {
        if (cancelled) return;
        // A server that predates Privacy & Consent has no /consent/me (404). The
        // server is what enforces consent, so don't lock users out of the app
        // while the backend is still being redeployed.
        if (status === 404) { setResult({ userId, phase: 'ok', info: {} }); return; }
        if (!ok) {
          // Already agreed on this device: don't block on a server hiccup.
          setResult(readOk(userId) && status >= 500 ? { userId, phase: 'ok', info: {} } : { userId, phase: 'error', info: { error: data?.error } });
          return;
        }
        const phase = !data.required ? 'ok' : data.status === 'declined' ? 'declined' : 'required';
        if (phase === 'ok') writeOk(userId, data.current_version); else clearOk();
        setResult({ userId, phase, info: data });
      })
      .catch(() => { if (!cancelled) setResult(readOk(userId) ? { userId, phase: 'ok', info: {} } : { userId, phase: 'error', info: {} }); });
    return () => { cancelled = true; };
  }, [gated, userId, reloadKey]);

  useEffect(() => {
    const onChange = () => setReloadKey((k) => k + 1);
    window.addEventListener(CONSENT_EVENT, onChange);
    return () => window.removeEventListener(CONSENT_EVENT, onChange);
  }, []);

  if (!gated) return children;

  // Until the server answers, an account that already agreed sees the page right away.
  const current = result && result.userId === userId ? result : (readOk(userId) ? { userId, phase: 'ok', info: {} } : null);
  if (!current) {
    return <Screen><p className="text-sm text-brand-ink/50">Checking your privacy settings…</p></Screen>;
  }
  if (current.phase === 'ok') return children;

  const logout = () => {
    localStorage.removeItem('openup_token');
    localStorage.removeItem('openup_user');
    clearOk();
    setResult(null);
    navigate('/', { state: { authMode: 'login' } });
  };

  const decide = async (decision, optional) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`${API_URL}/consent/me`, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision,
          policy_version: current.info.current_version,
          ...(optional && user.role === 'resident' ? { optional_consents: optional } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not save your choice. Please try again.');
        if (res.status === 409) setReloadKey((k) => k + 1);
        return;
      }
      setReviewing(false);
      if (decision === 'accepted') writeOk(userId, data.policy_version || current.info.current_version); else clearOk();
      setResult({ userId, phase: decision === 'accepted' ? 'ok' : 'declined', info: { ...current.info, ...data } });
    } catch {
      setError('Could not reach the server. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  if (current.phase === 'error') {
    return (
      <Screen>
        <div className="bg-white rounded-3xl shadow-2xl p-8 max-w-md w-full text-center">
          <div className="flex justify-center"><Logo /></div>
          <p className="text-sm text-brand-ink/70 mt-6">
            {current.info.error || "We couldn't check your privacy consent. The server may be starting up."}
          </p>
          <div className="flex flex-col gap-2 mt-6">
            <button onClick={() => setReloadKey((k) => k + 1)} className="inline-flex items-center justify-center gap-1.5 text-sm font-semibold py-3 rounded-full bg-brand-primary text-white">
              <IconRefresh size={16} /> Try again
            </button>
            <button onClick={logout} className="text-sm font-medium py-3 rounded-full border border-brand-ink/20">Log out</button>
          </div>
        </div>
      </Screen>
    );
  }

  if (current.phase === 'declined' && !reviewing) {
    return <DeclinedScreen role={user.role} onReview={() => { setError(''); setReviewing(true); }} onLogout={logout} />;
  }

  return (
    <ConsentModal
      role={user.role} info={current.info} busy={busy} error={error}
      onAgree={(optional) => decide('accepted', optional)} onDecline={() => decide('declined')}
    />
  );
}

export default PrivacyConsentGate;
