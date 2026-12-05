import { leaveMessageStream } from './messageStream';
import { leaveNotificationStream } from './notificationStream';

// The one sign-out used everywhere (the header's account menu). Marks the
// user offline on the server straight away, then clears this device's session.
export function signOut(navigate) {
  leaveMessageStream();
  leaveNotificationStream();
  for (const k of ['openup_token', 'openup_user', 'openup_consent_ok']) {
    try { localStorage.removeItem(k); } catch { /* storage off */ }
  }
  try { window.dispatchEvent(new Event('openup-signout')); } catch { /* */ } // ends any active call
  navigate('/', { state: { authMode: 'login' } });
}
