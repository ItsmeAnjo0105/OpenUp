import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_URL, authHeader, getStoredUser } from '../config';
import LguSidebar from './LguSidebar';
import { useAppShell } from '../utils/useAppShell';

// Mirrors PsychologistLayout: owns the auth/role guard once here instead of
// every LGU page repeating the same "am I actually logged in as this
// barangay" check.
function LguLayout({ children }) {
  useAppShell(); // only <main> scrolls, never the page behind it
  const [checking, setChecking] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const navigate = useNavigate();
  const user = getStoredUser();

  useEffect(() => {
    if (!user || user.role !== 'lgu') {
      navigate('/', { state: { authMode: 'login' } });
      return;
    }

    fetch(`${API_URL}/auth/me`, { headers: authHeader() })
      .then((res) => {
        if (!res.ok) throw new Error('invalid session');
        setChecking(false);
      })
      .catch(() => {
        localStorage.removeItem('openup_token');
        localStorage.removeItem('openup_user');
        navigate('/', { state: { authMode: 'login' } });
      });
  }, []);

  if (checking) return null;

  return (
    <div className="flex h-dvh overflow-hidden bg-brand-bg print:h-auto print:overflow-visible print:block">
      <div className="print:hidden">
        <LguSidebar user={user} sidebarOpen={sidebarOpen} setSidebarOpen={setSidebarOpen} />
      </div>

      {sidebarOpen && (
        <div className="fixed inset-0 bg-black/40 z-40 md:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      <main className="flex-1 px-8 py-8 overflow-y-auto print:overflow-visible print:p-0">
        <button onClick={() => setSidebarOpen(true)} className="md:hidden mb-6 text-2xl text-brand-ink/70 print:hidden">
          ☰
        </button>
        {children}
      </main>
    </div>
  );
}

export default LguLayout;
