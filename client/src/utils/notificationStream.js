import { io } from 'socket.io-client';
import { useEffect, useState } from 'react';
import { API_URL, authHeader } from '../config';

// One shared real-time connection for notifications. The server pushes
// 'notification:new' and 'notifications:changed' (new unread count) to the
// signed-in user's own room; every bell, sidebar badge and the Notifications
// page listen here, so they stay in sync without refreshing. A 60-second poll
// is the fallback if the connection drops.
const listeners = new Set();
let socket = null;
let unread = 0;
let pollTimer = null;

function broadcast(event) {
  for (const fn of listeners) fn(event);
}

export async function refreshUnread() {
  if (!localStorage.getItem('openup_token')) return;
  try {
    const res = await fetch(`${API_URL}/notifications/unread-count`, { headers: authHeader() });
    if (!res.ok) return;
    const { unread: n } = await res.json();
    unread = n;
    broadcast({ type: 'count', unread });
  } catch { /* offline: keep the last count */ }
}

function connect() {
  const token = localStorage.getItem('openup_token');
  if (!token || socket) return;
  socket = io(API_URL);
  socket.on('connect', () => socket.emit('join-user-channel', { token }));
  socket.on('notification:new', (n) => broadcast({ type: 'new', notification: n }));
  socket.on('notifications:changed', ({ unread: n }) => { unread = n; broadcast({ type: 'count', unread }); });
  pollTimer = setInterval(refreshUnread, 60000);
  refreshUnread();
}

function disconnect() {
  if (socket) socket.disconnect();
  socket = null;
  clearInterval(pollTimer);
  pollTimer = null;
}

export function subscribeNotifications(fn) {
  listeners.add(fn);
  connect();
  return () => {
    listeners.delete(fn);
    if (listeners.size === 0) disconnect();
  };
}

// Tell every listener in this tab that something changed locally (e.g. marked read).
export function notifyLocalChange() {
  refreshUnread();
  broadcast({ type: 'local' });
}

// Unread count for badges.
export function useUnreadCount() {
  const [count, setCount] = useState(unread);
  useEffect(() => subscribeNotifications((e) => {
    if (e.type === 'count') setCount(e.unread);
  }), []);
  return count;
}

// Signing out: tell the server at once (Online -> Offline without waiting).
export function leaveNotificationStream() {
  try { socket?.emit('leave-user-channel'); } catch { /* not connected */ }
}
