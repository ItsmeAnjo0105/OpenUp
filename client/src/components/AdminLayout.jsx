import { useState } from 'react';
import AdminSidebar from './AdminSidebar';
import { useAppShell } from '../utils/useAppShell';
import { useSessionGuard } from '../utils/sessionGuard';
import SessionLoading from './SessionLoading';
import DashboardHeader from './DashboardHeader';

// Mirrors LguLayout/PsychologistLayout: owns the auth/role guard once here
// instead of every Admin page repeating the same check.
function AdminLayout({ children }) {
  useAppShell(); // only <main> scrolls, never the page behind it
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { user, ready } = useSessionGuard('admin');

  if (!ready) return <SessionLoading />;

  return (
    <div className="flex h-dvh overflow-hidden bg-brand-bg print:h-auto print:overflow-visible print:block">
      <div className="print:hidden">
        <AdminSidebar user={user} sidebarOpen={sidebarOpen} setSidebarOpen={setSidebarOpen} />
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

export default AdminLayout;
