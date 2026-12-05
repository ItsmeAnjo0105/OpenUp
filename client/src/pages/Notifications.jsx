import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  IconBell, IconSearch, IconChecks, IconCheck, IconArchive, IconArchiveOff, IconTrash, IconExternalLink,
  IconSettings, IconLock, IconMailOpened, IconMail,
} from '@tabler/icons-react';
import Layout from '../components/Layout';
import PsychologistLayout from '../components/PsychologistLayout';
import LguLayout from '../components/LguLayout';
import AdminLayout from '../components/AdminLayout';
import { API_URL, authHeader, getStoredUser } from '../config';
import { confirmAction } from '../utils/confirm';
import { subscribeNotifications, notifyLocalChange } from '../utils/notificationStream';
import { CATEGORY, categoryOf, safeLink, whenLabel } from '../utils/notificationMeta';

// Notification center for every role. Only the signed-in user's own
// notifications are ever returned (enforced on the server). Opening a
// notification marks it read and goes to its page; it never approves, pays,
// cancels or changes anything by itself.

const LAYOUT = { resident: Layout, psychologist: PsychologistLayout, lgu: LguLayout, admin: AdminLayout };
const TABS = [
  { key: 'all', label: 'All' }, { key: 'unread', label: 'Unread' }, { key: 'read', label: 'Read' },
  { key: 'archived', label: 'Archived' }, { key: 'preferences', label: 'Preferences', icon: IconSettings },
];
const TOPIC_FILTERS = [
  ['', 'All topics'], ['appointments', 'Appointments'], ['payments', 'Payments'], ['messages', 'Messages'], ['credits', 'Care Credits'],
  ['reminders', 'Reminders'], ['safety', 'Safety & risk cases'], ['referrals', 'Referrals'], ['subscription', 'Subscription'],
  ['residents', 'Residents'], ['reports', 'Reports'], ['requests', 'Requests to review'], ['verification', 'Verification'],
  ['security', 'Security'], ['system', 'System'], ['privacy', 'Privacy'], ['announcements', 'Announcements'], ['general', 'Other'],
];

