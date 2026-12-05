import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { io } from 'socket.io-client';
import { IconPhoneCall, IconX } from '@tabler/icons-react';
import { API_URL } from '../config';

// Incoming 1:1 session call. Mounted in both the resident Layout and the
// PsychologistLayout, so whoever is not yet in the call sees this pop-up on any
// page, in real time (socket.io 'call-started', sent when the other person joins
// the room first -- see POST /bookings/:id/start-call).
function CallNotificationBanner() {
  const [incomingCall, setIncomingCall] = useState(null);
  const { pathname } = useLocation();

  useEffect(() => {
    const token = localStorage.getItem('openup_token');
    if (!token) return undefined;

    const socket = io(API_URL);
    // On every (re)connect, so call alerts and online presence survive a network blip.
    socket.on('connect', () => socket.emit('join-user-channel', { token }));
    socket.on('call-started', ({ booking_id: bookingId, caller_name: callerName, caller_role: callerRole, psychologist_name: psychName }) => {
      setIncomingCall({ bookingId, name: callerName || psychName || 'Your psychologist', role: callerRole || 'psychologist' });
    });

    return () => socket.disconnect();
  }, []);

  // Already on that session's page: nothing to announce.
  if (!incomingCall || pathname === `/session/${incomingCall.bookingId}`) return null;

  return (
    <div role="alert" className="fixed top-4 right-4 z-[60] w-[calc(100%-2rem)] max-w-sm rounded-2xl bg-brand-primary text-white shadow-xl p-4">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 animate-pulse"><IconPhoneCall size={20} /></span>
        <div className="min-w-0 flex-1">
          <p className="font-medium text-sm">{incomingCall.name} is in your session call</p>
          <p className="text-xs text-white/75 mt-0.5">{incomingCall.role === 'resident' ? 'Your client is waiting for you.' : 'Join whenever you’re ready.'}</p>
          <div className="flex gap-2 mt-3">
            <Link
              to={`/session/${incomingCall.bookingId}`}
              onClick={() => setIncomingCall(null)}
              className="text-xs font-semibold bg-white text-brand-primary px-4 py-1.5 rounded-full hover:bg-white/90"
            >
              Join call
            </Link>
            <button type="button" onClick={() => setIncomingCall(null)} className="text-xs text-white/75 hover:text-white px-2">Dismiss</button>
          </div>
        </div>
        <button type="button" onClick={() => setIncomingCall(null)} aria-label="Dismiss" className="text-white/60 hover:text-white"><IconX size={16} /></button>
      </div>
    </div>
  );
}

export default CallNotificationBanner;
