import { NavLink } from 'react-router-dom';
import { IconCreditCard, IconTarget } from '@tabler/icons-react';
import { useT } from '../utils/i18n';

// The two halves of the LGU's "OpenUp Care Credits" section: issuing and the
// budget (/lgu/care-credits), and how credits were allocated across residents
// (/lgu/resource-allocation). One sidebar item, two tabs.
const TABS = [
  { to: '/lgu/care-credits', label: 'Care Credits', icon: IconCreditCard },
  { to: '/lgu/resource-allocation', label: 'Resource Allocation', icon: IconTarget },
];

function CareCreditTabs() {
  const t = useT();
  return (
    <nav aria-label={t('OpenUp Care Credits')} className="mt-4 mb-5 border-b border-brand-ink/10">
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

export default CareCreditTabs;
