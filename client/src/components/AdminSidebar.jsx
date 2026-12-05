import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useUnreadCount } from '../utils/notificationStream';
import { playHover, playClick } from '../utils/sound';
import { confirmLogout } from '../utils/confirm';
import SidebarNav from './SidebarNav';
import { useT } from '../utils/i18n';

// Grouped navigation. "Audit Logs" opens the audit tab of the Privacy page and
// subscription/funding requests live on Subscriptions (no duplicate pages).
const item = (label, path, icon, color, query) => ({ label, path, icon, color, query });
const groups = [
  { key: 'main', label: 'Main', items: [
    item('Dashboard', '/admin/dashboard', '🏠', 'bg-emerald-400/20'),
    item('Appointments', '/admin/appointments', '📅', 'bg-teal-400/20'),
  ] },
  { key: 'users', label: 'User Management', items: [
    item('LGU Accounts', '/admin/lgu-accounts', '🏛️', 'bg-sky-400/20'),
    item('Residents', '/admin/residents', '👥', 'bg-indigo-400/20'),
    item('Psychologists', '/admin/psychologists', '🧑‍⚕️', 'bg-violet-400/20'),
  ] },
  { key: 'content', label: 'Content', items: [
    item('Testimonials', '/admin/community', '💬', 'bg-fuchsia-400/20'),
    item('Resources', '/admin/resources', '📚', 'bg-lime-400/20'),
    item('Announcements', '/admin/announcements', '📢', 'bg-orange-400/20'),
  ] },
  { key: 'platform', label: 'Platform Management', items: [
    item('Subscriptions & Funding', '/admin/subscriptions', '💳', 'bg-cyan-400/20'),
    item('AI Management', '/admin/ai-management', '🤖', 'bg-rose-400/20'),
    item('Reports', '/admin/reports', '📊', 'bg-amber-400/20'),
    item('Notifications', '/notifications', '🔔', 'bg-yellow-400/20'),
  ] },
  { key: 'security', label: 'Security & Settings', items: [
    item('Privacy Management', '/admin/privacy', '🔒', 'bg-slate-400/20'),
    item('Audit Logs', '/admin/privacy', '🛡️', 'bg-red-400/20', 'tab=audit'),
    item('System Settings', '/admin/settings', '⚙️', 'bg-brand-ink/10'),
    // Personal settings (language, theme, own password) -- separate from platform System Settings.
    item('My Settings', '/settings', '👤', 'bg-slate-400/20'),
  ] },
];
// "Audit Logs" is the audit tab of the Privacy page; only one of the two lights up.
function isAdminActive(i, loc) {
  const onAudit = new URLSearchParams(loc.search).get('tab') === 'audit';
  return loc.pathname === i.path && (i.query ? onAudit : !(i.path === '/admin/privacy' && onAudit));
}


function AdminSidebar({ user, sidebarOpen, setSidebarOpen }) {
  const navigate = useNavigate();
  const t = useT();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('openup_sidebar_collapsed') === 'true');
  const unreadCount = useUnreadCount();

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
        <Link to="/admin/dashboard" className="flex items-center gap-2.5 min-w-0">
          <span
            className="w-9 h-9 rounded-full flex items-center justify-center text-lg shrink-0"
            style={{ background: 'linear-gradient(135deg, #5ED6A3, #2F5D50)' }}
          >
            💚
          </span>
          {!collapsed && (
            <div className="min-w-0">
              <p className="font-display text-lg font-bold leading-tight truncate">OpenUp</p>
              <p className="text-[10px] text-white/50 leading-tight truncate">{t('For Admins')}</p>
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
        groups={groups} collapsed={collapsed} storageKey="openup_admin_nav_open" isActive={isAdminActive} label="Admin navigation"
        countFor={(i) => (i.path === '/notifications' ? unreadCount : 0)}
      />

      <div className="relative px-3 py-4 mt-1 shrink-0" style={{ borderTop: '1px solid rgba(255,255,255,0.08)' }}>
        {collapsed ? (
          <Link
            to="/admin/profile"
            onMouseEnter={playHover}
            onClick={playClick}
            className="interactive flex justify-center mb-2"
            title={t('Profile')}
          >
            <span className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-xs font-semibold">
              {initials}
            </span>
          </Link>
        ) : (
          <>
            <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-white/30 mb-2">{t('Account')}</p>
            <Link
              to="/admin/profile"
              onMouseEnter={playHover}
              onClick={playClick}
              className="interactive-nav flex items-center gap-2.5 px-1 py-1 -mx-1 mb-3 min-w-0 rounded-xl hover:bg-white/5"
            >
              <span className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center text-xs font-semibold shrink-0">
                {initials}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium truncate">{user.name}</p>
                <p className="text-[11px] text-white/50 truncate">{t('Admin / Super Admin')}</p>
              </div>
            </Link>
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

export default AdminSidebar;
