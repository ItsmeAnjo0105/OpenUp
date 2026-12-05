import { useEffect, useRef, useState } from 'react';
import { IconPhoneCall, IconPhoneOff, IconUsersGroup, IconLoader2 } from '@tabler/icons-react';
import { API_URL, authHeader } from '../config';
import { useCall, useCallEvents } from './callContext';

// Incoming call (1:1 session or group session), on any page, in real time.
// Join accepts and enters the call; Decline tells the caller. The pop-up goes
// away by itself when the ring times out, is answered on another device, or
// the caller hangs up. One pop-up per ring (no duplicates).
const fmtWhen = (iso) => (iso ? new Date(iso).toLocaleString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');

// A soft two-tone ring, repeated while the pop-up is open.
function useRingtone(active) {
  useEffect(() => {
    if (!active) return undefined;
    let ctx;
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return undefined; }
    const beep = () => {
      try {
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        [0, 0.25].forEach((offset, i) => {
          const o = ctx.createOscillator(); const g = ctx.createGain();
          o.type = 'sine'; o.frequency.value = i ? 660 : 880;
          g.gain.setValueAtTime(0.0001, ctx.currentTime + offset);
          g.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + offset + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + offset + 0.22);
          o.connect(g).connect(ctx.destination); o.start(ctx.currentTime + offset); o.stop(ctx.currentTime + offset + 0.24);
        });
      } catch { /* audio blocked until the user interacts */ }
    };
    beep();
    const id = setInterval(beep, 2000);
    return () => { clearInterval(id); try { ctx.close(); } catch { /* */ } };
  }, [active]);
}

function IncomingCallPopup() {
  const { call, startBookingCall, joinGroupCall } = useCall();
  const [rings, setRings] = useState([]); // newest last
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const seen = useRef(new Set());

  const add = (r) => setRings((prev) => (prev.some((x) => x.ring_id === r.ring_id) ? prev : [...prev, r]));
  const drop = (id) => setRings((prev) => prev.filter((x) => x.ring_id !== id));

  useEffect(() => {
    fetch(`${API_URL}/calls/rings/mine`, { headers: authHeader() })
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => Array.isArray(list) && list.forEach(add))
      .catch(() => {});
  }, []);
  useCallEvents((e) => {
    if (e.type === 'ringing') { if (!seen.current.has(e.ring.ring_id)) { seen.current.add(e.ring.ring_id); add(e.ring); } }
    if (e.type === 'ring-ended') drop(e.ring.ring_id);
  });

  // Hide rings for the call I'm already in, and ones that have expired.
  const visible = rings.filter((r) => new Date(r.expires_at).getTime() > now && !(call && call.phase !== 'ended' && call.kind === r.kind && Number(call.refId) === Number(r.ref_id)));
  const ring = visible[visible.length - 1];
  useEffect(() => {
    if (!rings.length) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [rings.length]);
  useRingtone(Boolean(ring));

  if (!ring) return null;

  const respond = async (accept) => {
    setBusy(accept ? 'join' : 'decline'); setError('');
    try {
      const path = ring.kind === 'group' ? `/group-sessions/${ring.ref_id}/respond` : `/calls/rings/${ring.ring_id}/respond`;
      await fetch(`${API_URL}${path}`, { method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ accept }) });
      drop(ring.ring_id);
      if (accept) {
        if (ring.kind === 'group') await joinGroupCall(ring.ref_id);
        else await startBookingCall(ring.ref_id);
      }
    } catch (e) {
      setError(e.message || 'Could not join the call.');
    } finally { setBusy(null); }
  };

  const initials = (ring.caller_name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const secondsLeft = Math.max(0, Math.round((new Date(ring.expires_at).getTime() - now) / 1000));

  return (
    <div role="alertdialog" aria-live="assertive" aria-labelledby="incoming-title"
      className="fixed top-4 left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 sm:right-4 z-[90] w-[calc(100%-2rem)] max-w-sm rounded-3xl bg-[#1c2420] text-white shadow-2xl p-5">
      <div className="flex items-center gap-3">
        <span className="relative shrink-0">
          <span className="absolute inset-0 rounded-full bg-emerald-400/40 animate-ping" />
          {ring.caller_photo
            ? <img src={ring.caller_photo} alt="" className="relative w-14 h-14 rounded-full object-cover ring-2 ring-emerald-400" />
            : <span className="relative w-14 h-14 rounded-full bg-emerald-600 flex items-center justify-center text-lg font-semibold ring-2 ring-emerald-400">{ring.kind === 'group' ? <IconUsersGroup size={24} /> : initials}</span>}
        </span>
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wide text-emerald-300 font-semibold">{ring.kind === 'group' ? 'Group session starting' : 'Incoming audio call'}</p>
          <p id="incoming-title" className="font-semibold text-lg leading-tight truncate">{ring.caller_name}</p>
          <p className="text-xs text-white/65 truncate">{ring.kind === 'group' ? `“${ring.title}”` : ring.title}{ring.schedule ? ` · ${fmtWhen(ring.schedule)}` : ''}</p>
        </div>
      </div>
      {error && <p role="alert" className="mt-3 text-xs bg-red-500/20 text-red-100 rounded-lg px-3 py-2">{error}</p>}
      <div className="grid grid-cols-2 gap-2 mt-4">
        <button type="button" onClick={() => respond(false)} disabled={Boolean(busy)} className="inline-flex items-center justify-center gap-1.5 rounded-full bg-red-600 hover:bg-red-700 py-2.5 text-sm font-semibold disabled:opacity-60">
          {busy === 'decline' ? <IconLoader2 size={16} className="animate-spin" /> : <IconPhoneOff size={16} />} Decline
        </button>
        <button type="button" onClick={() => respond(true)} disabled={Boolean(busy)} className="inline-flex items-center justify-center gap-1.5 rounded-full bg-emerald-500 hover:bg-emerald-600 py-2.5 text-sm font-semibold disabled:opacity-60">
          {busy === 'join' ? <IconLoader2 size={16} className="animate-spin" /> : <IconPhoneCall size={16} />} {ring.kind === 'group' ? 'Join Session' : 'Join Call'}
        </button>
      </div>
      <p className="text-[11px] text-white/45 text-center mt-2">Ringing · {secondsLeft}s</p>
    </div>
  );
}

export default IncomingCallPopup;
