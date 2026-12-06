import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { IconChevronDown } from '@tabler/icons-react';
import { playHover, playClick } from '../utils/sound';
import { useT } from '../utils/i18n';

// Collapsible, grouped sidebar navigation shared by every role's sidebar.
//
//   groups     [{ key, label, items: [{ label, path, query?, icon, color, tag? }] }]
//   collapsed  icon-only sidebar: every item shows, groups separated by a line
//   storageKey where this role's open/closed groups are remembered
//   isActive   (item, location) => bool   (default: exact path match)
//   countFor   (item) => number           red unread badge (0 = none)
//
// Several groups can be open at once; the group holding the current page opens
// automatically when you arrive on it. A closed group shows a dot when the
// current page is inside it and the total unread count of its items.
const defaultActive = (item, loc) => loc.pathname === item.path;

// Lucide outline icons, tinted to match each item's pastel circle (full class
// names here so Tailwind keeps them). Active items use white icons.
const ICON_TINT = {
  'bg-emerald-400/20': 'text-emerald-200', 'bg-teal-400/20': 'text-teal-200', 'bg-rose-400/20': 'text-rose-200',
  'bg-violet-400/20': 'text-violet-200', 'bg-sky-400/20': 'text-sky-200', 'bg-indigo-400/20': 'text-indigo-200',
  'bg-amber-400/20': 'text-amber-200', 'bg-purple-400/20': 'text-purple-200', 'bg-lime-400/20': 'text-lime-200',
  'bg-cyan-400/20': 'text-cyan-200', 'bg-fuchsia-400/20': 'text-fuchsia-200', 'bg-orange-400/20': 'text-orange-200',
  'bg-yellow-400/20': 'text-yellow-200', 'bg-red-400/20': 'text-red-200', 'bg-slate-400/20': 'text-slate-200',
  'bg-brand-ink/10': 'text-white/80',
};
function NavIcon({ icon: Icon, color, active }) {
  if (typeof Icon === 'string') return Icon; // emoji fallback
  return <Icon size={17} strokeWidth={2} aria-hidden="true" className={active ? 'text-white' : (ICON_TINT[color] || 'text-white/85')} />;
}

function readOpen(key) {
  try { const v = JSON.parse(localStorage.getItem(key)); return Array.isArray(v) ? v : null; } catch { return null; }
}
function saveOpen(key, list) {
  try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* storage unavailable */ }
}
const fmtCount = (n) => (n > 9 ? '9+' : n);

function SidebarNav({ groups, collapsed, storageKey, isActive = defaultActive, countFor = () => 0, label = 'Main navigation' }) {
  const location = useLocation();
  const t = useT();
  const here = `${location.pathname}${location.search}`;
  const activeGroup = groups.find((g) => g.items.some((i) => isActive(i, location)))?.key;

  const [open, setOpen] = useState(() => {
    const saved = readOpen(storageKey) || [groups[0]?.key].filter(Boolean);
    return activeGroup && !saved.includes(activeGroup) ? [...saved, activeGroup] : saved;
  });
  // Arriving on a page inside a closed group opens it (derived during render).
  const [seen, setSeen] = useState(here);
  if (seen !== here) {
    setSeen(here);
    if (activeGroup && !open.includes(activeGroup)) { const next = [...open, activeGroup]; setOpen(next); saveOpen(storageKey, next); }
  }
  const toggle = (key) => {
    const next = open.includes(key) ? open.filter((k) => k !== key) : [...open, key];
    setOpen(next);
    saveOpen(storageKey, next);
  };

  return (
    <nav aria-label={label} className="relative flex-1 px-3 pb-2 min-h-0 overflow-y-auto sidebar-scroll">
      {groups.map((group, gi) => {
        const isOpen = collapsed || open.includes(group.key);
        const hasActive = group.key === activeGroup;
        const groupCount = group.items.reduce((a, i) => a + (countFor(i) || 0), 0);
        const id = `nav-${storageKey}-${group.key}`;
        return (
          <div key={group.key} className={gi ? 'mt-1' : ''}>
            {collapsed ? (
              gi > 0 && <div className="mx-3 my-2 border-t border-white/10" />
            ) : (
              <button
                type="button"
                onClick={() => { playClick(); toggle(group.key); }}
                onMouseEnter={playHover}
                aria-expanded={isOpen}
                aria-controls={id}
                className="interactive w-full flex items-center gap-2 px-2.5 pt-3 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-white/40 hover:text-white/75 transition-colors"
              >
                <span className="flex-1 text-left truncate">{t(group.label)}</span>
                {!isOpen && hasActive && <span className="w-1.5 h-1.5 rounded-full bg-emerald-300" title="Current page is in this group" />}
                {!isOpen && groupCount > 0 && (
                  <span className="text-[10px] font-semibold min-w-4 h-4 px-1 rounded-full flex items-center justify-center bg-red-500 text-white normal-case tracking-normal">
                    {fmtCount(groupCount)}
                  </span>
                )}
                <IconChevronDown size={14} className={`shrink-0 transition-transform duration-200 ${isOpen ? '' : '-rotate-90'}`} />
              </button>
            )}
            <div
              id={id}
              className={`grid transition-[grid-template-rows,opacity] duration-300 ease-in-out ${isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}
              inert={isOpen ? undefined : true}
            >
              <div className="overflow-hidden space-y-0.5">
                {group.items.map((item) => {
                  const active = isActive(item, location);
                  const count = countFor(item) || 0;
                  return (
                    <Link
                      key={item.label}
                      to={item.query ? `${item.path}?${item.query}` : item.path}
                      title={collapsed ? t(item.label) : undefined}
                      aria-current={active ? 'page' : undefined}
                      onMouseEnter={playHover}
                      onClick={playClick}
                      className={`interactive-nav flex items-center gap-3 px-2.5 py-2 rounded-xl text-sm font-medium transition-colors relative ${
                        collapsed ? 'justify-center' : ''
                      } ${active ? 'text-white shadow-sm' : 'text-white/70 hover:bg-white/5 hover:text-white'}`}
                      style={active ? { background: 'linear-gradient(90deg, #3FAE7F, #2F5D50)' } : undefined}
                    >
                      {active && !collapsed && (
                        <span className="absolute left-0 top-1.5 bottom-1.5 w-1 rounded-full bg-emerald-300" />
                      )}
                      <span className={`w-8 h-8 rounded-full flex items-center justify-center text-base shrink-0 ${item.color}`}>
                        <NavIcon icon={item.icon} color={item.color} active={active} />
                      </span>
                      {!collapsed && <span className="flex-1 leading-tight truncate">{t(item.label)}</span>}
                      {!collapsed && item.tag && !active && (
                        <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-emerald-400/25 text-emerald-200">{t(item.tag)}</span>
                      )}
                      {count > 0 && (
                        collapsed ? (
                          <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-red-400" />
                        ) : (
                          <span className="text-[11px] font-semibold min-w-4.5 h-4.5 px-1 rounded-full flex items-center justify-center bg-red-500 text-white">
                            {fmtCount(count)}
                          </span>
                        )
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })}
    </nav>
  );
}

export default SidebarNav;
