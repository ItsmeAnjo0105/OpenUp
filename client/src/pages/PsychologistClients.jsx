import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  IconUsers, IconSearch, IconX, IconArrowRight, IconCalendarEvent, IconClockHour4, IconFlag, IconCircleCheck,
  IconUserCheck, IconUserOff, IconHeartbeat, IconChevronDown, IconNotes, IconCalendarStats,
} from '@tabler/icons-react';
import PsychologistLayout from '../components/PsychologistLayout';
import PsychologistTopBar from '../components/PsychologistTopBar';
import { io } from 'socket.io-client';
import { getJson } from '../utils/resourceApi';
import { API_URL } from '../config';
import { playHover, playClick } from '../utils/sound';

const AVATAR_COLORS = [
  { bg: 'bg-emerald-100', text: 'text-emerald-700' },
  { bg: 'bg-sky-100', text: 'text-sky-700' },
  { bg: 'bg-violet-100', text: 'text-violet-700' },
  { bg: 'bg-amber-100', text: 'text-amber-700' },
  { bg: 'bg-teal-100', text: 'text-teal-700' },
  { bg: 'bg-rose-100', text: 'text-rose-700' },
];
// Deterministic so the same client always gets the same color.
function colorForName(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}
const initials = (name) => (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const fmtDate = (d) => (d ? new Date(d.length === 10 ? `${d}T12:00:00+08:00` : d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : null);
const fmtWhen = (d) => new Date(d).toLocaleString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

const FILTERS = [
  ['all', 'All clients'], ['active', 'Active'], ['inactive', 'Inactive'], ['follow_up', 'Needs follow-up'], ['upcoming', 'Upcoming sessions'],
];
const SORTS = [
  ['recent', 'Recently active'], ['oldest', 'Oldest activity'], ['az', 'Name (A–Z)'], ['za', 'Name (Z–A)'], ['most', 'Most sessions'], ['fewest', 'Fewest sessions'], ['next', 'Upcoming appointment'],
];
const PAGE = 12;

// One client as a compact name row. Clicking the name opens its details in
// place; the buttons inside go to the full profile.
function ClientRow({ c, online, open, onToggle, onOpen }) {
  const color = colorForName(c.name);
  const panelId = `client-panel-${c.user_id}`;
  return (
    <li className={`transition-colors ${open ? 'bg-brand-primary/[0.03]' : ''}`}>
      <button
        type="button" onClick={onToggle} onMouseEnter={playHover} aria-expanded={open} aria-controls={panelId}
        className="w-full flex items-center gap-3 px-4 sm:px-5 py-3 text-left hover:bg-brand-primary/[0.04] focus-visible:outline-2 focus-visible:outline-brand-primary focus-visible:-outline-offset-2"
      >
        <span className="relative shrink-0">
          <span className={`w-10 h-10 rounded-full ${color.bg} ${color.text} text-sm font-semibold flex items-center justify-center`}>{initials(c.name)}</span>
          {online && (
            <span className="absolute -bottom-0.5 -right-0.5 flex w-3.5 h-3.5" title="Online now">
              <span className="absolute inline-flex w-full h-full rounded-full bg-emerald-400 opacity-60 animate-ping motion-reduce:hidden" />
              <span className="relative inline-flex w-3.5 h-3.5 rounded-full bg-emerald-500 ring-2 ring-white" />
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium truncate">{c.name}</span>
          <span className="flex items-center gap-1.5 text-[11px] mt-0.5">
            <span className={c.status === 'active' ? 'text-emerald-700' : 'text-brand-ink/45'}>{c.status === 'active' ? 'Active client' : 'Inactive client'}</span>
            {online && <><span className="text-brand-ink/25">·</span><span className="font-medium text-emerald-600">Online now</span></>}
          </span>
        </span>
        {c.needs_follow_up && (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 shrink-0" title={c.follow_up_reasons.join(' · ')}>
            <IconFlag size={11} /> <span className="hidden sm:inline">Follow-up</span>
          </span>
        )}
        {c.next_session && !c.needs_follow_up && (
          <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 shrink-0"><IconCalendarEvent size={11} /> Upcoming</span>
        )}
        <IconChevronDown size={18} className={`shrink-0 text-brand-ink/40 transition-transform duration-200 ${open ? 'rotate-180 text-brand-primary' : ''}`} />
      </button>

      <div id={panelId} className={`grid transition-[grid-template-rows] duration-200 ease-out ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`} inert={!open}>
        <div className="overflow-hidden">
          <div className="px-4 sm:px-5 pb-4 pl-[4.25rem] sm:pl-[4.5rem]">
            <p className="text-xs text-brand-ink/50 truncate -mt-1 mb-3">{c.email}</p>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs">
              <div className="flex items-center gap-1.5 text-brand-ink/60"><IconCircleCheck size={14} className="text-brand-ink/35" /><dt className="sr-only">Completed sessions</dt><dd><b className="text-brand-ink/80">{c.completed_sessions}</b> completed session{c.completed_sessions === 1 ? '' : 's'}</dd></div>
              <div className="flex items-center gap-1.5 text-brand-ink/60"><IconClockHour4 size={14} className="text-brand-ink/35" /><dt className="sr-only">Last session</dt><dd>Last session: {fmtDate(c.last_session) || '—'}</dd></div>
              <div className="flex items-center gap-1.5 text-brand-ink/60"><IconCalendarEvent size={14} className="text-brand-ink/35" /><dt className="sr-only">Next appointment</dt><dd className={c.next_session ? 'text-brand-primary font-medium' : ''}>Next: {c.next_session ? fmtWhen(c.next_session.schedule) : 'none scheduled'}</dd></div>
              <div className="flex items-center gap-1.5 text-brand-ink/60"><IconHeartbeat size={14} className="text-brand-ink/35" /><dt className="sr-only">Last check-in</dt><dd>{c.wellness_shared ? `Check-in: ${fmtDate(c.last_checkin) || 'none yet'}` : 'Check-ins not shared'}</dd></div>
            </dl>
            {c.needs_follow_up && <p className="flex items-start gap-1.5 text-[11px] text-amber-800 bg-amber-50 rounded-lg px-2.5 py-1.5 mt-3"><IconFlag size={12} className="shrink-0 mt-px" />{c.follow_up_reasons.join(' · ')}</p>}
            <div className="flex flex-wrap gap-2 mt-4">
              <button type="button" onClick={() => onOpen('')} className="inline-flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">Open profile <IconArrowRight size={13} /></button>
              <button type="button" onClick={() => onOpen('sessions')} className="inline-flex items-center gap-1.5 text-xs font-medium px-3.5 py-2 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5"><IconCalendarStats size={13} /> Sessions</button>
              <button type="button" onClick={() => onOpen('notes')} className="inline-flex items-center gap-1.5 text-xs font-medium px-3.5 py-2 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5"><IconNotes size={13} /> Private notes</button>
            </div>
          </div>
        </div>
      </div>
    </li>
  );
}

function PsychologistClients() {
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('recent');
  const [shown, setShown] = useState(PAGE);
  const [openId, setOpenId] = useState(null);
  const filter = FILTERS.some(([k]) => k === params.get('filter')) ? params.get('filter') : 'all';
  const setFilter = (k) => { setParams(k === 'all' ? {} : { filter: k }, { replace: true }); setShown(PAGE); };
  const navigate = useNavigate();

  // Live online/offline updates for this psychologist's own clients (the server
  // only sends presence for residents with a confirmed booking with them).
  const [presence, setPresence] = useState({}); // user_id -> boolean, overrides the loaded value
  const isOnline = (c) => (c.user_id in presence ? presence[c.user_id] : Boolean(c.online));

  useEffect(() => {
    getJson('/psychologists/me/clients').then(({ data: d, error: e }) => (e ? setError(e) : setData(d)));
    const token = localStorage.getItem('openup_token');
    if (!token) return undefined;
    const socket = io(API_URL);
    socket.on('connect', () => socket.emit('join-user-channel', { token }));
    socket.on('client-presence', ({ user_id, online }) => setPresence((p) => ({ ...p, [user_id]: online })));
    return () => socket.disconnect();
  }, []);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (data?.clients || []).filter((c) => {
      if (filter === 'active' && c.status !== 'active') return false;
      if (filter === 'inactive' && c.status !== 'inactive') return false;
      if (filter === 'follow_up' && !c.needs_follow_up) return false;
      if (filter === 'upcoming' && !c.next_session) return false;
      return !q || `${c.name} ${c.email || ''}`.toLowerCase().includes(q);
    });
    const act = (c) => String(c.last_activity || '');
    const cmp = {
      recent: (a, b) => act(b).localeCompare(act(a)),
      oldest: (a, b) => act(a).localeCompare(act(b)),
      az: (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
      za: (a, b) => b.name.localeCompare(a.name, 'en', { sensitivity: 'base' }),
      most: (a, b) => b.completed_sessions - a.completed_sessions || b.total_sessions - a.total_sessions,
      fewest: (a, b) => a.completed_sessions - b.completed_sessions || a.total_sessions - b.total_sessions,
      next: (a, b) => (a.next_session ? 0 : 1) - (b.next_session ? 0 : 1) || String(a.next_session?.schedule || '').localeCompare(String(b.next_session?.schedule || '')),
    }[sort];
    return [...list].sort(cmp);
  }, [data, filter, search, sort]);

  const s = data?.summary;
  const tiles = s ? [
    ['all', 'Total clients', s.total, IconUsers, 'bg-sky-100 text-sky-700'],
    ['active', 'Active', s.active, IconUserCheck, 'bg-emerald-100 text-emerald-700'],
    ['inactive', 'Inactive', s.inactive, IconUserOff, 'bg-slate-100 text-slate-600'],
    ['upcoming', 'Upcoming sessions', s.upcoming, IconCalendarEvent, 'bg-violet-100 text-violet-700'],
    ['follow_up', 'Needs follow-up', s.follow_up, IconFlag, 'bg-amber-100 text-amber-700'],
  ] : [];

  return (
    <PsychologistLayout>
      <div className="flex items-start justify-between gap-4 mb-1 flex-wrap">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2"><IconUsers size={22} className="text-brand-primary" /> My Clients</h1>
          <p className="text-brand-ink/60 text-sm max-w-2xl">Manage your clients, review their wellness progress, monitor session history, and document private progress notes.</p>
        </div>
        <PsychologistTopBar />
      </div>

      {error && <p className="text-sm text-red-600 mt-4">{error}</p>}

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mt-6">
        {!s ? [0, 1, 2, 3, 4].map((i) => <div key={i} className="h-24 rounded-2xl bg-brand-surface shadow-sm animate-pulse" />) : tiles.map(([k, label, v, Icon, tint]) => (
          <button key={k} type="button" onClick={() => { playClick(); setFilter(k); }} onMouseEnter={playHover} aria-pressed={filter === k}
            className={`text-left bg-brand-surface rounded-2xl shadow-sm p-4 border transition-colors ${filter === k ? 'border-brand-primary/50 ring-2 ring-brand-primary/15' : 'border-transparent hover:border-brand-primary/25'}`}>
            <span className={`w-8 h-8 rounded-full flex items-center justify-center ${tint}`}><Icon size={16} /></span>
            <p className="text-2xl font-semibold mt-2 tabular-nums">{v}</p>
            <p className="text-xs text-brand-ink/55">{label}</p>
          </button>
        ))}
      </div>

      <div className="flex flex-col md:flex-row gap-3 mt-5">
        <label className="relative flex-1">
          <span className="sr-only">Search clients</span>
          <IconSearch size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-brand-ink/40" />
          <input value={search} onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }} placeholder="Search by name or email…" className="w-full border border-brand-ink/15 rounded-full pl-10 pr-10 py-2.5 text-sm bg-brand-surface focus:outline-none focus:ring-2 focus:ring-brand-primary/30" />
          {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-4 top-1/2 -translate-y-1/2 text-brand-ink/40 hover:text-brand-ink/70"><IconX size={15} /></button>}
        </label>
        <label className="flex items-center gap-2 text-xs text-brand-ink/55 shrink-0">Sort
          <select value={sort} onChange={(e) => setSort(e.target.value)} className="rounded-full border border-brand-ink/15 bg-brand-surface px-3 py-2.5 text-sm text-brand-ink">
            {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2 mt-3" role="group" aria-label="Filter clients">
        {FILTERS.map(([k, l]) => (
          <button key={k} type="button" onClick={() => { playClick(); setFilter(k); }} onMouseEnter={playHover} aria-pressed={filter === k}
            className={`text-xs font-medium px-3.5 py-1.5 rounded-full transition-colors ${filter === k ? 'bg-brand-primary text-white' : 'border border-brand-ink/15 text-brand-ink/70 hover:bg-brand-primary/5 hover:border-brand-primary/40'}`}>{l}</button>
        ))}
        <span className="ml-auto text-xs text-brand-ink/45">{visible.length} client{visible.length === 1 ? '' : 's'}</span>
      </div>

      {data && data.clients.length === 0 && (
        <div className="mt-6 rounded-2xl border border-dashed border-brand-ink/15 px-6 py-10 text-center">
          <p className="font-medium">No clients yet</p>
          <p className="text-sm text-brand-ink/55 mt-1">Once you accept a resident's appointment request, they'll appear here.</p>
        </div>
      )}
      {data && data.clients.length > 0 && visible.length === 0 && <p className="text-sm text-brand-ink/50 mt-6">No clients match this search or filter.</p>}

      {visible.length > 0 && (
        <ul className="mt-4 bg-brand-surface rounded-2xl shadow-sm divide-y divide-brand-ink/[0.06] overflow-hidden">
          {visible.slice(0, shown).map((c) => (
            <ClientRow
              key={c.user_id} c={c} online={isOnline(c)} open={openId === c.user_id}
              onToggle={() => { playClick(); setOpenId((id) => (id === c.user_id ? null : c.user_id)); }}
              onOpen={(tab) => { playClick(); navigate(`/psychologist/clients/${c.user_id}${tab ? `?tab=${tab}` : ''}`); }}
            />
          ))}
        </ul>
      )}
      {visible.length > shown && (
        <div className="text-center mt-5">
          <button type="button" onClick={() => setShown((n) => n + PAGE)} className="text-sm font-medium px-5 py-2.5 rounded-full border border-brand-ink/15 bg-brand-surface hover:bg-brand-primary/5 hover:border-brand-primary/40 transition-colors">
            Load more ({visible.length - shown} more)
          </button>
        </div>
      )}
      {!data && !error && <div className="mt-4 bg-brand-surface rounded-2xl shadow-sm divide-y divide-brand-ink/[0.06]">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="flex items-center gap-3 px-5 py-3"><span className="w-10 h-10 rounded-full bg-brand-ink/5 animate-pulse" /><span className="h-3 w-40 rounded bg-brand-ink/5 animate-pulse" /></div>)}</div>}
    </PsychologistLayout>
  );
}

export default PsychologistClients;
