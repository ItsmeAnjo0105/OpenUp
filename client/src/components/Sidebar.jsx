import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { API_URL } from '../config';
import { useUnreadCount } from '../utils/notificationStream';
import { playHover, playClick } from '../utils/sound';
import { confirmLogout } from '../utils/confirm';
import SidebarNav from './SidebarNav';
import { useT } from '../utils/i18n';

const item = (label, path, icon, color, tag) => ({ label, path, icon, color, tag });
const groups = [
  { key: 'main', label: 'Main', items: [
    item('Dashboard', '/dashboard', '🏠', 'bg-emerald-400/20'),
    item('AI Crisis Companion', '/crisis-companion', '❤️', 'bg-rose-400/20', 'New'),
    item('Messages', '/messages', '💬', 'bg-violet-400/20'),
  ] },
  { key: 'counseling', label: 'Counseling', items: [
    item('Book Counseling', '/booking', '📅', 'bg-sky-400/20'),
    item('My Appointments', '/appointments', '🗓️', 'bg-emerald-400/20'),
    item('Group Sessions', '/group-counseling', '👥', 'bg-indigo-400/20'),
  ] },
  { key: 'wellness', label: 'Wellness Tools', items: [
    item('Mood Tracker', '/mood-tracker', '📈', 'bg-teal-400/20'),
    item('Mental Health Assessment', '/assessment', '📝', 'bg-amber-400/20'),
    item('Voice Journal', '/voice-journal', '🎙️', 'bg-purple-400/20'),
  ] },
  { key: 'community', label: 'Community & Resources', items: [
    item('Testimonials', '/community', '🌱', 'bg-lime-400/20'),
    item('Resources', '/resources', '📚', 'bg-cyan-400/20'),
  ] },
  { key: 'account', label: 'Account', items: [
    item('Notifications', '/notifications', '🔔', 'bg-yellow-400/20'),
    item('Subscription Plans', '/resident/subscription', '💎', 'bg-sky-400/20'),
    item('Profile', '/settings', '👤', 'bg-fuchsia-400/20'),
  ] },
];
// Resource categories and articles keep "Resources" highlighted.
const isResidentActive = (i, loc) => loc.pathname === i.path || (i.path === '/resources' && loc.pathname.startsWith('/resources/'));


function Sidebar({ sidebarOpen, setSidebarOpen }) {
  const navigate = useNavigate();
  const t = useT();
  const user = JSON.parse(localStorage.getItem('openup_user') || 'null');
  const unreadCount = useUnreadCount();
  const [barangayName, setBarangayName] = useState('');
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('openup_sidebar_collapsed') === 'true');

  useEffect(() => {
    if (!user) return;
    fetch(`${API_URL}/barangays`)
      .then((res) => res.json())
      .then((data) => {
        const match = Array.isArray(data) && data.find((b) => b.barangay_id === user.barangay_id);
        if (match) setBarangayName(match.name);
      })
      .catch(() => {});
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      localStorage.setItem('openup_sidebar_collapsed', String(!prev));
      return !prev;
    });
  };

  const handleLogout = () => {
    localStorage.removeItem('openup_token');
    localStorage.removeItem('openup_user');
    navigate('/', { state: { authMode: 'login' } });
  };

  const initials = (user?.name || '?')
    .split(' ')
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <aside
      className={`${collapsed ? 'w-20' : 'w-64'} min-h-screen overflow-hidden flex flex-col text-white keep-palette
        fixed left-0 top-0 h-full z-50 transition-[transform,width] duration-300
        ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}
        md:translate-x-0 md:relative`}
      style={{ background: 'linear-gradient(160deg, #1F4438 0%, #16362C 55%, #102821 100%)' }}
    >
      <div
        className="absolute -top-16 -right-20 w-56 h-56 rounded-full pointer-events-none"
        style={{ background: 'radial-gradient(circle, rgba(94,214,163,0.18) 0%, transparent 70%)' }}
      />
      <div
        className="absolute bottom-0 -left-16 w-48 h-48 rounded-full pointer-events-none"
        style={{ background: 'radial-gradient(circle, rgba(94,214,163,0.10) 0%, transparent 70%)' }}
      />

      <div className={`relative px-5 py-5 flex items-start justify-between shrink-0 ${collapsed ? 'px-3' : ''}`}>
        <Link to="/dashboard" className="flex items-center gap-2.5 min-w-0">
          <span
            className="w-9 h-9 rounded-full flex items-center justify-center text-lg shrink-0"
            style={{ background: 'linear-gradient(135deg, #5ED6A3, #2F5D50)' }}
          >
            💚
          </span>
          {!collapsed && (
            <div className="min-w-0">
              <p className="font-display text-lg font-bold leading-tight truncate">OpenUp</p>
              <p className="text-[10px] text-white/50 leading-tight truncate">
                {t('Your Mind. Our Community.')}
              </p>
            </div>
          )}
        </Link>
        <button
          onClick={() => { playClick(); toggleCollapsed(); }}
          onMouseEnter={playHover}
          className="interactive hidden md:flex text-white/40 hover:text-white/80 text-sm mt-1 shrink-0"
          title={collapsed ? t('Expand sidebar') : t('Collapse sidebar')}
        >
          {collapsed ? '»' : '«'}
        </button>
        <button
          onClick={() => setSidebarOpen(false)}
          className="md:hidden text-xl text-white/50 shrink-0"
        >
          ✕
        </button>
      </div>


      <SidebarNav
        groups={groups} collapsed={collapsed} storageKey="openup_resident_nav_open" isActive={isResidentActive}
        countFor={(i) => (i.path === '/notifications' ? unreadCount : 0)}
      />

      {!collapsed && (
        <div className="relative px-3 pt-4 pb-1 shrink-0">
          <p className="px-2 text-[10px] font-semibold uppercase tracking-wider text-white/30 mb-2">{t('Support')}</p>
          <div
            className="rounded-2xl p-3.5"
            style={{ background: 'linear-gradient(135deg, rgba(94,214,163,0.16), rgba(94,214,163,0.04))' }}
          >
            <p className="text-sm font-semibold flex items-center gap-1.5">🌿 {t('You are not alone.')}</p>
            <p className="text-xs text-white/60 mt-0.5">{t('Support is always within reach.')}</p>
          </div>
        </div>
      )}

      <div className="relative px-3 py-4 mt-1 shrink-0" style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}>
        {user && (
          collapsed ? (
            <div className="flex justify-center mb-2">
              <span className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-xs font-semibold">
                {initials}
              </span>
            </div>
          ) : (
            <>
              <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-white/30 mb-2">{t('Account')}</p>
              <div className="flex items-center gap-2.5 px-1 mb-3 min-w-0">
                <span className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center text-xs font-semibold shrink-0">
                  {initials}
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-medium truncate">{user.email}</p>
                  <p className="text-[11px] text-white/50 truncate">
                    {barangayName ? `${barangayName} Resident` : 'Resident'}
                  </p>
                </div>
              </div>
            </>
          )
        )}
        <button
          onClick={() => { playClick(); confirmLogout(handleLogout); }}
          onMouseEnter={playHover}
          className={`interactive-nav w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-sm font-medium text-white/70 hover:bg-white/5 hover:text-white transition-colors ${
            collapsed ? 'justify-center' : ''
          }`}
          title={collapsed ? t('Log out') : undefined}
        >
          <span>⏻</span>
          {!collapsed && <span>{t('Log out')}</span>}
        </button>
      </div>
    </aside>
  );
}

export default Sidebar;
