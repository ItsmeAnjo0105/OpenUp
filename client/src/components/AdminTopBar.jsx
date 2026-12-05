import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { IconChevronDown, IconLogout, IconUserCircle, IconSettings } from '@tabler/icons-react';
import NotificationBell from './NotificationBell';
import { getStoredUser } from '../config';
import { playHover, playClick } from '../utils/sound';
import { confirmLogout } from '../utils/confirm';
import { useT } from '../utils/i18n';

// Mirrors LguTopBar/PsychologistTopBar's bell + account dropdown.
function AdminTopBar({ search, onSearchChange, searchPlaceholder = 'Search...' }) {
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const t = useT();
  const user = getStoredUser();
  const navigate = useNavigate();

  const handleLogout = () => {
    localStorage.removeItem('openup_token');
    localStorage.removeItem('openup_user');
    navigate('/', { state: { authMode: 'login' } });
  };

  return (
    <div className="flex items-center gap-3 shrink-0">
      {onSearchChange && (
        <input
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={searchPlaceholder}
          className="hidden sm:block border border-brand-ink/15 rounded-full px-4 py-2 text-sm bg-brand-surface w-48 lg:w-64 focus:outline-none focus:ring-2 focus:ring-brand-primary"
        />
      )}

      <NotificationBell />

      <div className="relative shrink-0">
        <button
          onClick={() => { playClick(); setAccountMenuOpen((v) => !v); }}
          onMouseEnter={playHover}
          className="interactive flex items-center gap-1.5 bg-brand-surface shadow-sm rounded-full pl-1.5 pr-2.5 py-1.5"
        >
          <span className="w-6 h-6 rounded-full bg-brand-primary text-white flex items-center justify-center text-[10px] font-semibold">
            {(user?.name || '?').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase()}
          </span>
          <span className="text-xs font-medium text-brand-ink/80 hidden sm:inline">{user?.name}</span>
          <IconChevronDown size={13} className="text-brand-ink/40" />
        </button>
        {accountMenuOpen && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setAccountMenuOpen(false)} />
            <div className="absolute right-0 mt-1 w-40 bg-brand-surface rounded-xl shadow-md py-1 z-20" style={{ border: '1px solid rgba(28,36,32,0.08)' }}>
              <Link
                to="/admin/profile"
                onMouseEnter={playHover}
                onClick={() => { playClick(); setAccountMenuOpen(false); }}
                className="interactive-nav flex items-center gap-2 px-3 py-2 text-sm text-brand-ink/70 hover:bg-brand-ink/5"
              >
                <IconUserCircle size={15} /> {t('Profile')}
              </Link>
              <Link
                to="/settings"
                onMouseEnter={playHover}
                onClick={() => { playClick(); setAccountMenuOpen(false); }}
                className="interactive-nav flex items-center gap-2 px-3 py-2 text-sm text-brand-ink/70 hover:bg-brand-ink/5"
              >
                <IconSettings size={15} /> {t('Settings')}
              </Link>
              <button
                onClick={() => { playClick(); confirmLogout(handleLogout); }}
                onMouseEnter={playHover}
                className="interactive-nav w-full flex items-center gap-2 px-3 py-2 text-sm text-red-600 hover:bg-red-50"
              >
                <IconLogout size={15} /> {t('Log out')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default AdminTopBar;
