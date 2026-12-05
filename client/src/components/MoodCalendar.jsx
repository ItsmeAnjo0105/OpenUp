import { useEffect, useState } from 'react';
import { API_URL } from '../config';
import { emojiForEntry, labelForEntry } from '../utils/emotions';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// Soft tints matching the dashboard mood chart (low = warm ... calm = green).
const LEVEL_TINT = { 1: '#C8664A2E', 2: '#DE945533', 3: '#AEB5B040', 4: '#6FAE8E38', 5: '#2F5D5030' };
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function toDateStr(y, m, d) {
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function MoodCalendar({ userId, month, year }) {
  const now = new Date();

  // month/year props only seed the initial view — navigation is managed internally
  const [displayMonth, setDisplayMonth] = useState(month ?? now.getMonth()); // 0-indexed
  const [displayYear, setDisplayYear] = useState(year ?? now.getFullYear());

  const isCurrentMonth = displayMonth === now.getMonth() && displayYear === now.getFullYear();

  const goToPrevMonth = () => {
    if (displayMonth === 0) {
      setDisplayMonth(11);
      setDisplayYear(displayYear - 1);
    } else {
      setDisplayMonth(displayMonth - 1);
    }
  };

  const goToNextMonth = () => {
    if (isCurrentMonth) return; // don't browse into a fully future month
    if (displayMonth === 11) {
      setDisplayMonth(0);
      setDisplayYear(displayYear + 1);
    } else {
      setDisplayMonth(displayMonth + 1);
    }
  };

  const [entries, setEntries] = useState([]);
  const [journalEntries, setJournalEntries] = useState([]);
  const [selectedDate, setSelectedDate] = useState(null);

  useEffect(() => {
    if (!userId) return;

    fetch(`${API_URL}/mood-entries/user/${userId}`)
      .then((res) => res.json())
      .then((data) => setEntries(Array.isArray(data) ? data : []))
      .catch(() => {});

    fetch(`${API_URL}/voice-journal/user/${userId}`)
      .then((res) => res.json())
      .then((data) => setJournalEntries(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, [userId]);

  const entryByDate = new Map(entries.map((e) => [e.entry_date, e]));
  const journalByDate = new Map(
    journalEntries.map((j) => [j.created_at.slice(0, 10), j.transcript])
  );

  const todayStr = toDateStr(now.getFullYear(), now.getMonth(), now.getDate());
  const daysInMonth = new Date(displayYear, displayMonth + 1, 0).getDate();
  const firstDayOfWeek = new Date(displayYear, displayMonth, 1).getDay();

  const selectedEntry = selectedDate ? entryByDate.get(selectedDate) : null;
  const selectedJournal = selectedDate ? journalByDate.get(selectedDate) : null;

  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
        <p className="font-display text-lg font-semibold">Mood calendar</p>
        <div className="flex items-center gap-3 self-end sm:self-auto">
          <button
            onClick={goToPrevMonth}
            aria-label="Previous month"
            className="w-7 h-7 flex items-center justify-center rounded-full text-brand-ink/60 hover:bg-brand-ink/5"
          >
            ‹
          </button>
          <p className="text-sm font-medium w-32 text-center">
            {MONTH_NAMES[displayMonth]} {displayYear}
          </p>
          <button
            onClick={goToNextMonth}
            disabled={isCurrentMonth}
            aria-label="Next month"
            className="w-7 h-7 flex items-center justify-center rounded-full text-brand-ink/60 hover:bg-brand-ink/5 disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent"
          >
            ›
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-brand-ink/40 mb-2">
        {WEEKDAYS.map((d, i) => <div key={i}>{d}</div>)}
      </div>

      <div className="grid grid-cols-7 gap-1.5">
        {[...Array(firstDayOfWeek)].map((_, i) => <div key={`empty-${i}`} />)}

        {[...Array(daysInMonth)].map((_, i) => {
          const day = i + 1;
          const dateStr = toDateStr(displayYear, displayMonth, day);
          const isToday = dateStr === todayStr;
          const isFuture = dateStr > todayStr;
          const dayEntry = entryByDate.get(dateStr);
          const isLogged = dayEntry !== undefined;
          const clickable = isLogged;

          let content;
          // Compact fixed-height cells (not squares), tinted by the day's mood level.
          let cellStyle = {
            borderRadius: '10px',
            ...(isLogged && !isToday ? { backgroundColor: LEVEL_TINT[dayEntry.mood_level] || '#1C24200D' } : {}),
          };

          if (isToday) {
            cellStyle.backgroundColor = '#2b4d3f';
            content = (
              <>
                {isLogged && <span style={{ fontSize: '16px' }}>{emojiForEntry(dayEntry)}</span>}
                <span style={{ fontSize: '10px' }} className="text-white/90">{day}</span>
              </>
            );
          } else if (isFuture) {
            content = (
              <>
                <span className="text-brand-ink/60" style={{ fontSize: '16px' }}>·</span>
                <span className="text-brand-ink/60" style={{ fontSize: '10px' }}>{day}</span>
              </>
            );
          } else if (isLogged) {
            content = (
              <>
                <span style={{ fontSize: '16px' }}>{emojiForEntry(dayEntry)}</span>
                <span className="text-brand-ink/60" style={{ fontSize: '10px' }}>{day}</span>
              </>
            );
          } else {
            // skipped — past day, no entry
            content = (
              <>
                <span className="text-brand-ink/40" style={{ fontSize: '14px' }}>○</span>
                <span className="text-brand-ink/40" style={{ fontSize: '10px' }}>{day}</span>
              </>
            );
          }

          const Wrapper = clickable ? 'button' : 'div';

          return (
            <Wrapper
              key={day}
              onClick={clickable ? () => setSelectedDate(dateStr) : undefined}
              title={isLogged ? `${labelForEntry(dayEntry)}: tap to see the day` : undefined}
              className={`h-11 sm:h-12 flex flex-col items-center justify-center gap-0 transition-all ${
                !isToday && !isLogged ? 'bg-brand-ink/5' : ''
              } ${isFuture ? 'opacity-40' : ''} ${clickable ? 'cursor-pointer hover:ring-2 hover:ring-brand-primary/40 hover:-translate-y-px' : ''}`}
              style={cellStyle}
            >
              {content}
            </Wrapper>
          );
        })}
      </div>

      {selectedDate && (
        <div
          className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center px-6"
          onClick={() => setSelectedDate(null)}
        >
          <div
            className="bg-brand-surface rounded-2xl shadow-sm p-6 max-w-sm w-full"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <p className="font-display text-lg font-semibold">
                {new Date(selectedDate).toLocaleDateString('en-PH', { month: 'long', day: 'numeric', year: 'numeric' })}
              </p>
              <button
                onClick={() => setSelectedDate(null)}
                className="text-brand-ink/50 text-xl"
              >
                ✕
              </button>
            </div>

            {selectedEntry && (
              <div className="flex items-center gap-3 bg-brand-ink/5 rounded-xl p-4 mb-4">
                <span className="text-3xl">{emojiForEntry(selectedEntry)}</span>
                <p className="font-medium">{labelForEntry(selectedEntry)}</p>
              </div>
            )}

            <p className="text-xs font-medium text-brand-ink/50 mb-1">Voice journal note</p>
            {selectedJournal ? (
              <p className="text-sm text-brand-ink/80">"{selectedJournal.trim()}"</p>
            ) : (
              <p className="text-sm text-brand-ink/40">No journal entry for this day.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default MoodCalendar;
