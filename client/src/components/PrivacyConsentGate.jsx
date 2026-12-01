import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  IconShieldLock, IconShieldCheck, IconLock, IconFileCheck, IconAlertTriangle, IconUserCheck, IconUser,
  IconStethoscope, IconBuildingCommunity, IconFileText, IconLogout, IconMail, IconRefresh, IconInfoCircle,
  IconArrowDown,
} from '@tabler/icons-react';
import { API_URL, authHeader, getStoredUser } from '../config';
import {
  SECTIONS, ROLE_SECTION, ROLE_LABEL, CONSENT_STATEMENT, CONTACT_TEXT, POLICY_EFFECTIVE_DATE,
} from '../utils/privacyPolicy';

// Roles that must consent (mirrors CONSENT_ROLES on the server).
const CONSENT_ROLES = ['resident', 'psychologist', 'lgu'];
// Pages anyone can open without consent.
const PUBLIC_PATHS = ['/', '/login', '/signup', '/privacy-policy'];
// Fired by main.jsx whenever the server answers CONSENT_REQUIRED, and by the
// Profile page after consent is withdrawn.
export const CONSENT_EVENT = 'openup:consent-changed';

const SECTION_ICON = { privacy: IconLock, purpose: IconFileCheck, limits: IconAlertTriangle, rights: IconUserCheck };
const ROLE_ICON = { resident: IconUser, psychologist: IconStethoscope, lgu: IconBuildingCommunity };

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
  const [atBottom, setAtBottom] = useState(true);
  const bodyRef = useRef(null);
  const roleSection = ROLE_SECTION[role];
  const RoleIcon = ROLE_ICON[role];

  const measure = () => {
    const el = bodyRef.current;
    if (el) setAtBottom(el.scrollTop + el.clientHeight >= el.scrollHeight - 8);
  };
  // Show the "scroll down" arrow when the policy text is taller than the box.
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
          <h2 id="consent-title" className="font-semibold text-2xl sm:text-[28px] text-brand-ink mt-5">Your Privacy Matters to Us</h2>
          <p className="text-sm sm:text-base text-brand-ink/60 mt-2 leading-relaxed">
            Before continuing, please review how OpenUp collects, uses, and protects your personal information.
          </p>
          <p className="text-xs text-brand-ink/40 mt-1.5">
            {ROLE_LABEL[role]} · Privacy Policy version {info.current_version} · Effective {POLICY_EFFECTIVE_DATE}
          </p>
          <div className="border-t border-brand-ink/10 mt-5" />
        </div>

        {/* Scrollable policy text */}
        <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden">
          <div ref={bodyRef} onScroll={measure} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-8 py-5 space-y-6">
            {info.outdated && (
              <p className="flex items-start gap-2 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-2xl p-3">
                <IconInfoCircle size={17} className="shrink-0 mt-0.5" />
                Our Privacy Policy has been updated since you last agreed. Please review it and give your consent again to continue.
              </p>
            )}
            {info.status === 'withdrawn' && (
              <p className="flex items-start gap-2 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-2xl p-3">
                <IconInfoCircle size={17} className="shrink-0 mt-0.5" />
                You withdrew your consent{info.updated_at ? ` on ${fmtDate(info.updated_at)}` : ''}. To use OpenUp again, please review and agree below.
              </p>
            )}
            {SECTIONS.map((sec) => <Section key={sec.key} icon={SECTION_ICON[sec.key]} {...sec} />)}
            {roleSection && <Section icon={RoleIcon} title={roleSection.title} intro={roleSection.intro} points={roleSection.points} />}
            <div className="border-t border-brand-ink/10 pt-5">
              <a
                href="/privacy-policy" target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-2 text-base font-medium text-brand-primary underline underline-offset-4 hover:text-brand-primary-dark"
              >
                <IconFileText size={19} className="shrink-0" /> Read Full Privacy Policy
              </a>
            </div>
          </div>
          {!atBottom && (
            <button
              type="button" aria-label="Scroll down to read more"
              onClick={() => bodyRef.current?.scrollBy({ top: bodyRef.current.clientHeight * 0.8, behavior: 'smooth' })}
              className="absolute bottom-3 left-1/2 -translate-x-1/2 w-11 h-11 rounded-full bg-white shadow-lg border border-brand-ink/10 flex items-center justify-center text-brand-ink hover:bg-brand-bg"
            >
              <IconArrowDown size={20} />
            </button>
          )}
        </div>

        {/* Fixed footer: consent checkbox and actions */}
        <div className="relative z-10 shrink-0 px-5 sm:px-8 pt-4 pb-5 sm:pb-6 border-t border-brand-ink/10 bg-white">
          <label className="flex items-start gap-3 cursor-pointer select-none">
            <input
              type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)}
              className="mt-1 w-4.5 h-4.5 shrink-0 accent-brand-primary cursor-pointer"
            />
            <span className="text-sm font-medium text-brand-ink leading-relaxed">{CONSENT_STATEMENT}</span>
          </label>
          {error && <p className="text-sm text-red-600 mt-3">{error}</p>}
          <div className="flex flex-col gap-3 mt-4">
            <button
              type="button" onClick={onAgree} disabled={!checked || busy}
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

