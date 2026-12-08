import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { IconLoader2, IconCircleCheck, IconAlertTriangle } from '@tabler/icons-react';
import { API_URL } from '../config';
import logoMark from '../assets/openup-logo-mark.png';

// GAD / SK personnel: open the invitation link, set a password, then sign in.
function AccountSetup() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [invite, setInvite] = useState(null);
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    fetch(`${API_URL}/auth/invite/${encodeURIComponent(token)}`)
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => (ok ? setInvite(d) : setError(d.error || 'This invitation link is not valid.')))
      .catch(() => setError('Could not reach the server.'));
  }, [token]);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (password.length < 8) { setError('Password must be at least 8 characters.'); return; }
    if (password !== confirm) { setError('Passwords do not match.'); return; }
    setBusy(true);
    try {
      const r = await fetch(`${API_URL}/auth/invite/accept`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setError(d.error || 'Could not activate your account.'); setBusy(false); return; }
      setDone(true);
    } catch {
      setError('Could not reach the server.');
      setBusy(false);
    }
  };

  const input = 'mt-1 w-full rounded-xl border border-brand-ink/15 bg-brand-surface px-3.5 py-2.5 text-sm';
  return (
    <div className="min-h-dvh bg-brand-bg flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-brand-surface rounded-3xl shadow-sm p-6 sm:p-8">
        <div className="flex items-center gap-2.5 mb-5">
          <img src={logoMark} alt="" className="w-9 h-9 rounded-full" />
          <p className="font-display text-xl font-bold">OpenUp</p>
        </div>
        {done ? (
          <div className="text-center">
            <IconCircleCheck size={40} className="mx-auto text-emerald-600" />
            <h1 className="font-display text-xl font-semibold mt-2">Your account is active</h1>
            <p className="text-sm text-brand-ink/60 mt-1">Sign in with {invite?.email} and your new password.</p>
            <Link to="/" state={{ authMode: 'login' }} className="inline-block mt-5 rounded-full bg-brand-primary px-6 py-2.5 text-sm font-semibold text-white">Go to sign in</Link>
          </div>
        ) : !invite ? (
          error ? <p className="text-sm text-red-700 flex items-start gap-2"><IconAlertTriangle size={16} className="shrink-0 mt-px" /> {error}</p> : <p className="text-sm text-brand-ink/50">Checking your invitation…</p>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <h1 className="font-display text-xl font-semibold">Set up your account</h1>
            <p className="text-sm text-brand-ink/65">Hi {invite.name}! You were added as <b>{invite.role_label}</b> for Barangay {invite.barangay}. Create a password to activate your login ({invite.email}).</p>
            <label className="block text-xs font-medium text-brand-ink/60">New password (at least 8 characters)<input type="password" autoComplete="new-password" required className={input} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
            <label className="block text-xs font-medium text-brand-ink/60">Confirm password<input type="password" autoComplete="new-password" required className={input} value={confirm} onChange={(e) => setConfirm(e.target.value)} /></label>
            {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <button type="submit" disabled={busy} className="w-full inline-flex items-center justify-center gap-1.5 rounded-full bg-brand-primary py-2.5 text-sm font-semibold text-white disabled:opacity-60">{busy && <IconLoader2 size={15} className="animate-spin" />} Activate account</button>
            <p className="text-[11px] text-brand-ink/45">Your role shows aggregated reports and programs only. Private resident records are never shown to this role.</p>
          </form>
        )}
      </div>
    </div>
  );
}

export default AccountSetup;
