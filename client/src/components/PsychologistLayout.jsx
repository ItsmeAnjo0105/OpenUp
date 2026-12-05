import { useState } from 'react';
import PsychologistSidebar from './PsychologistSidebar';
import ReminderBanner from './ReminderBanner';
import CallNotificationBanner from './CallNotificationBanner';
import { useAppShell } from '../utils/useAppShell';
import { useSessionGuard } from '../utils/sessionGuard';
import SessionLoading from './SessionLoading';

// Owns the auth/role guard once, here, instead of every psychologist page repeating
// the same "am I actually logged in as a psychologist" check.
function PsychologistLayout({ children }) {
  useAppShell(); // only <main> scrolls, never the page behind it
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { user, ready } = useSessionGuard('psychologist');

  if (!ready) return <SessionLoading />;

  return (
    <div className="flex h-dvh overflow-hidden bg-brand-bg">
      <ReminderBanner />
      <CallNotificationBanner />
      <PsychologistSidebar user={user} sidebarOpen={sidebarOpen} setSidebarOpen={setSidebarOpen} />

      {sidebarOpen && (
        <div className="fixed inset-0 bg-black/40 z-40 md:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      <main className="flex-1 px-8 py-8 overflow-y-auto">
        <button onClick={() => setSidebarOpen(true)} className="md:hidden mb-6 text-2xl text-brand-ink/70">
          ☰
        </button>
        {children}
      </main>
    </div>
  );
}

export default PsychologistLayout;
