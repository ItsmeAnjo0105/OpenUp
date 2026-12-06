import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IconBell, IconChecks, IconCheck } from '@tabler/icons-react';
import { API_URL, authHeader } from '../config';
import { subscribeNotifications, notifyLocalChange, useUnreadCount } from '../utils/notificationStream';
import { categoryOf, safeLink, whenLabel } from '../utils/notificationMeta';

// Bell + dropdown used in every dashboard's top bar. Shows the real unread
// count (live), the latest notifications, mark-as-read, mark-all-as-read and
// a link to the full Notifications page. Opening a notification only marks it
// read and navigates; it never approves, pays or changes anything.
function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState(null);
  const unread = useUnreadCount();
  const navigate = useNavigate();
  const boxRef = useRef(null);
  // On phones the panel is placed under the header across the screen (it would
  // run off the left edge if pinned to the bell); from sm up it hangs off the bell.
  const [top, setTop] = useState(64);

  const load = useCallback(() => {
    fetch(`${API_URL}/notifications/center?status=all&limit=8`, { headers: authHeader() })
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d) => setItems(d.items || []))
      .catch(() => setItems([]));
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    load();
    return subscribeNotifications((e) => { if (e.type !== 'count') load(); });
  }, [open, load]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    const onClick = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onClick); };
  }, [open]);

  const markRead = async (id) => {
    setItems((prev) => prev?.map((n) => (n.notification_id === id ? { ...n, read: true } : n)));
    await fetch(`${API_URL}/notifications/${id}/read`, { method: 'POST', headers: authHeader() }).catch(() => {});
    notifyLocalChange();
  };
  const markAll = async () => {
    setItems((prev) => prev?.map((n) => ({ ...n, read: true })));
    await fetch(`${API_URL}/notifications/read-all`, { method: 'POST', headers: authHeader() }).catch(() => {});
    notifyLocalChange();
  };
  const openItem = (n) => {
    if (!n.read) markRead(n.notification_id);
    setOpen(false);
    const link = safeLink(n.link);
    navigate(link || '/notifications');
  };

  return (
    <div className="relative" ref={boxRef}>
      <button
        type="button"
        onClick={(e) => { setTop(Math.round(e.currentTarget.getBoundingClientRect().bottom + 8)); setOpen((v) => !v); }}
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        className="relative w-9 h-9 rounded-full bg-brand-surface shadow-sm flex items-center justify-center text-brand-ink/60 hover:text-brand-primary hover:bg-brand-primary/5 transition-colors"
      >
        <IconBell size={18} />
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-semibold flex items-center justify-center ring-2 ring-brand-bg">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div role="dialog" aria-label="Notifications" style={{ '--bell-top': `${top}px` }} className="fixed left-3 right-3 top-(--bell-top) sm:absolute sm:left-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-[22rem] bg-brand-surface rounded-2xl shadow-xl border border-brand-ink/8 z-50 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-brand-ink/8">
            <p className="font-semibold text-sm">Notifications {unread > 0 && <span className="text-brand-ink/50 font-normal">· {unread} unread</span>}</p>
            {unread > 0 && (
              <button onClick={markAll} className="inline-flex items-center gap-1 text-xs font-medium text-brand-primary hover:text-brand-primary-dark">
                <IconChecks size={14} /> Mark all as read
              </button>
            )}
          </div>
          <div className="max-h-[min(26rem,calc(100dvh-var(--bell-top)-7rem))] sm:max-h-[26rem] overflow-y-auto">
            {items === null ? (
              <p className="text-sm text-brand-ink/50 px-4 py-6 text-center">Loading…</p>
            ) : items.length === 0 ? (
              <p className="text-sm text-brand-ink/50 px-4 py-8 text-center">You're all caught up.</p>
            ) : (
              <ul>
                {items.map((n, i) => {
                  const c = categoryOf(n);
                  const Icon = c.icon;
                  // "Today" / "Earlier" headings, by the viewer's local date.
                  const group = new Date(n.created_at).toDateString() === new Date().toDateString() ? 'Today' : 'Earlier';
                  const prevGroup = i > 0 ? (new Date(items[i - 1].created_at).toDateString() === new Date().toDateString() ? 'Today' : 'Earlier') : null;
                  return (
                    <li key={n.notification_id} className="contents">
                    {group !== prevGroup && <p className="px-4 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-brand-ink/45 bg-brand-surface">{group}</p>}
                    <div className={`group flex gap-3 px-4 py-3 border-b border-brand-ink/5 last:border-0 hover:bg-brand-bg/70 transition-colors ${n.read ? '' : 'bg-brand-primary/[0.04]'}`}>
                      <span className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${c.tile}`}><Icon size={16} /></span>
                      <button type="button" onClick={() => openItem(n)} className="flex-1 min-w-0 text-left">
                        <p className={`text-sm leading-snug ${n.read ? 'text-brand-ink/70' : 'font-semibold text-brand-ink'}`}>{n.title}</p>
                        {n.body && <p className="text-xs text-brand-ink/60 mt-0.5 line-clamp-2">{n.body}</p>}
                        <p className="text-[11px] text-brand-ink/45 mt-1">{c.label} · {whenLabel(n.created_at)}</p>
                      </button>
                      {!n.read ? (
                        <button type="button" onClick={() => markRead(n.notification_id)} title="Mark as read" aria-label="Mark as read" className="self-start mt-1 p-1 rounded-full text-brand-ink/40 hover:text-brand-primary hover:bg-brand-primary/10">
                          <IconCheck size={14} />
                        </button>
                      ) : <span className="w-6" />}
                    </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <button type="button" onClick={() => { setOpen(false); navigate('/notifications'); }} className="w-full text-center text-sm font-medium text-brand-primary py-3 border-t border-brand-ink/8 hover:bg-brand-primary/5">
            View all notifications
          </button>
        </div>
      )}
    </div>
  );
}

export default NotificationBell;
