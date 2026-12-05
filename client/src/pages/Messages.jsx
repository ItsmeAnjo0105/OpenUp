import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { io } from 'socket.io-client';
import {
  IconMessageCircle2,
  IconSearch,
  IconX,
  IconChevronRight,
  IconArrowLeft,
  IconPhone,
  IconLock,
  IconMask,
  IconUserCheck,
  IconDotsVertical,
  IconTrash,
  IconShieldLock,
  IconCalendarCheck,
} from '@tabler/icons-react';
import Layout from '../components/Layout';
import InquiryChatPanel from '../components/InquiryChatPanel';
import ConfirmDialog from '../components/ConfirmDialog';
import IdentityConsentModal from '../components/messages/IdentityConsentModal';
import CounselingSession from '../CounselingSession';
import { API_URL, authHeader, getStoredUser } from '../config';
import { initialsOf, formatListTime } from '../utils/inquiryStatus';
import { showToast } from '../utils/toast';

// Resident's side of Resident Inquiries: every psychologist they've messaged
// (with or without a booking). Privacy (server/inquiryPrivacy.js):
//   * anonymous by default -- a psychologist sees "Anonymous #code" unless the
//     resident shares their identity with them (after reviewing the conditions)
//     or has booked a session with them;
//   * message text is encrypted on OpenUp's servers;
//   * "Delete chat for you" hides a conversation from the resident only.

