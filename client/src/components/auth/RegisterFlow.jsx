import { useEffect, useState } from 'react';
import { IconEye, IconEyeOff, IconArrowRight, IconMailCheck } from '@tabler/icons-react';
import { API_URL } from '../../config';
import { getGoogleIdToken, googleConfigured } from '../../firebase';
import GoogleButton from './GoogleButton';
import AgreementModal from './AgreementModal';

// Registration in three steps:
//   1. account  - email, password, confirm password  (+ OR / Sign up with Google)
//   2. details  - full name, role, barangay (+ license & credentials for psychologists)
//   3. verify   - 6-digit code emailed to them; the account is created only after this
// Google path: Google proves the email, so step 3 is skipped -- after step 2 the
// account is created and the user is logged in.
//
// Props: onVerified(email) after email sign-up, onLoggedIn({ token, user }) after
// Google, onBack() for Back on the first step, initialGoogle = { idToken, email, name }
// to start at step 2 (e.g. "Log in with Google" for someone with no account yet).

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const passwordProblem = (p) => (p.length < 8 ? 'Password must be at least 8 characters.' : (!/[A-Za-z]/.test(p) || !/\d/.test(p)) ? 'Password must include both letters and numbers.' : '');

// Age rules (the server checks the same): residents 15+, psychologists 21+.
const MIN_AGE = { resident: 15, psychologist: 21 };
const phToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
function birthdateProblem(value, role) {
  if (!value) return 'Please enter your birthdate.';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return 'Please enter a valid birthdate.';
  const today = phToday();
  if (value > today) return 'Your birthdate cannot be in the future.';
  const [ty, tm, td] = today.split('-').map(Number);
  const age = ty - +m[1] - ((tm < +m[2] || (tm === +m[2] && td < +m[3])) ? 1 : 0);
  if (age > 120 || +m[1] < 1900) return 'Please enter a valid birthdate.';
  if (age < MIN_AGE[role]) {
    return role === 'psychologist'
      ? `Psychologists must be at least ${MIN_AGE.psychologist} years old to register.`
      : `You must be at least ${MIN_AGE.resident} years old to use OpenUp.`;
  }
  return '';
}

const inputBase = 'w-full bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white transition';

function Label({ children, required = true, htmlFor }) {
  return (
    <label htmlFor={htmlFor} className="text-sm font-semibold text-slate-700 block mb-1.5">
      {children}{required && <span className="text-red-500"> *</span>}
    </label>
  );
}

function PasswordInput({ id, value, onChange, placeholder, autoComplete }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        id={id} type={show ? 'text' : 'password'} value={value} onChange={onChange} placeholder={placeholder}
        autoComplete={autoComplete} className={`${inputBase} pr-12`}
      />
      <button
        type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'}
        className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-600"
      >
        {show ? <IconEyeOff size={19} /> : <IconEye size={19} />}
      </button>
    </div>
  );
}

function NavButtons({ onBack, backDisabled, continueLabel = 'Continue', loading, disabled }) {
  return (
    <div className="flex items-center justify-between gap-3 pt-5 mt-5 border-t border-slate-100">
      <button
        type="button" onClick={onBack} disabled={backDisabled}
        className="px-6 py-3 rounded-full text-sm font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 transition disabled:text-slate-300 disabled:hover:bg-slate-100 disabled:cursor-not-allowed"
      >
        Back
      </button>
      <button
        type="submit" disabled={loading || disabled}
        className="lp-btn-lift inline-flex items-center gap-2 px-7 py-3 rounded-full text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 shadow-lg shadow-teal-700/25 transition disabled:opacity-60"
      >
        {loading ? 'Please wait…' : continueLabel} {!loading && <IconArrowRight size={17} />}
      </button>
    </div>
  );
}