async function call(path, method = 'POST', body) {
  try {
    const res = await fetch(`${API_URL}${path}`, { method, headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { data } : { error: data.error || 'Something went wrong. Please try again.' };
  } catch {
    return { error: 'Could not reach the server.' };
  }
}

function Preferences() {
  const [prefs, setPrefs] = useState(null);
  const [draft, setDraft] = useState({});
  const [error, setError] = useState('');
  useEffect(() => {
    fetch(`${API_URL}/notifications/preferences`, { headers: authHeader() })
      .then((r) => r.json())
      .then((d) => { setPrefs(d); setDraft(Object.fromEntries((d.topics || []).map((t) => [t.topic, t.enabled]))); })
      .catch(() => setError('Could not load your preferences.'));
  }, []);
  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!prefs) return <p className="text-sm text-brand-ink/50">Loading…</p>;
  if (prefs.setup_needed) return <p className="text-sm text-brand-ink/60">Preferences become available once the administrator runs db/notification_center.sql.</p>;
  const changed = prefs.topics.some((t) => !t.mandatory && draft[t.topic] !== t.enabled);
  const save = () => confirmAction({
    title: 'Save notification preferences?',
    message: 'Turned-off topics will no longer appear in your notifications. Safety, security, account and privacy notices are always sent.',
    details: prefs.topics.filter((t) => !t.mandatory).map((t) => ({ label: t.label, value: draft[t.topic] ? 'On' : 'Off' })),
    confirmLabel: 'Save preferences', tone: 'important', successMessage: 'Notification preferences saved.',
    onConfirm: async () => {
      const r = await call('/notifications/preferences', 'PUT', { disabled_topics: prefs.topics.filter((t) => !t.mandatory && !draft[t.topic]).map((t) => t.topic) });
      if (!r.error) setPrefs({ ...prefs, topics: prefs.topics.map((t) => ({ ...t, enabled: t.mandatory || draft[t.topic] })) });
      return r;
    },
  });
  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
      <h2 className="font-display text-base font-semibold">Notification preferences</h2>
      <p className="text-xs text-brand-ink/50 mt-0.5">Choose what you want to hear about. Locked items are required for safety, security or legal reasons.</p>
      <ul className="mt-4 divide-y divide-brand-ink/8">
        {prefs.topics.map((t) => (
          <li key={t.topic} className="flex items-center justify-between gap-3 py-3">
            <span className="text-sm flex items-center gap-2">{t.label}{t.mandatory && <span className="inline-flex items-center gap-1 text-[11px] text-brand-ink/45"><IconLock size={12} /> Always on</span>}</span>
            <button
              type="button" role="switch" aria-checked={Boolean(draft[t.topic])} aria-label={t.label} disabled={t.mandatory}
              onClick={() => setDraft({ ...draft, [t.topic]: !draft[t.topic] })}
              className={`relative w-11 h-6 rounded-full shrink-0 transition-colors disabled:opacity-50 ${draft[t.topic] ? 'bg-brand-primary' : 'bg-brand-ink/20'}`}
            >
              <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${draft[t.topic] ? 'left-5.5' : 'left-0.5'}`} />
            </button>
          </li>
        ))}
      </ul>
      <button onClick={save} disabled={!changed} className="mt-4 text-sm font-semibold px-4 py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark transition-colors disabled:opacity-50">Save preferences</button>
    </div>
  );
}

function Notifications() {
  const user = getStoredUser();
  const navigate = useNavigate();
  const Shell = LAYOUT[user?.role] || Layout;
  const [searchParams] = useSearchParams();
  // Settings > Notification Preferences links straight to the Preferences tab.
  const [tab, setTab] = useState(() => (searchParams.get('tab') === 'preferences' ? 'preferences' : 'all'));
  const [filters, setFilters] = useState({ q: '', category: '', topic: '', priority: '', from: '', to: '' });
  const [state, setState] = useState({ key: null, items: [], hasMore: false, unread: 0, error: '', setupNeeded: false });
  const [extra, setExtra] = useState({ key: null, items: [] });
  const [tick, setTick] = useState(0);

  const query = new URLSearchParams(Object.entries({ status: tab, ...filters, limit: '30' }).filter(([, v]) => v)).toString();
  useEffect(() => {
    if (tab === 'preferences') return undefined;
    let cancelled = false;
    fetch(`${API_URL}/notifications/center?${query}`, { headers: authHeader() })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (cancelled) return;
        setState(ok
          ? { key: query, items: d.items, hasMore: d.has_more, unread: d.unread, error: '', setupNeeded: d.setup_needed }
          : { key: query, items: [], hasMore: false, unread: 0, error: d.error || 'Could not load notifications.', setupNeeded: false });
      })
      .catch(() => { if (!cancelled) setState((s) => ({ ...s, key: query, error: 'Could not reach the server.' })); });
    return () => { cancelled = true; };
  }, [query, tab, tick]);
  // New notifications and changes from other tabs appear without a refresh.
  useEffect(() => subscribeNotifications((e) => { if (e.type !== 'count') setTick((t) => t + 1); }), []);

  const reload = useCallback(() => { setExtra({ key: null, items: [] }); setTick((t) => t + 1); notifyLocalChange(); }, []);
  const items = [...state.items, ...(extra.key === query ? extra.items : [])];
  const hasMore = extra.key === query ? extra.hasMore : state.hasMore;
  const loadMore = async () => {
    const last = items[items.length - 1];
    const r = await fetch(`${API_URL}/notifications/center?${query}&before=${encodeURIComponent(last.created_at)}`, { headers: authHeader() }).then((x) => x.json()).catch(() => null);
    if (r?.items) setExtra({ key: query, items: [...(extra.key === query ? extra.items : []), ...r.items], hasMore: r.has_more });
  };

  const markRead = async (n, read = true) => { await call(`/notifications/${n.notification_id}/${read ? 'read' : 'unread'}`); reload(); };
  const open = async (n) => {
    if (!n.read) await call(`/notifications/${n.notification_id}/read`);
    notifyLocalChange();
    const link = safeLink(n.link);
    if (link) navigate(link); else reload();
  };
  const archive = (n) => confirmAction({
    title: 'Archive this notification?', message: 'It moves to Archived. You can restore it from there.',
    confirmLabel: 'Archive', tone: 'neutral', successMessage: 'Notification archived.',
    onConfirm: async () => { const r = await call(`/notifications/${n.notification_id}/archive`); if (!r.error) reload(); return r; },
  });
  const unarchive = async (n) => { await call(`/notifications/${n.notification_id}/unarchive`); reload(); };
  const remove = (n) => confirmAction({
    title: 'Delete this notification?', message: 'Are you sure you want to delete this notification? This action cannot be undone.',
    details: [{ label: 'Notification', value: n.title }], confirmLabel: 'Delete', tone: 'destructive', successMessage: 'Notification deleted.',
    onConfirm: async () => { const r = await call(`/notifications/${n.notification_id}`, 'DELETE'); if (!r.error) reload(); return r; },
  });
  const markAll = () => confirmAction({
    title: 'Mark all notifications as read?', message: `${state.unread} unread notification${state.unread === 1 ? '' : 's'} will be marked as read.`,
    confirmLabel: 'Mark all as read', tone: 'neutral', successMessage: 'All notifications marked as read.',
    onConfirm: async () => { const r = await call('/notifications/read-all'); if (!r.error) reload(); return r; },
  });
  const emptyArchive = () => confirmAction({
    title: 'Delete all archived notifications?', message: 'Every archived notification will be permanently deleted. This action cannot be undone.',
    requireText: 'DELETE', confirmLabel: 'Delete all archived', tone: 'destructive', successMessage: 'Archive emptied.',
    onConfirm: async () => { const r = await call('/notifications/archived/all', 'DELETE'); if (!r.error) reload(); return r; },
  });

  const loading = tab !== 'preferences' && state.key !== query;
  const sel = 'rounded-full border border-brand-ink/15 bg-brand-surface px-3 py-2 text-xs';
  const set = (k) => (e) => setFilters({ ...filters, [k]: e.target.value });

  return (
    <Shell>
      <div className="max-w-3xl mx-auto">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-semibold flex items-center gap-2"><IconBell size={22} className="text-brand-primary" /> Notifications</h1>
            <p className="text-brand-ink/60 text-sm">{state.unread > 0 ? `${state.unread} unread` : 'You’re all caught up.'}</p>
          </div>
          {tab !== 'preferences' && (
            <div className="flex gap-2">
              {state.unread > 0 && tab !== 'archived' && (
                <button onClick={markAll} className="inline-flex items-center gap-1.5 text-xs font-medium px-3.5 py-2 rounded-full border border-brand-ink/15 hover:bg-brand-primary/10 hover:border-brand-primary/50 hover:text-brand-primary transition-colors"><IconChecks size={15} /> Mark all as read</button>
              )}
              {tab === 'archived' && items.length > 0 && (
                <button onClick={emptyArchive} className="inline-flex items-center gap-1.5 text-xs font-medium px-3.5 py-2 rounded-full border border-red-200 text-red-700 hover:bg-red-50 transition-colors"><IconTrash size={15} /> Empty archive</button>
              )}
            </div>
          )}
        </div>

        <div className="flex gap-1 mt-5 border-b border-brand-ink/10 overflow-x-auto" role="tablist">
          {TABS.map((t) => (
            <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => { setTab(t.key); setExtra({ key: null, items: [] }); }}
              className={`inline-flex items-center gap-1.5 text-sm px-3.5 py-2.5 -mb-px border-b-2 whitespace-nowrap transition-colors ${tab === t.key ? 'border-brand-primary text-brand-primary font-semibold' : 'border-transparent text-brand-ink/60 hover:text-brand-ink'}`}>
              {t.icon && <t.icon size={15} />} {t.label}
              {t.key === 'unread' && state.unread > 0 && <span className="text-[10px] font-semibold px-1.5 rounded-full bg-red-500 text-white">{state.unread}</span>}
            </button>
          ))}
        </div>

        {tab === 'preferences' ? (
          <div className="mt-5"><Preferences /></div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 mt-4">
              <div className="relative">
                <IconSearch size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-brand-ink/40" />
                <input value={filters.q} onChange={set('q')} placeholder="Search notifications..." aria-label="Search notifications" className="border border-brand-ink/15 rounded-full pl-9 pr-4 py-2 text-sm bg-brand-surface w-56" />
              </div>
              <select aria-label="Category" value={filters.category} onChange={set('category')} className={sel}>
                <option value="">All categories</option>{Object.entries(CATEGORY).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
              </select>
              <select aria-label="Topic" value={filters.topic} onChange={set('topic')} className={sel}>
                {TOPIC_FILTERS.map(([k, l]) => <option key={k || 'all'} value={k}>{l}</option>)}
              </select>
              <select aria-label="Priority" value={filters.priority} onChange={set('priority')} className={sel}>
                <option value="">Any priority</option><option value="high">High priority</option><option value="normal">Normal</option>
              </select>
              <input type="date" aria-label="From date" value={filters.from} onChange={set('from')} className={sel} />
              <input type="date" aria-label="To date" value={filters.to} min={filters.from || undefined} onChange={set('to')} className={sel} />
              {Object.values(filters).some(Boolean) && (
                <button onClick={() => setFilters({ q: '', category: '', topic: '', priority: '', from: '', to: '' })} className="text-xs text-brand-ink/50 hover:text-brand-primary">Clear filters</button>
              )}
            </div>
            {state.setupNeeded && <p className="text-xs text-amber-800 bg-amber-50 rounded-xl px-3 py-2 mt-3">Categories, archive and preferences need db/notification_center.sql to be run.</p>}
            {state.error && <p className="text-sm text-red-600 mt-4">{state.error}</p>}

            <div className={`mt-4 space-y-2 transition-opacity ${loading ? 'opacity-60' : ''}`}>
              {!loading && items.length === 0 ? (
                <div className="bg-brand-surface rounded-2xl shadow-sm py-12 text-center text-sm text-brand-ink/50">
                  {tab === 'archived' ? 'No archived notifications.' : tab === 'unread' ? 'No unread notifications.' : 'No notifications match.'}
                </div>
              ) : items.map((n) => {
                const c = categoryOf(n);
                const Icon = c.icon;
                const link = safeLink(n.link);
                return (
                  <div key={n.notification_id} className={`group bg-brand-surface rounded-2xl shadow-sm p-4 flex gap-3 transition-shadow hover:shadow-md ${n.read ? '' : 'ring-1 ring-brand-primary/25'} ${n.category === 'urgent' && !n.read ? 'border-l-4 border-red-400' : ''}`}>
                    <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${c.tile}`}><Icon size={17} /></span>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className={`text-sm ${n.read ? 'text-brand-ink/75' : 'font-semibold'}`}>{n.title}</p>
                        {!n.read && <span className="w-2 h-2 rounded-full bg-brand-primary" aria-label="Unread" />}
                      </div>
                      {n.body && <p className="text-sm text-brand-ink/60 mt-0.5">{n.body}</p>}
                      <div className="flex flex-wrap items-center gap-2 mt-2">
                        <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${c.pill}`}>{c.label}</span>
                        <span className="text-[11px] text-brand-ink/45">{new Date(n.created_at).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })} · {whenLabel(n.created_at)}</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 mt-3">
                        {link && <button onClick={() => open(n)} className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark transition-colors"><IconExternalLink size={13} /> Open</button>}
                        {tab !== 'archived' && (n.read
                          ? <button onClick={() => markRead(n, false)} className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5 transition-colors"><IconMail size={13} /> Mark unread</button>
                          : <button onClick={() => markRead(n)} className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/15 hover:bg-brand-primary/10 hover:border-brand-primary/50 hover:text-brand-primary transition-colors"><IconCheck size={13} /> Mark as read</button>)}
                        {tab === 'archived'
                          ? <button onClick={() => unarchive(n)} className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5 transition-colors"><IconArchiveOff size={13} /> Restore</button>
                          : !state.setupNeeded && <button onClick={() => archive(n)} className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5 transition-colors"><IconArchive size={13} /> Archive</button>}
                        {(n.category !== 'urgent' || tab === 'archived') && (
                          <button onClick={() => remove(n)} className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-red-200 text-red-700 hover:bg-red-50 transition-colors"><IconTrash size={13} /> Delete</button>
                        )}
                        {!link && !n.read && <span className="inline-flex items-center gap-1 text-[11px] text-brand-ink/40"><IconMailOpened size={12} /> Information only</span>}
                      </div>
                    </div>
                  </div>
                );
              })}
              {hasMore && items.length > 0 && (
                <button onClick={loadMore} className="w-full text-sm font-medium py-3 rounded-2xl bg-brand-surface shadow-sm text-brand-primary hover:bg-brand-primary/5">Load older notifications</button>
              )}
            </div>
          </>
        )}
      </div>
    </Shell>
  );
}

export default Notifications;
