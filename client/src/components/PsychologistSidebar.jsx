import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { API_URL, authHeader } from '../config';
import { useUnreadCount } from '../utils/notificationStream';
import { playHover, playClick } from '../utils/sound';
import { confirmLogout } from '../utils/confirm';
import SidebarNav from './SidebarNav';
import { useT } from '../utils/i18n';

const item = (label, path, icon, color) => ({ label, path, icon, color });
const groups = [
  { key: 'main', label: 'Main', items: [
    item('Dashboard', '/psychologist/dashboard', '🏠', 'bg-emerald-400/20'),
    item('Schedule', '/psychologist/schedule', '📅', 'bg-cyan-400/20'),
  ] },
  { key: 'clients', label: 'Client Care', items: [
    item('My Clients', '/psychologist/clients', '👥', 'bg-indigo-400/20'),
    item('Resident Inquiries', '/psychologist/inquiries', '📨', 'bg-violet-400/20'),
    item('Group Sessions', '/psychologist/group-sessions', '🧑‍🤝‍🧑', 'bg-teal-400/20'),
  ] },
  { key: 'practice', label: 'Content & Reports', items: [
    item('Wellness Articles', '/psychologist/resources', '✍️', 'bg-rose-400/20'),
    item('Reports', '/psychologist/reports', '📊', 'bg-lime-400/20'),
  ] },
  { key: 'account', label: 'Account', items: [
    item('Notifications', '/notifications', '🔔', 'bg-yellow-400/20'),
    item('Profile', '/psychologist/profile', '👤', 'bg-fuchsia-400/20'),
    item('Settings', '/settings', '⚙️', 'bg-slate-400/20'),
  ] },
];


function PsychologistSidebar({ user, sidebarOpen, setSidebarOpen }) {
  const location = useLocation();
  const navigate = useNavigate();
  const t = useT();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('openup_sidebar_collapsed') === 'true');
  const unreadCount = useUnreadCount();
  const [inquiryUnread, setInquiryUnread] = useState(0);

  useEffect(() => {
    // Unread resident messages across all Resident Inquiries conversations.
    const loadInquiryUnread = () => fetch(`${API_URL}/psychologists/me/inquiries/unread-count`, { headers: authHeader() })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (data) setInquiryUnread(data.unread_messages || 0); })
      .catch(() => {});
    loadInquiryUnread();
    const poll = setInterval(loadInquiryUnread, 30000);
    return () => clearInterval(poll);
  }, [location.pathname]);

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

  const initials = (user.name || '?').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();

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
        <Link to="/psychologist/dashboard" className="flex items-center gap-2.5 min-w-0">
          <span
            className="w-9 h-9 rounded-full flex items-center justify-center text-lg shrink-0"
            style={{ background: 'linear-gradient(135deg, #5ED6A3, #2F5D50)' }}
          >
            💚
          </span>
          {!collapsed && (
            <div className="min-w-0">
              <p className="font-display text-lg font-bold leading-tight truncate">OpenUp</p>
              <p className="text-[10px] text-white/50 leading-tight truncate">{t('For Psychologists')}</p>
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
        <button onClick={() => setSidebarOpen(false)} className="md:hidden text-xl text-white/50 shrink-0">
          ✕
        </button>
      </div>


      <SidebarNav
        groups={groups} collapsed={collapsed} storageKey="openup_psych_nav_open" label="Psychologist navigation"
        countFor={(i) => (i.path === '/notifications' ? unreadCount : i.path === '/psychologist/inquiries' ? inquiryUnread : 0)}
      />

      <div className="relative px-3 py-4 mt-1 shrink-0" style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}>
        {collapsed ? (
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
                <p className="text-sm font-medium truncate">{user.name}</p>
                <p className="text-[11px] text-white/50 truncate">{t('Psychologist')}</p>
              </div>
            </div>
          </>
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

export default PsychologistSidebar;
