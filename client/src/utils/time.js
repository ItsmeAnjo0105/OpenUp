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
