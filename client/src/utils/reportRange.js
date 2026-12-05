// Reporting periods for Export Report, in Philippine time (Asia/Manila).
// A range is { key, from, to, label } with from/to as 'YYYY-MM-DD' (inclusive),
// or from = to = null for "All records".

export const RANGE_PRESETS = [
  { key: 'week', label: 'This Week' },
  { key: 'month', label: 'This Month' },
  { key: 'quarter', label: 'This Quarter' },
  { key: 'year', label: 'This Year' },
  { key: 'custom', label: 'Custom Date Range' },
  { key: 'all', label: 'All Records' },
];

const pad = (n) => String(n).padStart(2, '0');
export const phToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
const ymd = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
const isYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');

export function formatRangeLabel(from, to) {
  if (!from) return 'All records';
  const f = (d, o) => new Date(`${d}T12:00:00+08:00`).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', ...o });
  if (from === to) return f(from, { month: 'long', day: 'numeric', year: 'numeric' });
  return `${f(from, { month: 'short', day: 'numeric', year: 'numeric' })} – ${f(to, { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

// Returns { range } or { error }.
export function computeRange(key, custom = {}) {
  const today = phToday();
  const [y, m, d] = today.split('-').map(Number);
  let from; let to;
  if (key === 'all') return { range: { key, from: null, to: null, label: 'All records' } };
  if (key === 'week') {
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
    const back = (dow + 6) % 7; // weeks start on Monday
    from = ymd(y, m, d - back); to = ymd(y, m, d - back + 6);
  } else if (key === 'month') {
    from = ymd(y, m, 1); to = ymd(y, m + 1, 0);
  } else if (key === 'quarter') {
    const q = Math.floor((m - 1) / 3);
    from = ymd(y, q * 3 + 1, 1); to = ymd(y, q * 3 + 4, 0);
  } else if (key === 'year') {
    from = `${y}-01-01`; to = `${y}-12-31`;
  } else if (key === 'custom') {
    if (!isYmd(custom.from) || !isYmd(custom.to)) return { error: 'Choose a start date and an end date.' };
    if (custom.to < custom.from) return { error: 'The end date cannot be earlier than the start date.' };
    from = custom.from; to = custom.to;
  } else return { error: 'Choose a reporting period.' };
  return { range: { key, from, to, label: formatRangeLabel(from, to) } };
}

// Is this database timestamp (ISO) inside the range, by its Philippine date?
export function inRange(ts, range) {
  if (!range || !range.from) return true;
  if (!ts) return false;
  const day = new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  return day >= range.from && day <= range.to;
}
