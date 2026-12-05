import { useEffect, useState } from 'react';
import { IconCalendarEvent } from '@tabler/icons-react';

// Page-header extras for psychologist pages. The bell and the account menu
// now live once in the layout's top-right header (DashboardHeader), so this
// only shows the Dashboard's date and time (showClock).
function PsychologistTopBar({ showClock = false }) {
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    if (!showClock) return undefined;
    const interval = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(interval);
  }, [showClock]);

  if (!showClock) return null;
  return (
    <div className="text-right text-xs text-brand-ink/50 hidden sm:block shrink-0">
      <p className="flex items-center gap-1 justify-end">
        <IconCalendarEvent size={13} />
        {now.toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })}
      </p>
      <p>{now.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}</p>
    </div>
  );
}

export default PsychologistTopBar;
