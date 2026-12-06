import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMessageUnread } from '../utils/messageStream';
import { playHover, playClick } from '../utils/sound';
import SidebarNav from './SidebarNav';
import {
  BarChart3, CalendarClock, Inbox, LayoutDashboard, PenLine, Users, UsersRound, X,
} from 'lucide-react';
import logoMark from '../assets/openup-logo-mark.png';
import { useT } from '../utils/i18n';

const item = (label, path, icon, color) => ({ label, path, icon, color });
const groups = [
  { key: 'main', label: 'Main', items: [
    item('Dashboard', '/psychologist/dashboard', LayoutDashboard, 'bg-emerald-400/20'),
    item('Schedule', '/psychologist/schedule', CalendarClock, 'bg-cyan-400/20'),
  ] },
  { key: 'clients', label: 'Client Care', items: [
    item('My Clients', '/psychologist/clients', Users, 'bg-indigo-400/20'),
    item('Resident Inquiries', '/psychologist/inquiries', Inbox, 'bg-violet-400/20'),
    item('Group Sessions', '/psychologist/group-sessions', UsersRound, 'bg-teal-400/20'),
  ] },
  { key: 'practice', label: 'Content & Reports', items: [
    item('Wellness Articles', '/psychologist/resources', PenLine, 'bg-rose-400/20'),
    item('Reports', '/psychologist/reports', BarChart3, 'bg-lime-400/20'),
  ] },
];


function PsychologistSidebar({ sidebarOpen, setSidebarOpen }) {
  const t = useT();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('openup_sidebar_collapsed') === 'true');
  // Unread resident messages across all Resident Inquiries conversations (live).
  const inquiryUnread = useMessageUnread();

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
        <Link to="/psychologist/dashboard" className="flex items-center gap-2.5 min-w-0">
          <span className="w-9 h-9 rounded-full overflow-hidden bg-white shrink-0 ring-1 ring-white/25 shadow-sm">
            <img src={logoMark} alt="OpenUp" draggable="false" className="w-full h-full object-cover" />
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
          <X size={18} aria-hidden="true" />
        </button>
      </div>


      <SidebarNav
        groups={groups} collapsed={collapsed} storageKey="openup_psych_nav_open" label="Psychologist navigation"
        countFor={(i) => (i.path === '/psychologist/inquiries' ? inquiryUnread : 0)}
      />

    </aside>
  );
}

export default PsychologistSidebar;