async function api(path, opts = {}) {
  const res = await fetch(`${API_URL}${path}`, { ...opts, headers: { ...authHeader(), ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong.');
  return data;
}

function Avatar({ photo, name, size = 'w-11 h-11' }) {
  return photo ? (
    <img src={photo} alt="" className={`${size} rounded-full object-cover shrink-0`} />
  ) : (
    <span className={`${size} rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center font-semibold text-sm shrink-0`}>
      {initialsOf(name)}
    </span>
  );
}

function IdentityBadge({ shared, locked }) {
  if (locked) return <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-sky-50 text-sky-700"><IconCalendarCheck size={11} /> Booked · name visible</span>;
  return shared
    ? <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700"><IconUserCheck size={11} /> Identity shared</span>
    : <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-brand-ink/5 text-brand-ink/60"><IconMask size={11} /> Anonymous</span>;
}

function Switch({ checked, disabled, onChange, label }) {
  return (
    <button
      type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={onChange}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${checked ? 'bg-brand-primary' : 'bg-brand-ink/20'}`}
    >
      <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5.5' : 'translate-x-0.5'}`} />
    </button>
  );
}

function Messages() {
  const user = getStoredUser();
  const [searchParams, setSearchParams] = useSearchParams();
  const [threads, setThreads] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [activeId, setActiveId] = useState(() => Number(searchParams.get('psychologist')) || null);
  const [inCall, setInCall] = useState(false);
  const [summary, setSummary] = useState(null); // { encrypted, anonymous_label, available }
  const [privacy, setPrivacy] = useState(null); // active thread: { psychologist_id, identity_shared, identity_locked, ... }
  const [askShare, setAskShare] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [chatKey, setChatKey] = useState(0);
  const menuRef = useRef(null);

  const load = useCallback(() => {
    fetch(`${API_URL}/residents/me/inquiries`, { headers: authHeader() })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (ok && Array.isArray(data)) { setThreads(data); setError(''); }
        else setError(data?.error || 'Could not load your messages.');
      })
      .catch(() => setError('Could not load your messages.'))
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => {
    load();
    api('/residents/me/messages-privacy').then(setSummary).catch(() => {});
    const socket = io(API_URL);
    socket.emit('join-user-channel', { token: localStorage.getItem('openup_token') });
    socket.on('inquiry-updated', load);
    socket.on('booking-updated', load);
    return () => socket.disconnect();
  }, [load]);

  // Privacy state of the open conversation.
  useEffect(() => {
    if (!activeId) return undefined;
    let alive = true;
    api(`/inquiries/${activeId}/privacy`)
      .then((p) => { if (alive) setPrivacy({ ...p, psychologist_id: activeId }); })
      .catch(() => {});
    return () => { alive = false; };
  }, [activeId]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const close = (e) => { if (!menuRef.current?.contains(e.target)) setMenuOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen]);

  const visible = useMemo(() => threads.filter((t) => {
    if (!search) return true;
    return `${t.psychologist_name} ${t.last_message || ''}`.toLowerCase().includes(search.toLowerCase());
  }), [threads, search]);

  const active = threads.find((t) => t.psychologist_id === activeId);
  const p = privacy?.psychologist_id === activeId ? privacy : null;
  const anonLabel = summary?.anonymous_label || p?.anonymous_label || 'Anonymous';

  const open = (psychologistId) => {
    setActiveId(psychologistId);
    setInCall(false);
    setMenuOpen(false);
    setSearchParams({ psychologist: String(psychologistId) }, { replace: true });
  };

  const back = () => {
    setActiveId(null);
    setInCall(false);
    setMenuOpen(false);
    setSearchParams({}, { replace: true });
    load();
  };

  const setIdentity = async (share) => {
    const r = await api(`/inquiries/${activeId}/identity`, { method: 'PUT', body: JSON.stringify({ share, accept_conditions: share }) });
    setPrivacy((prev) => ({ ...prev, identity_shared: r.identity_shared, identity_locked: r.identity_locked }));
    load();
  };

  const onToggle = () => {
    if (!p || p.identity_locked) return;
    if (!p.identity_shared) { setAskShare(true); return; }
    setConfirmDialog({
      title: 'Go back to anonymous?',
      message: `${active?.psychologist_name || 'This psychologist'} will see you as “${anonLabel}” from now on. They may still remember what they already saw.`,
      confirmLabel: 'Go anonymous',
      cancelLabel: 'Keep sharing',
      tone: 'neutral',
      successMessage: 'You are anonymous in this conversation again.',
      onConfirm: () => setIdentity(false),
    });
  };

  const deleteChat = () => {
    setMenuOpen(false);
    setConfirmDialog({
      title: 'Delete chat for you?',
      message: `This removes the conversation with ${active?.psychologist_name || 'this psychologist'} from your Messages. They keep their copy as part of their professional records, and if either of you writes again, new messages will appear here.`,
      confirmLabel: 'Delete for me',
      tone: 'destructive',
      successMessage: 'Chat deleted for you.',
      onConfirm: async () => {
        await api(`/inquiries/${activeId}/clear`, { method: 'POST', body: JSON.stringify({ confirm: true }) });
        setChatKey((k) => k + 1);
        back();
      },
    });
  };

  if (!user) return null;

  if (activeId) {
    return (
      <Layout>
        <button onClick={back} className="interactive-nav inline-flex items-center gap-1.5 text-sm text-brand-ink/60 mb-4">
          <IconArrowLeft size={15} /> Back to Messages
        </button>

        <div className="bg-brand-surface rounded-2xl shadow-sm overflow-hidden">
          {/* Conversation header */}
          <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-brand-ink/10">
            <div className="flex items-center gap-3 min-w-0">
              <Avatar photo={active?.profile_photo_url} name={active?.psychologist_name} />
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">{active?.psychologist_name || 'Psychologist'}</p>
                <p className="text-xs text-brand-ink/50 truncate">
                  {active?.call_schedule
                    ? `Confirmed session: ${new Date(active.call_schedule).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}`
                    : 'Private conversation · only you and this psychologist'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {active?.call_booking_id && (
                <button
                  onClick={() => {
                    setInCall((v) => {
                      const next = !v;
                      if (next) fetch(`${API_URL}/bookings/${active.call_booking_id}/start-call`, { method: 'POST', headers: authHeader() }).catch(() => {});
                      return next;
                    });
                  }}
                  className="interactive flex items-center gap-1.5 text-xs font-medium px-4 py-2 rounded-full text-white"
                  style={{ backgroundColor: '#2b4d3f' }}
                >
                  <IconPhone size={14} /> <span className="hidden sm:inline">{inCall ? 'End call' : 'Audio call'}</span>
                </button>
              )}
              <div className="relative" ref={menuRef}>
                <button type="button" onClick={() => setMenuOpen((v) => !v)} aria-label="Conversation options" aria-expanded={menuOpen} className="interactive rounded-full p-2 text-brand-ink/50 hover:bg-brand-bg hover:text-brand-ink">
                  <IconDotsVertical size={18} />
                </button>
                {menuOpen && (
                  <div role="menu" className="absolute right-0 top-full mt-1 z-20 w-52 rounded-xl bg-brand-surface shadow-lg ring-1 ring-brand-ink/10 py-1">
                    <button type="button" role="menuitem" onClick={deleteChat} disabled={p && !p.available} className="w-full flex items-center gap-2 px-3 py-2 text-sm text-red-600 hover:bg-red-50 disabled:opacity-40">
                      <IconTrash size={15} /> Delete chat for you
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Privacy: identity toggle + encryption */}
          <div className="px-4 sm:px-5 py-3 border-b border-brand-ink/10 bg-brand-bg/50">
            <div className="flex items-center gap-3">
              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${p?.identity_shared ? 'bg-emerald-50 text-emerald-700' : 'bg-brand-ink/5 text-brand-ink/60'}`}>
                {p?.identity_shared ? <IconUserCheck size={18} /> : <IconMask size={18} />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">Share my identity</p>
                <p className="text-xs text-brand-ink/55">
                  {!p ? 'Checking your privacy setting…'
                    : p.identity_locked ? 'You have a booked session, so this psychologist sees your name for your care.'
                      : p.identity_shared ? 'This psychologist sees your name and barangay.'
                        : <>This psychologist sees you as <span className="font-semibold text-brand-ink/75">{anonLabel}</span>.</>}
                </p>
              </div>
              <Switch
                checked={Boolean(p?.identity_shared)} disabled={!p || p.identity_locked || !p.available}
                onChange={onToggle} label="Share my identity with this psychologist"
              />
            </div>
            {p && !p.available && <p className="mt-2 text-[11px] text-amber-700">Anonymous mode isn’t available yet, so this psychologist can currently see your name.</p>}
          </div>

          {inCall && active?.call_booking_id && (
            <div className="p-4 border-b border-brand-ink/10">
              <CounselingSession bookingId={active.call_booking_id} name={user.name} role={user.role} />
            </div>
          )}

          <InquiryChatPanel
            key={`${activeId}-${chatKey}`}
            myRole="resident"
            residentId={user.user_id}
            psychologistId={activeId}
            otherName={active?.psychologist_name}
            onActivity={load}
            className="h-[58vh] min-h-[22rem]"
          />
        </div>

        <div className="mt-3 flex flex-col sm:flex-row items-center justify-center gap-x-4 gap-y-1 text-[11px] text-brand-ink/45 text-center">
          {(p?.encrypted ?? summary?.encrypted) && <span className="inline-flex items-center gap-1"><IconLock size={12} /> Messages are encrypted on OpenUp’s servers</span>}
          <span>Not for emergencies. In crisis? Call <a href="tel:1553" className="underline underline-offset-2">NCMH 1553</a> or use the AI Crisis Companion.</span>
        </div>

        {askShare && (
          <IdentityConsentModal
            psychologistName={active?.psychologist_name}
            anonymousLabel={anonLabel}
            onClose={() => setAskShare(false)}
            onConfirm={async () => {
              await setIdentity(true);
              setAskShare(false);
              showToast(`Your identity is now shared with ${active?.psychologist_name || 'this psychologist'}.`);
            }}
          />
        )}
        <ConfirmDialog dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="mb-1">
        <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
          <IconMessageCircle2 size={22} className="text-brand-primary" /> Messages
        </h1>
        <p className="text-brand-ink/60 text-sm">
          Your private conversations with psychologists.
        </p>
      </div>

      {/* How your messages are protected */}
      <div className="mt-5 rounded-2xl bg-brand-surface shadow-sm p-4 flex flex-col sm:flex-row gap-3 sm:gap-6">
        <div className="flex items-start gap-3 flex-1">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-ink/5 text-brand-ink/60"><IconMask size={18} /></span>
          <div>
            {summary?.available === false ? (
              <>
                <p className="text-sm font-medium">Anonymous mode coming soon</p>
                <p className="text-xs text-brand-ink/55">For now, psychologists you message can see your name.</p>
              </>
            ) : (
              <>
                <p className="text-sm font-medium">Anonymous by default</p>
                <p className="text-xs text-brand-ink/55">Psychologists see you as <span className="font-semibold text-brand-ink/75">{anonLabel}</span> unless you choose to share your identity in a conversation.</p>
              </>
            )}
          </div>
        </div>
        <div className="flex items-start gap-3 flex-1">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700"><IconShieldLock size={18} /></span>
          <div>
            <p className="text-sm font-medium">Private &amp; confidential</p>
            <p className="text-xs text-brand-ink/55">
              {summary?.encrypted ? 'Messages are encrypted on our servers. ' : ''}Only you and the psychologist can read a conversation, and you can delete a chat for yourself anytime.
            </p>
          </div>
        </div>
      </div>

      <div className="relative mt-5 mb-5">
        <IconSearch size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-brand-ink/40" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search messages..."
          aria-label="Search messages"
          className="w-full border border-brand-ink/15 rounded-full pl-10 pr-10 py-2.5 text-sm bg-brand-surface"
        />
        {search && (
          <button onClick={() => setSearch('')} aria-label="Clear search" className="interactive absolute right-4 top-1/2 -translate-y-1/2 text-brand-ink/40 hover:text-brand-ink/70">
            <IconX size={15} />
          </button>
        )}
      </div>

      <div className="bg-brand-surface rounded-2xl shadow-sm p-3">
        {!loaded && <p className="text-sm text-brand-ink/50 p-3">Loading your messages…</p>}
        {error && <p className="text-sm text-red-600 p-3">{error}</p>}
        {loaded && !error && threads.length === 0 && (
          <div className="text-center px-4 py-10">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-primary/10 text-brand-primary"><IconMessageCircle2 size={22} /></span>
            <p className="mt-3 text-sm font-medium">No messages yet</p>
            <p className="mt-1 text-sm text-brand-ink/55">
              You can ask any psychologist a question, anonymously and with no booking needed, from{' '}
              <Link to="/booking" className="text-brand-primary underline underline-offset-2">Book Counseling</Link>.
            </p>
          </div>
        )}
        {loaded && threads.length > 0 && visible.length === 0 && (
          <p className="text-sm text-brand-ink/50 p-3">No messages match this search.</p>
        )}
        <div className="flex flex-col gap-2">
          {visible.map((t) => {
            const unread = t.unread_count > 0;
            return (
              <button
                key={t.psychologist_id}
                onClick={() => open(t.psychologist_id)}
                className={`interactive-card flex items-center gap-4 rounded-xl p-4 text-left border-l-4 ${
                  unread ? 'border-brand-primary bg-brand-primary/5' : 'border-transparent hover:bg-brand-ink/5'
                }`}
              >
                <Avatar photo={t.profile_photo_url} name={t.psychologist_name} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className={`text-sm truncate ${unread ? 'font-bold' : 'font-semibold'}`}>{t.psychologist_name}</p>
                    {t.privacy_available !== false && <IdentityBadge shared={t.identity_shared} locked={t.identity_locked} />}
                    {unread && (
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-brand-primary/15 text-brand-primary">
                        {t.unread_count} new
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-brand-ink/50 truncate mt-0.5">
                    {t.last_sender_role === 'resident' && 'You: '}{t.last_message}
                  </p>
                </div>
                <p className="text-xs text-brand-ink/40 whitespace-nowrap">{formatListTime(t.last_message_at)}</p>
                <IconChevronRight size={16} className="text-brand-ink/30 shrink-0" />
              </button>
            );
          })}
        </div>
      </div>
    </Layout>
  );
}

export default Messages;
