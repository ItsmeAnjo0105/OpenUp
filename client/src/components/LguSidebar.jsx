import { useState } from 'react';
import { Link } from 'react-router-dom';
import { playHover, playClick } from '../utils/sound';
import SidebarNav from './SidebarNav';
import {
  Activity, Bot, CalendarHeart, CreditCard, FileText, LayoutDashboard, Map as MapIcon, PiggyBank, Receipt, ShieldCheck, Stethoscope, TriangleAlert, UserCog, Users, X,
} from 'lucide-react';
import logoMark from '../assets/openup-logo-mark.png';
import { useT } from '../utils/i18n';
import { LGU_ROLE_LABEL, canOpenLguPage } from '../utils/lguAccess';

const item = (label, path, icon, color) => ({ label, path, icon, color });
// Resource Allocation is a tab of OpenUp Care Credits, so it keeps that item highlighted.
const isLguActive = (i, loc) => loc.pathname === i.path || (i.path === '/lgu/care-credits' && loc.pathname === '/lgu/resource-allocation');

const groups = [
  { key: 'main', label: 'Main', items: [
    item('LGU Dashboard', '/lgu/dashboard', LayoutDashboard, 'bg-emerald-400/20'),
    item('Mental Health Heatmap', '/lgu/heatmap', MapIcon, 'bg-sky-400/20'),
    item('Barangay Risk Alerts', '/lgu/risk-alerts', TriangleAlert, 'bg-amber-400/20'),
    item('Manage Barangay Residents', '/lgu/residents', Users, 'bg-indigo-400/20'),
    item('Accomplishment Report', '/lgu/report', FileText, 'bg-teal-400/20'),
  ] },
  { key: 'programs', label: 'Programs & Resources', items: [
    item('Community Wellness Index', '/lgu/wellness-index', Activity, 'bg-lime-400/20'),
    item('Wellness Programs', '/lgu/programs', CalendarHeart, 'bg-pink-400/20'),
    item('Psychologist Directory', '/lgu/psychologists', Stethoscope, 'bg-violet-400/20'),
  ] },
  { key: 'finance', label: 'Finance & Subscription', items: [
    item('OpenUp Care Credits', '/lgu/care-credits', CreditCard, 'bg-cyan-400/20'),
    item('Subscription', '/lgu/subscription', Receipt, 'bg-purple-400/20'),
    item('Funding & Budget Analytics', '/lgu/funding', PiggyBank, 'bg-yellow-400/20'),
  ] },
  { key: 'system', label: 'System & Governance', items: [
    item('AI Effectiveness Tracker', '/lgu/ai-effectiveness', Bot, 'bg-rose-400/20'),
    item('Data Governance & Consent', '/lgu/data-governance', ShieldCheck, 'bg-orange-400/20'),
    item('User Management', '/lgu/personnel', UserCog, 'bg-blue-400/20'),
  ] },
];

// GAD / SK personnel start on their overview and only see the pages they can use.
const OVERVIEW = item('Overview', '/lgu/overview', LayoutDashboard, 'bg-emerald-400/20');
const RISK_SUMMARY = item('Risk Alerts Summary', '/lgu/risk-summary', TriangleAlert, 'bg-amber-400/20');
function groupsFor(lguRole) {
  if (!lguRole || lguRole === 'admin') return groups;
  return groups
    .map((g) => ({ ...g, items: [...(g.key === 'main' ? [OVERVIEW, RISK_SUMMARY] : []), ...g.items.filter((i) => canOpenLguPage(lguRole, i.path))] }))
    .filter((g) => g.items.length);
}

function LguSidebar({ sidebarOpen, setSidebarOpen, lguRole = 'admin' }) {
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
        <Link to={lguRole && lguRole !== 'admin' ? '/lgu/overview' : '/lgu/dashboard'} className="flex items-center gap-2.5 min-w-0">
          <span className="w-9 h-9 rounded-full overflow-hidden bg-white shrink-0 ring-1 ring-white/25 shadow-sm">
            <img src={logoMark} alt="OpenUp" draggable="false" className="w-full h-full object-cover" />
          </span>
          {!collapsed && (
            <div className="min-w-0">
              <p className="font-display text-lg font-bold leading-tight truncate">OpenUp</p>
              <p className="text-[10px] text-white/50 leading-tight truncate">{lguRole && lguRole !== 'admin' ? t(LGU_ROLE_LABEL[lguRole]) : t('For Barangays')}</p>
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
        groups={groupsFor(lguRole)} collapsed={collapsed} storageKey="openup_lgu_nav_open" label="LGU navigation"
        isActive={isLguActive}
      />

    </aside>
  );
}

export default LguSidebar;