function RegisterFlow({ onVerified, onLoggedIn, onBack, initialGoogle = null }) {
  const [step, setStep] = useState(initialGoogle ? 'details' : 'account');
  const [google, setGoogle] = useState(initialGoogle); // { idToken, email, name } when signing up with Google
  const [account, setAccount] = useState({ email: '', password: '', confirm: '' });
  const [details, setDetails] = useState({ name: initialGoogle?.name || '', role: 'resident', barangay_id: '', license_no: '', credentials: '', birthdate: '', agree_terms: false });
  const [agreeError, setAgreeError] = useState('');
  const [showAgreement, setShowAgreement] = useState(false);
  const [barangays, setBarangays] = useState([]);
  const [barangayError, setBarangayError] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // verification step
  const [code, setCode] = useState('');
  const [sentAt, setSentAt] = useState(0);
  const [now, setNow] = useState(0);
  const [devNote, setDevNote] = useState('');

  useEffect(() => {
    fetch(`${API_URL}/barangays`)
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data)) setBarangays(data);
        else setBarangayError('Could not load the barangay list. The server may be starting up. Wait a moment and refresh the page.');
      })
      .catch(() => setBarangayError('Could not load the barangay list. The server may be starting up. Wait a moment and refresh the page.'));
  }, []);

  // 1-second clock for the code's expiry and the resend cooldown.
  useEffect(() => {
    if (step !== 'verify') return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [step]);

  const elapsed = sentAt && now ? Math.max(0, Math.floor((now - sentAt) / 1000)) : 0;
  const expiresIn = Math.max(0, 300 - elapsed);
  const resendIn = Math.max(0, 60 - elapsed);
  const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  const post = async (path, body) => {
    const res = await fetch(`${API_URL}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  };

  // ---- Step 1 ----
  const submitAccount = (e) => {
    e.preventDefault();
    const email = account.email.trim();
    if (!email || !account.password || !account.confirm) return setError('Please fill in all required fields.');
    if (!EMAIL_RE.test(email)) return setError('Please enter a valid email address.');
    const pw = passwordProblem(account.password);
    if (pw) return setError(pw);
    if (account.password !== account.confirm) return setError('Passwords do not match.');
    setError('');
    setGoogle(null);
    setStep('details');
  };

  const startGoogle = async () => {
    setError('');
    setLoading(true);
    try {
      const idToken = await getGoogleIdToken();
      const r = await post('/auth/google', { id_token: idToken });
      if (!r.ok) { setError(r.data.error || 'Google sign-in failed.'); return; }
      if (r.data.token) { onLoggedIn(r.data); return; } // already has an account
      setGoogle({ idToken, email: r.data.email, name: r.data.name });
      setDetails((d) => ({ ...d, name: d.name || r.data.name || '' }));
      setStep('details');
    } catch (err) {
      if (!err.cancelled) setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // ---- Step 2 ----
  const submitDetails = async (e) => {
    e.preventDefault();
    if (!details.name.trim() || !details.barangay_id) return setError('Please fill in all required fields.');
    const bd = birthdateProblem(details.birthdate, details.role);
    if (bd) return setError(bd);
    if (details.role === 'psychologist' && (!details.license_no.trim() || !details.credentials.trim())) {
      return setError('PRC license number and credentials are required for psychologists.');
    }
    if (!details.agree_terms) {
      setError('');
      return setAgreeError('Please agree to the Terms and Conditions and Privacy Policy to sign up.');
    }
    setError('');
    setAgreeError('');
    setLoading(true);
    try {
      if (google) {
        const r = await post('/auth/google', { id_token: google.idToken, profile: details });
        if (!r.ok) {
          setError(r.status === 401 ? 'Your Google session expired. Please choose your Google account again.' : (r.data.error || 'Could not create your account.'));
          if (r.status === 401) { setGoogle(null); setStep('account'); }
          return;
        }
        onLoggedIn(r.data);
        return;
      }
      const r = await post('/auth/register/start', {
        email: account.email.trim(), password: account.password, confirm_password: account.confirm, ...details,
      });
      if (!r.ok) {
        if (r.status === 429 && r.data.retry_in) { setStep('verify'); }
        setError(r.data.error || 'Something went wrong. Please try again.');
        return;
      }
      const t = Date.now();
      setSentAt(t); setNow(t); setCode('');
      setDevNote(r.data.dev_note || '');
      setStep('verify');
    } catch {
      setError('Could not reach the server. Check your connection.');
    } finally {
      setLoading(false);
    }
  };

  // ---- Step 3 ----
  const submitCode = async (e) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) return setError('Enter the 6-digit code from your email.');
    setError('');
    setLoading(true);
    try {
      const r = await post('/auth/register/verify', { email: account.email.trim(), code });
      if (!r.ok) { setError(r.data.error || 'Could not verify the code.'); return; }
      onVerified(r.data.email || account.email.trim());
    } catch {
      setError('Could not reach the server. Check your connection.');
    } finally {
      setLoading(false);
    }
  };

  const resend = async () => {
    setError('');
    setLoading(true);
    try {
      const r = await post('/auth/register/resend', { email: account.email.trim() });
      if (!r.ok) { setError(r.data.error || 'Could not resend the code.'); return; }
      const t = Date.now();
      setSentAt(t); setNow(t); setCode('');
    } catch {
      setError('Could not reach the server. Check your connection.');
    } finally {
      setLoading(false);
    }
  };

  const errorBox = error && <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-xl px-3 py-2 mt-4">{error}</p>;
  const stepNo = { account: 1, details: 2, verify: 3 }[step];

  return (
    <div>
      <p className="text-xs font-semibold text-teal-700 uppercase tracking-wide">
        Step {google ? (stepNo === 2 ? 2 : 1) : stepNo} of {google ? 2 : 3}
      </p>

      {step === 'account' && (
        <form onSubmit={submitAccount} noValidate>
          <h2 className="font-extrabold text-2xl text-slate-900 mt-1">Create your account</h2>
          <p className="text-slate-500 text-sm mt-1 mb-5">Takes less than a minute.</p>
          <div className="space-y-4">
            <div>
              <Label htmlFor="reg-email">Email</Label>
              <input
                id="reg-email" type="email" autoComplete="email" placeholder="Enter your email address"
                value={account.email} onChange={(e) => setAccount({ ...account, email: e.target.value })} className={inputBase}
              />
            </div>
            <div>
              <Label htmlFor="reg-password">Password</Label>
              <PasswordInput
                id="reg-password" autoComplete="new-password" placeholder="Create a password"
                value={account.password} onChange={(e) => setAccount({ ...account, password: e.target.value })}
              />
              <p className="text-xs text-slate-400 mt-1.5">Minimum 8 characters with letters and numbers.</p>
            </div>
            <div>
              <Label htmlFor="reg-confirm">Confirm Password</Label>
              <PasswordInput
                id="reg-confirm" autoComplete="new-password" placeholder="Confirm your password"
                value={account.confirm} onChange={(e) => setAccount({ ...account, confirm: e.target.value })}
              />
            </div>
          </div>
          {errorBox}
          <NavButtons onBack={onBack} backDisabled={!onBack} loading={loading} />

          <div className="flex items-center gap-4 my-5">
            <span className="flex-1 h-px bg-slate-200" />
            <span className="text-xs font-medium text-slate-400">OR</span>
            <span className="flex-1 h-px bg-slate-200" />
          </div>
          <GoogleButton onClick={startGoogle} disabled={loading || !googleConfigured} />
          {!googleConfigured && <p className="text-xs text-slate-400 text-center mt-2">Google sign-up is not set up yet.</p>}
        </form>
      )}

      {step === 'details' && (
        <form onSubmit={submitDetails} noValidate>
          <h2 className="font-extrabold text-2xl text-slate-900 mt-1">Tell us about you</h2>
          <p className="text-slate-500 text-sm mt-1 mb-5">
            {google ? <>Signing up with Google as <span className="font-semibold text-slate-700">{google.email}</span>.</> : 'This helps us connect you with the right support.'}
          </p>
          <div className="space-y-4">
            <div>
              <Label htmlFor="reg-name">Full name</Label>
              <input id="reg-name" autoComplete="name" placeholder="Enter your full name" value={details.name} onChange={(e) => setDetails({ ...details, name: e.target.value })} className={inputBase} />
            </div>
            <div>
              <Label htmlFor="reg-birthdate">Birthdate</Label>
              <input
                id="reg-birthdate" type="date" autoComplete="bday" min="1900-01-01" max={phToday()}
                value={details.birthdate} onChange={(e) => setDetails({ ...details, birthdate: e.target.value })} className={inputBase}
              />
              <p className="text-xs text-slate-400 mt-1.5">
                Kept private, never shown on your profile. {details.role === 'psychologist' ? 'Psychologists must be 21 or older.' : 'You must be 15 or older.'}
              </p>
            </div>
            <div>
              <Label htmlFor="reg-role">I am a</Label>
              <select id="reg-role" value={details.role} onChange={(e) => setDetails({ ...details, role: e.target.value })} className={inputBase}>
                <option value="resident">Resident</option>
                <option value="psychologist">Psychologist</option>
              </select>
            </div>
            {details.role === 'psychologist' && (
              <>
                <div>
                  <Label htmlFor="reg-license">PRC license number</Label>
                  <input id="reg-license" value={details.license_no} onChange={(e) => setDetails({ ...details, license_no: e.target.value })} className={inputBase} />
                </div>
                <div>
                  <Label htmlFor="reg-cred">Credentials</Label>
                  <input id="reg-cred" placeholder="e.g. PRC Lic. Psychologist" value={details.credentials} onChange={(e) => setDetails({ ...details, credentials: e.target.value })} className={inputBase} />
                </div>
                <p className="text-xs text-slate-400 -mt-2">
                  An admin will verify your license, and you'll set your session price from your profile, before you appear to residents.
                </p>
              </>
            )}
            <div>
              <Label htmlFor="reg-barangay">Barangay</Label>
              <select id="reg-barangay" value={details.barangay_id} onChange={(e) => setDetails({ ...details, barangay_id: e.target.value })} className={inputBase}>
                <option value="">Select your barangay</option>
                {barangays.map((b) => <option key={b.barangay_id} value={b.barangay_id}>{b.name}</option>)}
              </select>
              {barangayError && <p className="text-red-600 text-xs mt-1">{barangayError}</p>}
            </div>
          </div>
          <div className="mt-5">
            <label htmlFor="reg-agree" className="flex items-start gap-2.5 text-sm text-slate-600 cursor-pointer">
              <input
                id="reg-agree" type="checkbox" checked={details.agree_terms}
                onChange={(e) => {
                  // Ticking opens the agreements; only "I Agree" there checks the box.
                  if (e.target.checked) setShowAgreement(true);
                  else setDetails({ ...details, agree_terms: false });
                }}
                aria-invalid={Boolean(agreeError)} aria-describedby={agreeError ? 'reg-agree-error' : undefined}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-teal-700"
              />
              <span>
                By signing up, you agree to our{' '}
                <a href="/terms" target="_blank" rel="noopener noreferrer" className="font-semibold text-teal-700 hover:underline">Terms and Conditions</a>
                {' '}and{' '}
                <a href="/privacy-policy" target="_blank" rel="noopener noreferrer" className="font-semibold text-teal-700 hover:underline">Privacy Policy</a>.
              </span>
            </label>
            {agreeError && <p id="reg-agree-error" role="alert" className="text-xs text-red-600 mt-1.5 ml-6.5">{agreeError}</p>}
          </div>
          {errorBox}
          <NavButtons
            onBack={() => { setError(''); setAgreeError(''); if (google && initialGoogle) { onBack?.(); } else { setGoogle(null); setStep('account'); } }}
            loading={loading} continueLabel={google ? 'Create account' : 'Continue'}
          />
        </form>
      )}

      {showAgreement && (
        <AgreementModal
          onClose={() => setShowAgreement(false)}
          onAgree={() => { setDetails((d) => ({ ...d, agree_terms: true })); setAgreeError(''); setShowAgreement(false); }}
        />
      )}

      {step === 'verify' && (
        <form onSubmit={submitCode} noValidate>
          <div className="w-12 h-12 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center mt-3">
            <IconMailCheck size={24} />
          </div>
          <h2 className="font-extrabold text-2xl text-slate-900 mt-3">Verify your email</h2>
          <p className="text-slate-500 text-sm mt-1">
            We sent a 6-digit code to <span className="font-semibold text-slate-700">{account.email.trim()}</span>. Enter it below to activate your account.
          </p>
          <p className="text-xs text-slate-400 mt-1">Don't see it? Check your Spam or Promotions folder.</p>
          {devNote && <p className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2 mt-3">{devNote}</p>}
          <input
            type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="••••••"
            value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            aria-label="6-digit verification code"
            className={`${inputBase} mt-5 text-center text-2xl font-bold tracking-[0.6em] py-4`}
          />
          <div className="flex items-center justify-between text-xs mt-3">
            <span className={expiresIn === 0 ? 'text-red-600 font-medium' : 'text-slate-500'}>
              {sentAt ? (expiresIn > 0 ? `Code expires in ${mmss(expiresIn)}` : 'This code has expired.') : ''}
            </span>
            <button
              type="button" onClick={resend} disabled={loading || resendIn > 0}
              className="font-semibold text-teal-700 hover:underline disabled:text-slate-400 disabled:no-underline disabled:cursor-not-allowed"
            >
              {resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend code'}
            </button>
          </div>
          {errorBox}
          <NavButtons
            onBack={() => { setError(''); setStep('details'); }}
            loading={loading} disabled={code.length !== 6} continueLabel="Verify"
          />
        </form>
      )}
    </div>
  );
}

export default RegisterFlow;
