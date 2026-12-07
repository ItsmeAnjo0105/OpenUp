import { useEffect, useState } from 'react';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';
import ConfirmDialog from './ConfirmDialog';
import { formatHour12, timeToMinutes, minutesToTime } from '../utils/time';
import { useSchedulingConfig, minutesLabel } from '../utils/schedulingConfig';
import TimePicker from './TimePicker';

const MONTH_LABELS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const DAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
function pad(n) {
  return String(n).padStart(2, '0');
}

// A real month calendar (actual dates, not weekdays) for setting one-off hours
// on a specific day -- distinct from the weekly recurring pattern above it.
// Any override on a date makes the weekly pattern irrelevant for that date
// (see db/psychologist_date_overrides.sql and the merge logic server-side).
const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function DateOverrideCalendar({ weeklyWindows, onRemoveWeeklyWindow, onWeeklyChanged }) {
  const today = new Date();
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const [overrides, setOverrides] = useState([]);
  const [error, setError] = useState('');
  const [selectedDate, setSelectedDate] = useState(null);
  const [form, setForm] = useState({ start_time: '09:00', end_time: '17:00' });
  const [formError, setFormError] = useState('');
  const [applyDays, setApplyDays] = useState([1, 2, 3, 4, 5]); // Mon-Fri
  const [applyMsg, setApplyMsg] = useState('');
  const [confirmDialog, setConfirmDialog] = useState(null);
  const { min_window_minutes: minWindow } = useSchedulingConfig();

  const monthStr = `${viewYear}-${pad(viewMonth + 1)}`;

  const load = () => {
    fetch(`${API_URL}/psychologists/me/date-overrides?month=${monthStr}`, { headers: authHeader() })
      .then((res) => res.json())
      .then((data) => { if (Array.isArray(data)) setOverrides(data); })
      .catch(() => setError('Could not load your date overrides.'));
  };

  useEffect(load, [monthStr]);

  const changeMonth = (delta) => {
    let m = viewMonth + delta;
    let y = viewYear;
    if (m < 0) { m = 11; y -= 1; }
    if (m > 11) { m = 0; y += 1; }
    setViewMonth(m);
    setViewYear(y);
    setSelectedDate(null);
  };

  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
  const todayStr = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;

  const cells = [];
  for (let i = 0; i < firstWeekday; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const overridesForDate = (dateStr) => overrides.filter((o) => o.date === dateStr);

  const defaultWindowsForDate = (dateStr) => {
    const dow = new Date(`${dateStr}T00:00:00`).getDay();
    return weeklyWindows.filter((w) => w.day_of_week === dow);
  };

  const dateInfo = (dateStr) => {
    const dateOverrides = overridesForDate(dateStr);
    if (dateOverrides.length > 0) {
      if (dateOverrides[0].is_closed) return { status: 'closed', windows: [] };
      return { status: 'custom', windows: dateOverrides };
    }
    const defaults = defaultWindowsForDate(dateStr);
    return defaults.length > 0 ? { status: 'default', windows: defaults } : { status: 'none', windows: [] };
  };

  const openModal = (dateStr) => {
    setSelectedDate(dateStr);
    setFormError('');
    setApplyMsg('');
    setApplyDays([1, 2, 3, 4, 5]);
    setForm({ start_time: '09:00', end_time: '17:00' });
  };

  // Copy this date's hours into the weekly default for the chosen weekdays.
  const applyToWeekdays = async (windows) => {
    setFormError(''); setApplyMsg('');
    try {
      const res = await fetch(`${API_URL}/psychologists/me/availability/weekly`, {
        method: 'PUT',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ days: applyDays, windows: windows.map((w) => ({ start_time: String(w.start_time).slice(0, 5), end_time: String(w.end_time).slice(0, 5) })) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setFormError(data.error || 'Could not update your weekly hours.'); return; }
      onWeeklyChanged?.(data);
      setApplyMsg(`Saved as your default hours for ${applyDays.length === 5 && [1, 2, 3, 4, 5].every((d) => applyDays.includes(d)) ? 'weekdays (Mon–Fri)' : applyDays.map((d) => DOW_SHORT[d]).join(', ')}.`);
    } catch {
      setFormError('Could not reach the server.');
    }
  };

  // Save hours for the date; overlapping custom hours are replaced by the
  // combined block (removed first, then the merged window is added).
  const saveHours = async (touching, start, end) => {
    setFormError('');
    try {
      for (const w of touching) {
        const r = await fetch(`${API_URL}/psychologists/me/date-overrides/${w.override_id}`, { method: 'DELETE', headers: authHeader() });
        if (!r.ok) { setFormError('Could not update the existing hours. Please try again.'); return { error: 'Could not update the existing hours.' }; }
        setOverrides((prev) => prev.filter((o) => o.override_id !== w.override_id));
      }
      const res = await fetch(`${API_URL}/psychologists/me/date-overrides`, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: selectedDate, start_time: start, end_time: end }),
      });
      const data = await res.json();
      if (!res.ok) { setFormError(data.error || 'Could not save these hours.'); return { error: data.error || 'Could not save these hours.' }; }
      setOverrides((prev) => [...prev, data]);
      return undefined;
    } catch {
      setFormError('Could not reach the server.');
      return { error: 'Could not reach the server.' };
    }
  };

  const markClosed = async () => {
    setFormError('');
    try {
      const res = await fetch(`${API_URL}/psychologists/me/date-overrides/close`, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: selectedDate }),
      });
      const data = await res.json();
      if (!res.ok) { setFormError(data.error || 'Could not close this date.'); return; }
      setOverrides((prev) => [...prev.filter((o) => o.date !== selectedDate), data]);
    } catch {
      setFormError('Could not reach the server.');
    }
  };

  const removeOverrideRow = async (overrideId) => {
    try {
      const res = await fetch(`${API_URL}/psychologists/me/date-overrides/${overrideId}`, {
        method: 'DELETE',
        headers: authHeader(),
      });
      if (res.ok) setOverrides((prev) => prev.filter((o) => o.override_id !== overrideId));
    } catch {
      // leave as-is
    }
  };

  const resetToDefault = async () => {
    try {
      const res = await fetch(`${API_URL}/psychologists/me/date-overrides?date=${selectedDate}`, {
        method: 'DELETE',
        headers: authHeader(),
      });
      if (res.ok) setOverrides((prev) => prev.filter((o) => o.date !== selectedDate));
    } catch {
      // leave as-is
    }
  };

  const modalInfo = selectedDate ? dateInfo(selectedDate) : null;

  // Short hours label for a day cell, e.g. "9–5 PM" or "9 AM–1 PM".
  const shortTime = (t) => { const [h, m] = String(t).slice(0, 5).split(':').map(Number); const h12 = h % 12 === 0 ? 12 : h % 12; return { txt: m ? `${h12}:${String(m).padStart(2, '0')}` : String(h12), ap: h < 12 ? 'AM' : 'PM' }; };
  const hoursLabel = (windows) => {
    if (!windows.length) return '';
    const s0 = windows.reduce((a, w) => (String(w.start_time) < a ? String(w.start_time) : a), '99:99');
    const e0 = windows.reduce((a, w) => (String(w.end_time) > a ? String(w.end_time) : a), '00:00');
    const a = shortTime(s0); const b = shortTime(e0);
    return `${a.txt}${a.ap === b.ap ? '' : ` ${a.ap}`}–${b.txt} ${b.ap}${windows.length > 1 ? ' +' : ''}`;
  };
  // This month at a glance (upcoming days only).
  const monthDays = cells.filter((d) => d !== null).map((d) => `${viewYear}-${pad(viewMonth + 1)}-${pad(d)}`).filter((ds) => ds >= todayStr);
  const glance = monthDays.reduce((acc, ds) => { acc[dateInfo(ds).status] += 1; return acc; }, { default: 0, custom: 0, closed: 0, none: 0 });
  const changed = monthDays.filter((ds) => ['custom', 'closed'].includes(dateInfo(ds).status));
  const niceDate = (ds) => new Date(`${ds}T00:00:00`).toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' });
  const selectedWeekday = selectedDate
    ? new Date(`${selectedDate}T00:00:00`).toLocaleDateString('en-PH', { weekday: 'long' })
    : '';

  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
      <h2 className="font-medium mb-1">Specific dates</h2>
      <p className="text-xs text-brand-ink/50 mb-4">
        Pick a date to set one-off hours or take that day off -- overrides your weekly default just for that date.
      </p>

      {error && <p className="text-sm text-red-600 mb-3">{error}</p>}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
      <div className="min-w-0">
      <div className="flex items-center justify-between mb-3">
        <button type="button" onClick={() => changeMonth(-1)} aria-label="Previous month" className="w-8 h-8 rounded-full hover:bg-brand-ink/5 text-brand-ink/60">‹</button>
        <p className="font-display font-semibold">{MONTH_LABELS[viewMonth]} {viewYear}</p>
        <button type="button" onClick={() => changeMonth(1)} aria-label="Next month" className="w-8 h-8 rounded-full hover:bg-brand-ink/5 text-brand-ink/60">›</button>
      </div>

      <div className="grid grid-cols-7 gap-1 sm:gap-1.5 text-center">
        {DAY_LABELS.map((d) => (
          <div key={d} className="text-[11px] font-medium text-brand-ink/40 py-1">{d}</div>
        ))}
        {cells.map((d, i) => {
          if (d === null) return <div key={`blank-${i}`} />;
          const dateStr = `${viewYear}-${pad(viewMonth + 1)}-${pad(d)}`;
          const isPast = dateStr < todayStr;
          const info = isPast ? null : dateInfo(dateStr);

          let classes = 'h-12 sm:h-16 rounded-lg text-sm flex flex-col items-center justify-center gap-0.5 transition-colors relative px-0.5 ';
          if (isPast) classes += 'text-brand-ink/25 cursor-not-allowed';
          else if (info.status === 'custom') classes += 'bg-brand-primary/15 text-brand-primary hover:bg-brand-primary/25 cursor-pointer font-semibold ring-1 ring-brand-primary/40';
          else if (info.status === 'closed') classes += 'bg-red-50 text-red-400 hover:bg-red-100 cursor-pointer';
          else if (info.status === 'default') classes += 'bg-green-100 text-green-800 hover:bg-green-200 cursor-pointer font-medium';
          else classes += 'bg-brand-ink/5 text-brand-ink/30 hover:bg-brand-ink/10 cursor-pointer';

          return (
            <button type="button" key={dateStr} disabled={isPast} onClick={() => openModal(dateStr)} className={classes}
              aria-label={`${niceDate(dateStr)}${info ? `: ${info.status === 'closed' ? 'closed' : info.status === 'none' ? 'no hours' : hoursLabel(info.windows)}` : ''}`}>
              <span>{d}</span>
              {info && info.status !== 'none' && (
                <span className="hidden sm:block text-[10px] leading-tight font-normal opacity-80 truncate max-w-full">{info.status === 'closed' ? 'Closed' : hoursLabel(info.windows)}</span>
              )}
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-4 mt-3 text-[11px] text-brand-ink/50 flex-wrap">
        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-green-200" /> Default hours</span>
        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-brand-primary/25" /> Custom hours</span>
        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-red-100" /> Closed</span>
        <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm bg-brand-ink/10" /> No hours</span>
      </div>
      </div>

      {/* This month at a glance (fills the space beside the calendar) */}
      <aside className="rounded-2xl bg-brand-bg p-4 self-start" aria-label="This month at a glance">
        <p className="text-sm font-semibold">{MONTH_LABELS[viewMonth]} at a glance</p>
        <p className="text-[11px] text-brand-ink/50">Upcoming days only</p>
        <div className="grid grid-cols-3 gap-2 mt-3 text-center">
          <div className="rounded-xl bg-white px-2 py-2.5"><p className="font-display text-xl font-semibold text-green-700">{glance.default + glance.custom}</p><p className="text-[10px] text-brand-ink/55">Open days</p></div>
          <div className="rounded-xl bg-white px-2 py-2.5"><p className="font-display text-xl font-semibold text-brand-primary">{glance.custom}</p><p className="text-[10px] text-brand-ink/55">Custom hours</p></div>
          <div className="rounded-xl bg-white px-2 py-2.5"><p className="font-display text-xl font-semibold text-red-500">{glance.closed}</p><p className="text-[10px] text-brand-ink/55">Closed</p></div>
        </div>
        <p className="text-xs font-semibold text-brand-ink/70 mt-4 mb-1.5">Changed dates</p>
        {changed.length === 0 ? (
          <p className="text-xs text-brand-ink/50">None — every day uses your weekly hours. Tap a date to set one-off hours or close it.</p>
        ) : (
          <ul className="space-y-1 max-h-56 overflow-y-auto pr-1">
            {changed.map((ds) => {
              const info = dateInfo(ds);
              return (
                <li key={ds}>
                  <button type="button" onClick={() => openModal(ds)} className="w-full flex items-center justify-between gap-2 text-xs rounded-lg bg-white px-2.5 py-2 hover:ring-1 hover:ring-brand-primary/30 text-left">
                    <span className="font-medium">{niceDate(ds)}</span>
                    <span className={info.status === 'closed' ? 'text-red-500' : 'text-brand-primary font-medium'}>{info.status === 'closed' ? 'Closed' : hoursLabel(info.windows)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {glance.none > 0 && <p className="text-[11px] text-brand-ink/45 mt-3">{glance.none} upcoming day{glance.none === 1 ? ' has' : 's have'} no hours (your weekly hours don't cover that weekday).</p>}
      </aside>
      </div>

      {selectedDate && modalInfo && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center px-6" onClick={() => setSelectedDate(null)}>
          <div className="bg-brand-surface rounded-2xl shadow-sm p-6 max-w-md w-full max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-1">
              <p className="font-display text-lg font-semibold">
                {new Date(`${selectedDate}T00:00:00`).toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric' })}
              </p>
              <button onClick={() => setSelectedDate(null)} className="text-brand-ink/50 text-xl">✕</button>
            </div>

            <p className="text-xs text-brand-ink/50 mb-4">
              {modalInfo.status === 'custom' && 'Using custom hours for this date.'}
              {modalInfo.status === 'closed' && 'Marked as closed -- no bookable hours this date.'}
              {modalInfo.status === 'default' && 'Using your weekly default hours for this date.'}
              {modalInfo.status === 'none' && 'No hours set for this weekday, and no override.'}
            </p>

            {formError && <p className="text-sm text-red-600 mb-3">{formError}</p>}

            <div className="space-y-2 mb-4">
              {modalInfo.windows.length === 0 ? (
                <p className="text-xs text-brand-ink/40">No hours.</p>
              ) : (
                modalInfo.windows.map((w) => (
                  <div key={w.override_id || `${w.start_time}-${w.end_time}`} className="flex items-center justify-between text-sm bg-brand-bg rounded-lg px-3 py-2">
                    <span>{formatHour12(w.start_time)} – {formatHour12(w.end_time)}</span>
                    {w.override_id ? (
                      <button
                        onClick={() => setConfirmDialog({
                          title: 'Are you sure you want to remove this window?',
                          message: `${selectedDate} ${formatHour12(w.start_time)}–${formatHour12(w.end_time)} will no longer be bookable.`,
                          confirmLabel: 'Remove',
                          onConfirm: () => removeOverrideRow(w.override_id),
                        })}
                        className="text-xs text-red-600"
                      >
                        Remove
                      </button>
                    ) : (
                      <button
                        onClick={() => setConfirmDialog({
                          title: 'Are you sure you want to delete this window?',
                          message: `${formatHour12(w.start_time)}–${formatHour12(w.end_time)} is part of your default ${selectedWeekday} hours, so this removes it from every ${selectedWeekday}, not just this date.`,
                          confirmLabel: 'Delete',
                          onConfirm: () => onRemoveWeeklyWindow(w.availability_id),
                        })}
                        className="text-xs text-red-600"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>

            {modalInfo.windows.length > 0 && (
              <div className="rounded-xl bg-brand-primary/5 border border-brand-primary/15 p-4 mb-4">
                <p className="text-sm font-semibold">Use these hours for other days</p>
                <p className="text-xs text-brand-ink/55 mt-0.5">Sets them as your weekly default. You can still change or close any single date afterwards.</p>
                <div className="flex flex-wrap gap-1.5 mt-3" role="group" aria-label="Days of the week">
                  {[1, 2, 3, 4, 5, 6, 0].map((d) => {
                    const on = applyDays.includes(d);
                    return (
                      <button key={d} type="button" aria-pressed={on}
                        onClick={() => setApplyDays((prev) => (on ? prev.filter((x) => x !== d) : [...prev, d]))}
                        className={`text-xs font-medium w-11 py-1.5 rounded-full border ${on ? 'bg-brand-primary text-white border-brand-primary' : 'border-brand-ink/15 text-brand-ink/60'}`}>
                        {DOW_SHORT[d]}
                      </button>
                    );
                  })}
                </div>
                <button type="button" disabled={applyDays.length === 0}
                  onClick={() => setConfirmDialog({
                    title: 'Use these hours as your weekly default?',
                    message: `Every ${applyDays.length === 5 && [1, 2, 3, 4, 5].every((d) => applyDays.includes(d)) ? 'weekday (Mon–Fri)' : [...applyDays].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((d) => DOW_SHORT[d]).join(', ')} will use ${modalInfo.windows.map((w) => `${formatHour12(w.start_time)}–${formatHour12(w.end_time)}`).join(', ')}, replacing the current default hours for those days. Dates you already customized or closed keep their own hours, and booked sessions are not affected.`,
                    confirmLabel: 'Apply',
                    onConfirm: () => applyToWeekdays(modalInfo.windows),
                  })}
                  className="mt-3 w-full text-sm font-semibold px-4 py-2.5 rounded-full border border-brand-primary text-brand-primary hover:bg-brand-primary hover:text-white disabled:opacity-40">
                  Apply to {applyDays.length === 5 && [1, 2, 3, 4, 5].every((d) => applyDays.includes(d)) ? 'weekdays (Mon–Fri)' : `${applyDays.length} day${applyDays.length === 1 ? '' : 's'}`}
                </button>
                {applyMsg && <p role="status" className="text-xs text-emerald-700 mt-2">{applyMsg}</p>}
              </div>
            )}

            {(() => {
              const s0 = timeToMinutes(form.start_time);
              const e0 = timeToMinutes(form.end_time);
              const tooShort = e0 - s0 < minWindow;
              // Custom hours on this date that touch or overlap the new range get
              // combined with it into one block (e.g. 3–4 PM + 9 AM–5 PM = 9 AM–5 PM).
              const touching = modalInfo.status === 'custom'
                ? modalInfo.windows.filter((w) => w.override_id && s0 <= timeToMinutes(w.end_time) && timeToMinutes(w.start_time) <= e0)
                : [];
              const overlap = modalInfo.status === 'custom' && modalInfo.windows.some((w) => timeToMinutes(w.start_time) <= s0 && timeToMinutes(w.end_time) >= e0);
              const mergedStart = Math.min(s0, ...touching.map((w) => timeToMinutes(w.start_time)));
              const mergedEnd = Math.max(e0, ...touching.map((w) => timeToMinutes(w.end_time)));
              const mergedLabel = `${formatHour12(minutesToTime(mergedStart))} – ${formatHour12(minutesToTime(mergedEnd % 1440 === 0 && mergedEnd ? 1439 : mergedEnd))}`;
              const problem = tooShort
                ? (e0 <= s0 ? 'The end time must be after the start time.' : (minWindow >= 60 ? 'Leave at least 1 hour, sessions are 1 hour long.' : `Leave at least ${minutesLabel(minWindow)}.`))
                : '';
              return (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (problem || overlap) return;
                    confirmAction({
                      title: 'Save Hours for This Date',
                      message: touching.length
                        ? `These hours overlap ${touching.map((w) => `${formatHour12(w.start_time)}–${formatHour12(w.end_time)}`).join(', ')} already set for this date, so they will be combined into one block.`
                        : modalInfo.status === 'default'
                          ? 'Residents will only be able to book the hours you set for this date. Your weekly default hours will not apply on this date.'
                          : 'Residents will be able to book these hours on this date, together with the other hours already set.',
                      details: [{ label: 'Hours', value: touching.length ? mergedLabel : `${formatHour12(form.start_time)} – ${formatHour12(form.end_time)}` }],
                      question: 'Save these hours?',
                      cancelLabel: 'Go Back', confirmLabel: 'Yes, Save Hours', tone: 'neutral',
                      onConfirm: () => saveHours(touching, minutesToTime(mergedStart), mergedEnd >= 1440 ? '23:59' : minutesToTime(mergedEnd)),
                    });
                  }}
                  className="rounded-xl border border-brand-ink/10 p-4 mb-4"
                >
                  <p className="text-sm font-semibold mb-3">Add hours</p>
                  <div className="flex flex-wrap gap-x-5 gap-y-3">
                    <TimePicker label="From" value={form.start_time} onChange={(v) => setForm((f) => ({ ...f, start_time: v }))} />
                    <TimePicker label="To" value={form.end_time} onChange={(v) => setForm((f) => ({ ...f, end_time: v }))} />
                  </div>
                  {problem && <p className="text-xs text-red-600 mt-3">{problem}</p>}
                  <button type="submit" disabled={Boolean(problem || overlap)} className="mt-4 w-full text-sm font-semibold px-4 py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark disabled:opacity-40">
                    {overlap ? 'Already in your hours for this date' : touching.length ? <>Save {mergedLabel}</> : <>Save {formatHour12(form.start_time)} – {formatHour12(form.end_time)}</>}
                  </button>
                </form>
              );
            })()}

            <div className="flex flex-wrap gap-2 pt-3 border-t border-brand-ink/10">
              <button
                onClick={() => setConfirmDialog({
                  title: 'Are you sure you want to mark this date as closed?',
                  message: 'Residents will not be able to book any session on this date.',
                  confirmLabel: 'Mark closed',
                  onConfirm: markClosed,
                })}
                className="text-xs font-medium px-3 py-1.5 rounded-full border border-red-200 text-red-600 transition-colors hover:bg-red-600 hover:text-white hover:border-red-600"
              >
                Mark this date as closed
              </button>
              {modalInfo.status !== 'none' && modalInfo.status !== 'default' && (
                <button
                  onClick={() => setConfirmDialog({
                    title: 'Are you sure you want to reset this date to your weekly default?',
                    message: 'Any custom hours or closed status for this date will be removed.',
                    confirmLabel: 'Reset',
                    onConfirm: resetToDefault,
                  })}
                  className="text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/15 text-brand-ink/70 transition-colors hover:bg-brand-ink/10"
                >
                  Reset to weekly default
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />
    </div>
  );
}

export default DateOverrideCalendar;