function DeclinedScreen({ onReview, onLogout }) {
  return (
    <Screen>
      <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl p-6 sm:p-8 flex flex-col justify-center text-center">
        <div className="mx-auto"><Logo /></div>
        <span className="mx-auto mt-6 w-14 h-14 rounded-full bg-amber-50 text-amber-700 flex items-center justify-center">
          <IconShieldLock size={28} />
        </span>
        <h2 className="font-display text-xl font-semibold mt-4">Consent is required to continue</h2>
        <p className="text-sm text-brand-ink/70 mt-2 leading-relaxed">
          OpenUp needs your consent to collect and process your information before you can use its services,
          including mood check-ins, journals, counseling and messages. Your choice has been recorded and no
          further information will be collected.
        </p>
        <p className="flex items-start gap-2 text-left text-xs text-brand-ink/60 bg-brand-bg rounded-2xl p-3 mt-4">
          <IconMail size={15} className="shrink-0 mt-0.5" /> {CONTACT_TEXT}
        </p>
        <div className="flex flex-col gap-2 mt-6">
          <button onClick={onReview} className="text-sm font-semibold py-3 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">
            Review Privacy &amp; Consent again
          </button>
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
        if (!ok) { setResult({ userId, phase: 'error', info: { error: data?.error } }); return; }
        const phase = !data.required ? 'ok' : data.status === 'declined' ? 'declined' : 'required';
        setResult({ userId, phase, info: data });
      })
      .catch(() => { if (!cancelled) setResult({ userId, phase: 'error', info: {} }); });
    return () => { cancelled = true; };
  }, [gated, userId, reloadKey]);

  useEffect(() => {
    const onChange = () => setReloadKey((k) => k + 1);
    window.addEventListener(CONSENT_EVENT, onChange);
    return () => window.removeEventListener(CONSENT_EVENT, onChange);
  }, []);

  if (!gated) return children;

  const current = result && result.userId === userId ? result : null;
  if (!current) {
    return <Screen><p className="text-sm text-brand-ink/50">Checking your privacy settings…</p></Screen>;
  }
  if (current.phase === 'ok') return children;

  const logout = () => {
    localStorage.removeItem('openup_token');
    localStorage.removeItem('openup_user');
    setResult(null);
    navigate('/', { state: { authMode: 'login' } });
  };

  const decide = async (decision) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`${API_URL}/consent/me`, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, policy_version: current.info.current_version }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not save your choice. Please try again.');
        if (res.status === 409) setReloadKey((k) => k + 1);
        return;
      }
      setReviewing(false);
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
    return <DeclinedScreen onReview={() => { setError(''); setReviewing(true); }} onLogout={logout} />;
  }

  return (
    <ConsentModal
      role={user.role} info={current.info} busy={busy} error={error}
      onAgree={() => decide('accepted')} onDecline={() => decide('declined')}
    />
  );
}

export default PrivacyConsentGate;
