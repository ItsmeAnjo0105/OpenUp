import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_URL, authHeader, dashboardPathForRole, getStoredUser } from '../config';

// Confirms the stored login with the server ONCE per login, not on every page.
// Before, each layout re-asked /auth/me on every sidebar click and rendered
// nothing while it waited -- a blank white flash on every navigation (worse on
// a slow host). The server still checks the token on every API request, so
// remembering "this token was valid" here only removes the wait, not security.
let verified = { token: null, ok: false, promise: null };

function verify(token) {
  if (verified.token !== token || !verified.promise) {
    verified = {
      token,
      ok: false,
      promise: fetch(`${API_URL}/auth/me`, { headers: authHeader() }).then((res) => {
        if (!res.ok) throw new Error('invalid session');
        verified.ok = true;
      }),
    };
  }
  return verified.promise;
}

export function useSessionGuard(role) {
  const navigate = useNavigate();
  const user = getStoredUser();
  const token = localStorage.getItem('openup_token');
  const allowed = !!user && !!token && user.role === role;
  const [ready, setReady] = useState(allowed && verified.ok && verified.token === token);

  useEffect(() => {
    if (!user || !token) { navigate('/', { state: { authMode: 'login' } }); return undefined; }
    if (user.role !== role) {
      navigate(role === 'resident' ? dashboardPathForRole(user.role, user.lgu_role) : '/', role === 'resident' ? undefined : { state: { authMode: 'login' } });
      return undefined;
    }
    if (ready) return undefined;
    let alive = true;
    verify(token)
      .then(() => { if (alive) setReady(true); })
      .catch(() => {
        verified = { token: null, ok: false, promise: null };
        localStorage.removeItem('openup_token');
        localStorage.removeItem('openup_user');
        navigate('/', { state: { authMode: 'login' } });
      });
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { user, ready };
}
