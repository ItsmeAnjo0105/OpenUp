import { useState } from 'react';
import Sidebar from './Sidebar';
import ReminderBanner from './ReminderBanner';
import CallNotificationBanner from './CallNotificationBanner';
import NotificationBell from './NotificationBell';
import { useAppShell } from '../utils/useAppShell';
import { useSessionGuard } from '../utils/sessionGuard';
import SessionLoading from './SessionLoading';

// Mirrors PsychologistLayout/LguLayout/AdminLayout: owns the auth/role guard
// once here. Without this, a logged-in admin/lgu/psychologist landing on
// /dashboard (stale link, typed URL, back button) would silently render the
// resident UI with their own real account data instead of being routed home.
function Layout({ children }) {
  useAppShell(); // only <main> scrolls, never the page behind it
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { ready } = useSessionGuard('resident');

  if (!ready) return <SessionLoading />;

  return (
    <div className="flex h-dvh overflow-hidden bg-brand-bg">
      <ReminderBanner />
      <CallNotificationBanner />
      <Sidebar sidebarOpen={sidebarOpen} setSidebarOpen={setSidebarOpen} />

      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/40 z-40 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <main className="flex-1 px-8 py-10 overflow-y-auto">
        <div className="flex justify-end -mt-4 mb-2"><NotificationBell /></div>
        <button
          onClick={() => setSidebarOpen(true)}
          className="md:hidden mb-6 text-2xl text-brand-ink/70"
        >
          ☰
        </button>
        {children}
      </main>
    </div>
  );
}

export default Layout;
