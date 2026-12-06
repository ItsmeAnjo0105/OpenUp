import { useState } from 'react';
import { Link } from 'react-router-dom';
import { playHover, playClick } from '../utils/sound';
import SidebarNav from './SidebarNav';
import {
  BarChart3, BookOpen, Bot, CalendarDays, CreditCard, Flag, Landmark, LayoutDashboard, Lock, Megaphone, MessageSquareQuote, Settings, ShieldCheck, Star, Stethoscope, Users, X,
} from 'lucide-react';
import logoMark from '../assets/openup-logo-mark.png';
import { useT } from '../utils/i18n';

// Grouped navigation. "Audit Logs" opens the audit tab of the Privacy page and
// subscription/funding requests live on Subscriptions (no duplicate pages).
const item = (label, path, icon, color, query) => ({ label, path, icon, color, query });
const groups = [
  { key: 'main', label: 'Main', items: [
    item('Dashboard', '/admin/dashboard', LayoutDashboard, 'bg-emerald-400/20'),
    item('Appointments', '/admin/appointments', CalendarDays, 'bg-teal-400/20'),
  ] },
  { key: 'users', label: 'User Management', items: [
    item('LGU Accounts', '/admin/lgu-accounts', Landmark, 'bg-sky-400/20'),
    item('Residents', '/admin/residents', Users, 'bg-indigo-400/20'),
    item('Psychologists', '/admin/psychologists', Stethoscope, 'bg-violet-400/20'),
  ] },
  { key: 'content', label: 'Content', items: [
    item('Testimonials', '/admin/community', MessageSquareQuote, 'bg-fuchsia-400/20'),
    item('Resources', '/admin/resources', BookOpen, 'bg-lime-400/20'),
    item('Announcements', '/admin/announcements', Megaphone, 'bg-orange-400/20'),
  ] },
  { key: 'quality', label: 'Care Quality', items: [
    item('Session Feedback', '/admin/session-feedback', Star, 'bg-yellow-400/20'),
    item('Psychologist Reports', '/admin/psychologist-reports', Flag, 'bg-red-400/20'),
  ] },
  { key: 'platform', label: 'Platform Management', items: [
    item('Subscriptions & Funding', '/admin/subscriptions', CreditCard, 'bg-cyan-400/20'),
    item('AI Management', '/admin/ai-management', Bot, 'bg-rose-400/20'),
    item('Reports', '/admin/reports', BarChart3, 'bg-amber-400/20'),
  ] },
  { key: 'security', label: 'Security & Settings', items: [
    item('Privacy Management', '/admin/privacy', Lock, 'bg-slate-400/20'),
    item('Audit Logs', '/admin/privacy', ShieldCheck, 'bg-red-400/20', 'tab=audit'),
    item('System Settings', '/admin/settings', Settings, 'bg-brand-ink/10'),
  ] },
];
// "Audit Logs" is the audit tab of the Privacy page; only one of the two lights up.
function isAdminActive(i, loc) {
  const onAudit = new URLSearchParams(loc.search).get('tab') === 'audit';
  return loc.pathname === i.path && (i.query ? onAudit : !(i.path === '/admin/privacy' && onAudit));
}


function AdminSidebar({ sidebarOpen, setSidebarOpen }) {
  const t = useT();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('openup_sidebar_collapsed') === 'true');

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      localStorage.setItem('openup_sidebar_collapsed', String(!prev));
      return !prev;
    });
  };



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
          <span className="w-9 h-9 rounded-full overflow-hidden bg-white shrink-0 ring-1 ring-white/25 shadow-sm">
            <img src={logoMark} alt="OpenUp" draggable="false" className="w-full h-full object-cover" />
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
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <SidebarNav
        groups={groups} collapsed={collapsed} storageKey="openup_admin_nav_open" isActive={isAdminActive} label="Admin navigation"
      />

    </aside>
  );
}

export default AdminSidebar;
