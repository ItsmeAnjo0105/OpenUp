import { useEffect, useRef, useState } from 'react';
import { IconEye, IconEyeOff, IconLoader2, IconArrowLeft, IconMailCheck, IconCircleCheck, IconLockPassword } from '@tabler/icons-react';
import { API_URL } from '../../config';
import { getGoogleIdToken, googleConfigured } from '../../firebase';
import GoogleButton from './GoogleButton';

// Log in (email + password, or Google) with "Forgot Password?" built in.
// Accounts live in OpenUp's own database, so a password reset is a 6-digit
// code emailed by our server, then a new password -- not a Firebase reset.
//
// Props: onLoggedIn({ token, user }), onNeedsGoogleProfile({ idToken, email, name })
// for a Google user with no OpenUp account yet, onSignup(), initialEmail, notice.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const passwordProblem = (p) => (p.length < 8 ? 'Password must be at least 8 characters.' : (!/[A-Za-z]/.test(p) || !/\d/.test(p)) ? 'Password must include both letters and numbers.' : '');

const inputBase = 'w-full bg-white border border-slate-200 rounded-2xl px-4 py-3 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/40 transition';
const inputError = 'border-red-300 focus:border-red-500 focus:ring-red-300/40';

function PasswordField({ id, value, onChange, placeholder, autoComplete, invalid }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input
        id={id} type={show ? 'text' : 'password'} value={value} onChange={onChange} placeholder={placeholder}
        autoComplete={autoComplete} aria-invalid={invalid || undefined}
        className={`${inputBase} pr-12 ${invalid ? inputError : ''}`}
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

const post = async (path, body) => {
  const res = await fetch(`${API_URL}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
};

function Spinner() {
  return <IconLoader2 size={17} className="animate-spin" />;
}

function LoginForm({ onLoggedIn, onNeedsGoogleProfile, onSignup, initialEmail = '', notice = '' }) {
  const [view, setView] = useState('login'); // login | forgot | reset | done
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState('');
  const busy = useRef(false); // blocks double submits even before React re-renders
  // reset flow
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [codeVerified, setCodeVerified] = useState(false); // the new-password step shows only after the code checks out
  const [sentAt, setSentAt] = useState(0);
  const [now, setNow] = useState(0);
  const [devNote, setDevNote] = useState('');

  useEffect(() => {
    if (view !== 'reset') return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [view]);
  const elapsed = sentAt && now ? Math.max(0, Math.floor((now - sentAt) / 1000)) : 0;
  const expiresIn = Math.max(0, 300 - elapsed);
  const resendIn = Math.max(0, 60 - elapsed);

  const go = (next) => { setError(''); setFieldErrors({}); setView(next); };

  const run = async (label, fn) => {
    if (busy.current) return;
    busy.current = true;
    setLoading(label);
    try { await fn(); } catch { setError('Could not reach the server. Check your connection.'); } finally { busy.current = false; setLoading(''); }
  };

  // ---- Log in ----
  const submitLogin = (e) => {
    e.preventDefault();
    const errs = {};
    if (!email.trim()) errs.email = 'Please enter your email address.';
    else if (!EMAIL_RE.test(email.trim())) errs.email = 'Please enter a valid email address.';
    if (!password) errs.password = 'Please enter your password.';
    setFieldErrors(errs);
    setError('');
    if (Object.keys(errs).length) return;
    run('login', async () => {
      const r = await post('/auth/login', { email: email.trim(), password });
      if (!r.ok) {
        if (r.status === 401) setFieldErrors({ password: 'Incorrect email or password. Please try again.' });
        else setError(r.data.error || 'Something went wrong. Please try again.');
        return;
      }
      onLoggedIn(r.data);
    });
  };

  const googleLogin = () => run('google', async () => {
    setError('');
    let idToken;
    try {
      idToken = await getGoogleIdToken();
    } catch (err) {
      if (!err.cancelled) setError(err.message);
      return;
    }
    const r = await post('/auth/google', { id_token: idToken });
    if (!r.ok) { setError(r.data.error || 'Google sign-in failed. Please try again.'); return; }
    if (r.data.token) { onLoggedIn(r.data); return; }
    onNeedsGoogleProfile?.({ idToken, email: r.data.email, name: r.data.name });
  });

  // ---- Forgot password ----
  const sendCode = (e) => {
    e?.preventDefault();
    if (!EMAIL_RE.test(email.trim())) { setFieldErrors({ email: 'Please enter a valid email address.' }); return; }
    setFieldErrors({});
    run('send', async () => {
      const r = await post('/auth/password/forgot', { email: email.trim() });
      if (!r.ok) { setError(r.data.error || 'Could not send the code. Please try again.'); return; }
      const t = Date.now();
      setSentAt(t); setNow(t); setCode(''); setCodeVerified(false); setDevNote(r.data.dev_note || '');
      setError('');
      setView('reset');
    });
  };

  // Step 2: check the code first; the new-password form appears only after this.
  const verifyCode = (e) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) { setFieldErrors({ code: 'Enter the 6-digit code from your email.' }); return; }
    setFieldErrors({});
    run('verify', async () => {
      const r = await post('/auth/password/verify-code', { email: email.trim(), code });
      if (!r.ok) { setError(r.data.error || 'Could not check the code. Please try again.'); return; }
      setError(''); setNewPassword(''); setConfirmPassword('');
      setCodeVerified(true);
    });
  };

  const submitReset = (e) => {
    e.preventDefault();
    const errs = {};
    const pw = passwordProblem(newPassword);
    if (pw) errs.newPassword = pw;
    else if (newPassword !== confirmPassword) errs.confirm = 'Passwords do not match.';
    setFieldErrors(errs);
    if (Object.keys(errs).length) return;
    run('reset', async () => {
      const r = await post('/auth/password/reset', { email: email.trim(), code, new_password: newPassword });
      if (!r.ok) {
        setError(r.data.error || 'Could not reset your password.');
        if ([404, 410, 429].includes(r.status) || /code/i.test(r.data.error || '')) setCodeVerified(false); // the code is no longer usable
        return;
      }
      setCodeVerified(false);
      setPassword(''); setNewPassword(''); setConfirmPassword(''); setCode('');
      setView('done');
    });
  };

  const fieldMsg = (key) => fieldErrors[key] && <p className="text-xs text-red-600 mt-1.5">{fieldErrors[key]}</p>;
  const errorBox = error && <p className="text-sm text-red-700 bg-red-50 border border-red-100 rounded-xl px-3 py-2">{error}</p>;
  const primaryBtn = 'lp-btn-lift w-full inline-flex items-center justify-center gap-2 bg-teal-700 text-white py-3 rounded-full font-semibold hover:bg-teal-800 transition-colors disabled:opacity-60';

  if (view === 'forgot') {
    return (
      <div>
        <button onClick={() => go('login')} className="text-xs font-medium text-slate-400 hover:text-slate-600 mb-4 inline-flex items-center gap-1">
          <IconArrowLeft size={14} /> Back to log in
        </button>
        <h2 className="font-extrabold text-2xl text-slate-900">Forgot your password?</h2>
        <p className="text-slate-500 text-sm mt-1 mb-5">Enter the email you registered with and we'll send you a 6-digit code to reset it.</p>
        <form onSubmit={sendCode} noValidate className="space-y-4">
          <div>
            <label htmlFor="fp-email" className="text-sm font-semibold text-slate-700 block mb-1.5">Email</label>
            <input id="fp-email" type="email" autoComplete="email" placeholder="Enter your email address" value={email}
              onChange={(e) => setEmail(e.target.value)} className={`${inputBase} ${fieldErrors.email ? inputError : ''}`} />
            {fieldMsg('email')}
          </div>
          {errorBox}
          <button type="submit" disabled={Boolean(loading)} className={primaryBtn}>
            {loading === 'send' ? <><Spinner /> Sending code…</> : 'Send reset code'}
          </button>
        </form>
      </div>
    );
  }

  if (view === 'reset') {
    return (
      <div>
        <button onClick={() => go('forgot')} className="text-xs font-medium text-slate-400 hover:text-slate-600 mb-4 inline-flex items-center gap-1">
          <IconArrowLeft size={14} /> Use a different email
        </button>
        <div className="w-12 h-12 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center">{codeVerified ? <IconLockPassword size={24} /> : <IconMailCheck size={24} />}</div>
        <h2 className="font-extrabold text-2xl text-slate-900 mt-3">{codeVerified ? 'Create a new password' : 'Check your email'}</h2>
        {codeVerified ? (
          <p className="text-slate-500 text-sm mt-1">For <span className="font-semibold text-slate-700">{email.trim()}</span>. Use at least 8 characters with letters and numbers.</p>
        ) : (
          <>
            <p className="text-slate-500 text-sm mt-1">
              If <span className="font-semibold text-slate-700">{email.trim()}</span> has an OpenUp account, we sent it a 6-digit reset code.
            </p>
            <p className="text-xs text-slate-400 mt-1">Don't see it? Check your Spam or Promotions folder.</p>
          </>
        )}
        {devNote && <p className="text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2 mt-3">{devNote}</p>}
        {!codeVerified ? (
          <form onSubmit={verifyCode} noValidate className="space-y-4 mt-5">
          <div>
            <label htmlFor="rp-code" className="text-sm font-semibold text-slate-700 block mb-1.5">Reset code</label>
            <input id="rp-code" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="••••••"
              value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className={`${inputBase} text-center text-xl font-bold tracking-[0.5em] ${fieldErrors.code ? inputError : ''}`} />
            {fieldMsg('code')}
            <div className="flex items-center justify-between text-xs mt-2">
              <span className={expiresIn === 0 ? 'text-red-600 font-medium' : 'text-slate-500'}>{expiresIn > 0 ? `Code expires in ${Math.floor(expiresIn / 60)}:${String(expiresIn % 60).padStart(2, '0')}` : 'This code has expired.'}</span>
              <button type="button" onClick={() => sendCode()} disabled={Boolean(loading) || resendIn > 0}
                className="font-semibold text-teal-700 hover:underline disabled:text-slate-400 disabled:no-underline disabled:cursor-not-allowed">
                {resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend code'}
              </button>
            </div>
          </div>
          {errorBox}
          <button type="submit" disabled={Boolean(loading) || code.length !== 6} className={primaryBtn}>
            {loading === 'verify' ? <><Spinner /> Checking code…</> : 'Verify code'}
          </button>
        </form>
        ) : (
        <form onSubmit={submitReset} noValidate className="space-y-4 mt-5">
          <div className="flex items-center gap-2 text-sm text-teal-800 bg-teal-50 rounded-xl px-3 py-2">
            <IconCircleCheck size={16} /> Code verified. Now create your new password.
          </div>
          <div>
            <label htmlFor="rp-new" className="text-sm font-semibold text-slate-700 block mb-1.5">New password</label>
            <PasswordField id="rp-new" autoComplete="new-password" placeholder="Create a new password" value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)} invalid={Boolean(fieldErrors.newPassword)} />
            {fieldErrors.newPassword ? fieldMsg('newPassword') : <p className="text-xs text-slate-400 mt-1.5">Minimum 8 characters with letters and numbers.</p>}
          </div>
          <div>
            <label htmlFor="rp-confirm" className="text-sm font-semibold text-slate-700 block mb-1.5">Confirm new password</label>
            <PasswordField id="rp-confirm" autoComplete="new-password" placeholder="Confirm your new password" value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)} invalid={Boolean(fieldErrors.confirm)} />
            {fieldMsg('confirm')}
          </div>
          {errorBox}
          <button type="submit" disabled={Boolean(loading)} className={primaryBtn}>
            {loading === 'reset' ? <><Spinner /> Saving…</> : 'Reset password'}
          </button>
          <button type="button" onClick={() => { setCodeVerified(false); setError(''); }} className="w-full text-xs font-medium text-slate-400 hover:text-slate-600">Use a different code</button>
        </form>
        )}
      </div>
    );
  }

  if (view === 'done') {
    return (
      <div className="text-center">
        <span className="mx-auto w-14 h-14 rounded-full bg-teal-50 text-teal-700 flex items-center justify-center"><IconCircleCheck size={30} /></span>
        <h2 className="font-extrabold text-2xl text-slate-900 mt-4">Password updated</h2>
        <p className="text-slate-500 text-sm mt-2">Your password was reset successfully. You can now log in with your new password.</p>
        <button onClick={() => go('login')} className={`${primaryBtn} mt-6`}>Back to log in</button>
      </div>
    );
  }

  return (
    <div>
      <h2 className="font-extrabold text-2xl text-slate-900">Welcome back</h2>
      <p className="text-slate-500 text-sm mt-1 mb-5">Log in to continue.</p>
      {notice && <p className="text-sm text-teal-700 bg-teal-50 rounded-lg px-3 py-2 mb-4">{notice}</p>}

      <form onSubmit={submitLogin} noValidate className="space-y-4">
        <div>
          <label htmlFor="login-email" className="text-sm font-semibold text-slate-700 block mb-1.5">Email</label>
          <input
            id="login-email" type="email" autoComplete="email" placeholder="Enter your email address"
            value={email} onChange={(e) => { setEmail(e.target.value); if (fieldErrors.email) setFieldErrors((f) => ({ ...f, email: '' })); }}
            aria-invalid={Boolean(fieldErrors.email) || undefined}
            className={`${inputBase} ${fieldErrors.email ? inputError : ''}`}
          />
          {fieldMsg('email')}
        </div>
        <div>
          <label htmlFor="login-password" className="text-sm font-semibold text-slate-700 block mb-1.5">Password</label>
          <PasswordField
            id="login-password" autoComplete="current-password" placeholder="Enter your password"
            value={password} onChange={(e) => { setPassword(e.target.value); if (fieldErrors.password) setFieldErrors((f) => ({ ...f, password: '' })); }}
            invalid={Boolean(fieldErrors.password)}
          />
          {fieldMsg('password')}
          <div className="text-right mt-2">
            <button type="button" onClick={() => go('forgot')} className="text-xs font-semibold text-teal-700 hover:underline">Forgot Password?</button>
          </div>
        </div>
        {errorBox}
        <button type="submit" disabled={Boolean(loading)} className={primaryBtn}>
          {loading === 'login' ? <><Spinner /> Logging in…</> : 'Log in'}
        </button>
      </form>

      <div className="flex items-center gap-4 my-5">
        <span className="flex-1 h-px bg-slate-200" />
        <span className="text-xs font-medium text-slate-400">OR</span>
        <span className="flex-1 h-px bg-slate-200" />
      </div>
      <GoogleButton label={loading === 'google' ? 'Connecting to Google…' : 'Continue with Google'} onClick={googleLogin} disabled={Boolean(loading) || !googleConfigured} />
      {!googleConfigured && <p className="text-xs text-slate-400 text-center mt-2">Google sign-in is not set up yet.</p>}

      {onSignup && (
        <p className="text-sm text-slate-500 mt-5 text-center">
          Don't have an account?{' '}
          <button onClick={onSignup} className="text-teal-700 font-semibold">Sign up</button>
        </p>
      )}
    </div>
  );
}

export default LoginForm;
