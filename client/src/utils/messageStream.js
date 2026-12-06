import { io } from 'socket.io-client';
import { useEffect, useRef, useState } from 'react';
import { API_URL, authHeader, getStoredUser } from '../config';

// One shared real-time connection for Messages (resident) and Resident
// Inquiries (psychologist). The server sends 'inquiry-updated' to the user's
// own room whenever a message arrives, is read, or a conversation changes, on
// every device they're signed in on. Lists and the sidebar badge listen here.
//
// The user room is re-joined on EVERY connect, so after a dropped connection
// (Wi-Fi blip, server restart) updates keep coming, and listeners get a
// 'resync' event to fetch anything missed while offline. A 60-second poll is
// the last-resort fallback.
const listeners = new Set();
let socket = null;
let pollTimer = null;
let unread = 0;
let connectedOnce = false;

function broadcast(event) {
  for (const fn of listeners) fn(event);
}

function unreadUrl() {
  const role = getStoredUser()?.role;
  if (role === 'psychologist') return `${API_URL}/psychologists/me/inquiries/unread-count`;
  if (role === 'resident') return `${API_URL}/residents/me/inquiries/unread-count`;
  return null;
}

export async function refreshMessageUnread() {
  const url = unreadUrl();
  if (!url || !localStorage.getItem('openup_token')) return;
  try {
    const res = await fetch(url, { headers: authHeader() });
    if (!res.ok) return;
    const data = await res.json();
    unread = data.unread_messages || 0;
    broadcast({ type: 'count', unread });
  } catch { /* offline: keep the last count */ }
}

function connect() {
  const token = localStorage.getItem('openup_token');
  if (!token || socket) return;
  socket = io(API_URL);
  socket.on('connect', () => {
    socket.emit('join-user-channel', { token });
    if (connectedOnce) broadcast({ type: 'resync' });
    connectedOnce = true;
    refreshMessageUnread();
  });
  socket.on('inquiry-updated', (payload) => { broadcast({ type: 'inquiry', payload }); refreshMessageUnread(); });
  socket.on('booking-updated', (payload) => broadcast({ type: 'booking', payload }));
  // A psychologist signed in / out (Book Counseling's Online badge).
  socket.on('psychologist-presence', (payload) => broadcast({ type: 'presence', payload }));
  // A barangay's hotlines changed (approved / deactivated): dashboards refresh.
  socket.on('emergency-contacts-updated', (payload) => broadcast({ type: 'contacts', payload }));
  // AI Companion help requests (new one for a psychologist; status for a resident).
  socket.on('assistance-request', (payload) => broadcast({ type: 'assist-new', payload }));
  socket.on('assistance-request-updated', (payload) => broadcast({ type: 'assist-updated', payload }));
  pollTimer = setInterval(refreshMessageUnread, 60000);
  refreshMessageUnread();
}

function disconnect() {
  if (socket) socket.disconnect();
  socket = null;
  connectedOnce = false;
  clearInterval(pollTimer);
  pollTimer = null;
}

export function subscribeMessages(fn) {
  listeners.add(fn);
  connect();
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0) disconnect();
  };
}

// Total unread messages, for the sidebar badge.
export function useMessageUnread() {
  const [count, setCount] = useState(unread);
  useEffect(() => subscribeMessages((e) => { if (e.type === 'count') setCount(e.unread); }), []);
  return count;
}

// Run `fn` when any conversation changes (new message, read, booking change)
// or after reconnecting.
export function useMessageEvents(fn) {
  const ref = useRef(fn);
  useEffect(() => { ref.current = fn; }, [fn]);
  useEffect(() => subscribeMessages((e) => { if (e.type !== 'count') ref.current?.(e); }), []);
}

// Signing out: tell the server at once (Online -> Offline without waiting).
export function leaveMessageStream() {
  try { socket?.emit('leave-user-channel'); } catch { /* not connected */ }
}
