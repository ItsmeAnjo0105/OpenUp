import { useState } from 'react';
import PsychologistSidebar from './PsychologistSidebar';
import ReminderBanner from './ReminderBanner';
import { useAppShell } from '../utils/useAppShell';
import { useSessionGuard } from '../utils/sessionGuard';
import SessionLoading from './SessionLoading';
import AssistanceRequestAlerts from './AssistanceRequestAlerts';
import DashboardHeader from './DashboardHeader';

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
      <AssistanceRequestAlerts />
      <PsychologistSidebar user={user} sidebarOpen={sidebarOpen} setSidebarOpen={setSidebarOpen} />

      {sidebarOpen && (
        <div className="fixed inset-0 bg-black/40 z-40 md:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      <main className="flex-1 px-3 sm:px-8 pt-3 pb-3 sm:py-6 overflow-y-auto">
        <DashboardHeader onMenu={() => setSidebarOpen(true)} />
        {children}
      </main>
    </div>
  );
}

export default PsychologistLayout;
