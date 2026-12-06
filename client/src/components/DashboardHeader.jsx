import AccountMenu from './AccountMenu';
import { useT } from '../utils/i18n';

// The row above every dashboard page: the menu button on phones (left) and
// the account area -- notifications, profile picture, name, Log out -- on the right.
function DashboardHeader({ onMenu }) {
  const t = useT();
  return (
    <div className="flex items-center justify-between gap-3 mb-3 sm:mb-5 print:hidden">
      <button type="button" onClick={onMenu} aria-label={t('Open menu')} className="md:hidden text-2xl text-brand-ink/70 w-10 h-10 -ml-2 flex items-center justify-center">
        ☰
      </button>
      <div className="flex-1" />
      <AccountMenu />
    </div>
  );
}

export default DashboardHeader;
