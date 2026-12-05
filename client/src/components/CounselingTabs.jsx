import { NavLink } from 'react-router-dom';
import { IconSearch, IconCalendarEvent } from '@tabler/icons-react';
import { useT } from '../utils/i18n';

// The two halves of the resident's "Book Counseling" section: finding a
// psychologist (/booking) and the resident's own appointments (/appointments).
// Both pages render this bar at the top of the same max-w-5xl column, so they
// read as one page with two tabs.
const TABS = [
  { to: '/booking', label: 'Find a Psychologist', icon: IconSearch },
  { to: '/appointments', label: 'My Appointments', icon: IconCalendarEvent },
];

function CounselingTabs() {
  const t = useT();
  return (
    <nav aria-label={t('Book Counseling')} className="mb-6 border-b border-brand-ink/10">
      <div className="flex gap-1 -mb-px overflow-x-auto">
        {TABS.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            end
            className={({ isActive }) => `inline-flex items-center gap-1.5 whitespace-nowrap px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
              isActive ? 'border-brand-primary text-brand-primary' : 'border-transparent text-brand-ink/55 hover:text-brand-ink hover:border-brand-ink/20'
            }`}
          >
            <Icon size={16} /> {t(label)}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

export default CounselingTabs;
