import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import LguSidebar from './LguSidebar';
import { useAppShell } from '../utils/useAppShell';
import { useSessionGuard } from '../utils/sessionGuard';
import SessionLoading from './SessionLoading';
import DashboardHeader from './DashboardHeader';
import { API_URL, authHeader } from '../config';
import { canOpenLguPage, lguHomeFor, lguRoleOf } from '../utils/lguAccess';

// The LGU role (Administrator / GAD / SK) is re-read from the server once per
// login, so a role change by the LGU Administrator applies without signing out.
let accessSync = { token: null, promise: null };
function syncAccess(token) {
  if (accessSync.token !== token || !accessSync.promise) {
    accessSync = {
      token,
      promise: fetch(`${API_URL}/lgu/me/access`, { headers: authHeader() })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    };
  }
  return accessSync.promise;
}

// Mirrors PsychologistLayout: owns the auth/role guard once here instead of
// every LGU page repeating the same "am I actually logged in as this
// barangay" check. Pages a GAD/SK account can't use redirect to their overview
// (the server refuses their data either way).
function LguLayout({ children }) {
  useAppShell(); // only <main> scrolls, never the page behind it
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { user, ready } = useSessionGuard('lgu');
  const location = useLocation();
  const [lguRole, setLguRole] = useState(() => lguRoleOf(user));

  useEffect(() => {
    if (!ready) return undefined;
    let alive = true;
    syncAccess(localStorage.getItem('openup_token')).then((acc) => {
      if (!alive || !acc?.lgu_role) return;
      setLguRole(acc.lgu_role);
      try {
        const stored = JSON.parse(localStorage.getItem('openup_user')) || {};
        if (stored.lgu_role !== acc.lgu_role) localStorage.setItem('openup_user', JSON.stringify({ ...stored, lgu_role: acc.lgu_role }));
      } catch { /* storage unavailable */ }
    });
    return () => { alive = false; };
  }, [ready]);

  if (!ready) return <SessionLoading />;
  if (!canOpenLguPage(lguRole, location.pathname)) {
    return <Navigate to={lguHomeFor(lguRole)} replace state={{ notice: 'That page is not available for your role.' }} />;
  }

  return (
    <div className="flex h-dvh overflow-hidden bg-brand-bg print:h-auto print:overflow-visible print:block">
      <div className="print:hidden">
        <LguSidebar user={user} lguRole={lguRole} sidebarOpen={sidebarOpen} setSidebarOpen={setSidebarOpen} />
      </div>

      {sidebarOpen && (
        <div className="fixed inset-0 bg-black/40 z-40 md:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      <main className="flex-1 px-3 sm:px-8 pt-3 pb-3 sm:py-6 overflow-y-auto print:overflow-visible print:p-0">
        <DashboardHeader onMenu={() => setSidebarOpen(true)} />
        {children}
      </main>
    </div>
  );
}

export default LguLayout;
