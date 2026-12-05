// Displays a 24-hour "HH:MM" (or "HH:MM:SS") string as 12-hour with AM/PM.
// The underlying value stays 24-hour everywhere (form state, API payloads,
// Booking.schedule) -- this only changes what's shown on screen.
export function formatHour12(time) {
  const [hStr, mStr] = time.split(':');
  const h = Number(hStr);
  const period = h < 12 ? 'AM' : 'PM';
  const displayHour = h % 12 === 0 ? 12 : h % 12;
  return `${displayHour}:${mStr} ${period}`;
}

// "HH:MM[:SS]" <-> minutes since midnight. Availability uses quarter-hour steps
// and one-hour sessions (see computeMonthAvailability on the server).
export const SESSION_MINUTES = 60;
export function timeToMinutes(time) {
  const [h, m] = String(time || '').split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}
export function minutesToTime(mins) {
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

// A one-hour session shown as its real range, e.g. '13:30' -> '1:30 PM – 2:30 PM'.
export function formatSlotRange(start) {
  const s = timeToMinutes(start);
  if (s === null) return start;
  return `${formatHour12(start)} – ${formatHour12(minutesToTime((s + SESSION_MINUTES) % 1440))}`;
}

// Compact one-hour slot: '09:00' -> '9:00–10:00 AM', '11:00' -> '11:00 AM–12:00 PM'.
export function formatSlotCompact(start) {
  const s = timeToMinutes(start);
  if (s === null) return start;
  const [a, ap] = formatHour12(start).split(' ');
  const [b, bp] = formatHour12(minutesToTime((s + SESSION_MINUTES) % 1440)).split(' ');
  return ap === bp ? `${a}–${b} ${bp}` : `${a} ${ap}–${b} ${bp}`;
}

// Every session is followed by a 15-minute break (enforced by the server too),
// so start times inside a window run every 1 h 15 min: 9:00, 10:15, 11:30 ...
export const BUFFER_MINUTES = 15;
// Joins back-to-back or overlapping windows of one day into continuous blocks
// (9-10 + 10-11 -> 9-11), as the server does before working out start times.
export function mergeWindows(windows) {
  return windows
    .map((w) => ({ s: timeToMinutes(String(w.start_time).slice(0, 5)), e: timeToMinutes(String(w.end_time).slice(0, 5)) }))
    .filter((w) => w.s !== null && w.e !== null)
    .map((w) => ({ s: w.s, e: w.e === 1439 ? 1440 : w.e }))
    .sort((a, b) => a.s - b.s)
    .reduce((acc, w) => { const last = acc[acc.length - 1]; if (last && w.s <= last.e) last.e = Math.max(last.e, w.e); else acc.push({ ...w }); return acc; }, [])
    .map((w) => ({ start_time: minutesToTime(w.s), end_time: w.e === 1440 ? '23:59' : minutesToTime(w.e) }));
}
export function windowStartTimes(startTime, endTime) {
  const s = timeToMinutes(String(startTime).slice(0, 5));
  let e = timeToMinutes(String(endTime).slice(0, 5));
  if (s === null || e === null) return [];
  if (e === 1439) e = 1440;
  const out = [];
  for (let t = s; t + SESSION_MINUTES <= e; t += SESSION_MINUTES + BUFFER_MINUTES) out.push(minutesToTime(t));
  return out;
}
