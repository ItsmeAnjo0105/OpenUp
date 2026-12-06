import { useEffect, useState } from 'react';
import { API_URL } from '../config';

// Scheduling rules from the server. Demo scheduling (DEMO_SCHEDULING on the
// server) allows 15-minute windows and bookings a few minutes ahead; the
// defaults below are the normal rules until the server answers.
const DEFAULTS = { demo: false, session_minutes: 60, buffer_minutes: 15, min_window_minutes: 60, booking_lead_minutes: 30, same_day_payment_minutes: 30 };
let cached = null;
let pending = null;

export function getSchedulingConfig() { return cached || DEFAULTS; }

export function loadSchedulingConfig() {
  if (cached) return Promise.resolve(cached);
  if (!pending) {
    pending = fetch(`${API_URL}/scheduling/config`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { cached = d && typeof d.min_window_minutes === 'number' ? { ...DEFAULTS, ...d } : DEFAULTS; return cached; })
      .catch(() => { pending = null; return DEFAULTS; });
  }
  return pending;
}

export function useSchedulingConfig() {
  const [cfg, setCfg] = useState(getSchedulingConfig);
  useEffect(() => { let on = true; loadSchedulingConfig().then((c) => { if (on) setCfg(c); }); return () => { on = false; }; }, []);
  return cfg;
}

// "15 minutes" / "1 hour" / "30 minutes"
export const minutesLabel = (m) => (m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} minutes`);
