import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { IconChevronDown, IconLogout, IconUserCircle, IconSettings } from '@tabler/icons-react';
import NotificationBell from './NotificationBell';
import { API_URL, authHeader, getStoredUser } from '../config';
import { playHover, playClick } from '../utils/sound';
import { confirmLogout } from '../utils/confirm';
import { signOut } from '../utils/session';
import { useT } from '../utils/i18n';

const ROLE_LABEL = { resident: 'Resident', psychologist: 'Psychologist', lgu: 'Barangay Administrator', admin: 'Super Admin' };

// A psychologist's profile photo, looked up once per page load.
let photoCache = { userId: null, url: null, promise: null };
function usePhoto(user) {
  const [url, setUrl] = useState(photoCache.userId === user?.user_id ? photoCache.url : null);
  useEffect(() => {
    if (user?.role !== 'psychologist') return undefined;
    let alive = true;
    if (photoCache.userId !== user.user_id || !photoCache.promise) {
      photoCache = {
        userId: user.user_id,
        url: null,
        promise: fetch(`${API_URL}/psychologists/me`, { headers: authHeader() })
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => { const u = typeof d?.profile_photo_url === 'string' && /^https?:/.test(d.profile_photo_url) ? d.profile_photo_url : null; photoCache.url = u; return u; })
          .catch(() => null),
      };
    }
    photoCache.promise.then((u) => { if (alive) setUrl(u); });
    // A new or removed photo on the Profile page shows here immediately.
    const onUpdate = (e) => {
      if (e.detail && 'photo' in e.detail) {
        photoCache = { userId: user.user_id, url: e.detail.photo, promise: Promise.resolve(e.detail.photo) };
        setUrl(e.detail.photo);
      }
    };
    window.addEventListener('openup:profile-updated', onUpdate);
    return () => { alive = false; window.removeEventListener('openup:profile-updated', onUpdate); };
  }, [user?.user_id, user?.role]);
  return url;
}

function Avatar({ size, photo, initials }) {
  return photo
    ? <img src={photo} alt="" className="rounded-full object-cover shrink-0" style={{ width: size, height: size }} />
    : <span className="rounded-full bg-brand-primary text-white flex items-center justify-center font-semibold shrink-0" style={{ width: size, height: size, fontSize: size * 0.38 }}>{initials}</span>;
}

// Top-right of every dashboard (resident, psychologist, LGU, super admin):
// notification bell with its unread badge and dropdown, then the profile
// picture + name, which opens My Profile, Settings and Log out.
function AccountMenu() {
  const t = useT();
  const navigate = useNavigate();
  const user = getStoredUser();
  const photo = usePhoto(user);
  // Re-render after a name change on the Profile page (name comes from storage).
  const [, bump] = useState(0);
  useEffect(() => {
    const onUpdate = (e) => { if (e.detail?.name) bump((n) => n + 1); };
    window.addEventListener('openup:profile-updated', onUpdate);
    return () => window.removeEventListener('openup:profile-updated', onUpdate);
  }, []);
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [open]);

  if (!user) return null;
  const initials = (user.name || user.email || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

  const item = 'interactive-nav flex items-center gap-2.5 px-3 py-2 text-sm text-brand-ink/75 hover:bg-brand-ink/5 w-full text-left';

  return (
    <div className="flex items-center gap-2 sm:gap-3 shrink-0">
      <NotificationBell />
      <div className="relative" ref={ref}>
        <button
          type="button"
          onClick={() => { playClick(); setOpen((v) => !v); }}
          onMouseEnter={playHover}
          aria-haspopup="menu" aria-expanded={open} aria-label={t('Account menu')}
          className="interactive flex items-center gap-2 bg-brand-surface shadow-sm rounded-full pl-1 pr-2.5 py-1 max-w-[14rem]"
        >
          <Avatar size={30} photo={photo} initials={initials} />
          <span className="text-sm font-medium text-brand-ink/85 truncate hidden sm:inline">{user.name || user.email}</span>
          <IconChevronDown size={14} className={`text-brand-ink/40 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
        {open && (
          <div role="menu" className="absolute right-0 mt-2 w-64 bg-brand-surface rounded-2xl shadow-lg py-1.5 z-50" style={{ border: '1px solid rgba(28,36,32,0.08)' }}>
            <div className="flex items-center gap-3 px-3 py-2.5 border-b border-brand-ink/10 mb-1">
              <Avatar size={40} photo={photo} initials={initials} />
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">{user.name || user.email}</p>
                <p className="text-xs text-brand-ink/55 truncate">{user.email}</p>
                <p className="text-[11px] text-brand-ink/45">{t(ROLE_LABEL[user.role] || '')}</p>
              </div>
            </div>
            <Link role="menuitem" to="/settings?section=profile" onClick={() => setOpen(false)} className={item}>
              <IconUserCircle size={17} /> {t('My Profile')}
            </Link>
            <Link role="menuitem" to="/settings?section=language" onClick={() => setOpen(false)} className={item}>
              <IconSettings size={17} /> {t('Settings')}
            </Link>
            <button
              type="button" role="menuitem"
              onClick={() => { playClick(); setOpen(false); confirmLogout(() => signOut(navigate)); }}
              className="interactive-nav flex items-center gap-2.5 px-3 py-2 text-sm text-red-600 hover:bg-red-50 w-full text-left border-t border-brand-ink/10 mt-1"
            >
              <IconLogout size={17} /> {t('Log out')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default AccountMenu;
