// Mirrors the server's own merge logic (GET /psychologists/:id/availability):
// a date with any override row ignores the weekly pattern entirely -- either
// it's a day off (is_closed), or its own custom window list. Otherwise the
// weekly recurring pattern for that weekday applies. Replicated client-side so
// the Week/Day views can shade working vs. non-working hours without an extra
// round trip per visible date.
export function availableHoursForDate(dateStr, weeklyWindows, dateOverridesByDate) {
  const overrides = dateOverridesByDate[dateStr];
  let windows;
  if (overrides) {
    windows = overrides[0].is_closed ? [] : overrides;
  } else {
    const dow = new Date(`${dateStr}T00:00:00`).getDay();
    windows = weeklyWindows.filter((w) => w.day_of_week === dow);
  }
  const hours = new Set();
  windows.forEach((w) => {
    // Any hour row the window touches is shaded (a 1:30-5:00 window shades 1 PM-4 PM).
    const [sh, sm] = w.start_time.split(':').map(Number);
    const [eh, em] = w.end_time.split(':').map(Number);
    const startMin = sh * 60 + sm;
    const endMin = eh * 60 + em;
    for (let h = Math.floor(startMin / 60); h * 60 < endMin; h++) hours.add(h);
  });
  return hours;
}

export function groupOverridesByDate(overrides) {
  const byDate = {};
  overrides.forEach((o) => { (byDate[o.date] ||= []).push(o); });
  return byDate;
}
