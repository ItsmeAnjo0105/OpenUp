// 12-hour time picker in quarter-hour steps: hour, minute and AM/PM.
// value / onChange use 24-hour "HH:MM" like the rest of the app.
const HOURS_12 = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTES = ['00', '15', '30', '45'];

function TimePicker({ value, onChange, label, id }) {
  const [hStr, mStr] = (value || '09:00').split(':');
  const h24 = Number(hStr);
  const period = h24 < 12 ? 'AM' : 'PM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const minute = MINUTES.includes(mStr) ? mStr : '00';

  const emit = (nextH12, nextMin, nextPeriod) => {
    const h = (nextH12 % 12) + (nextPeriod === 'PM' ? 12 : 0);
    onChange(`${String(h).padStart(2, '0')}:${nextMin}`);
  };
  const select = 'appearance-none bg-white border border-brand-ink/15 rounded-lg pl-3 pr-7 py-2 text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-primary/40 bg-[length:12px] bg-[right_8px_center] bg-no-repeat';
  const chevron = { backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%231C2420' stroke-opacity='.5' stroke-width='2.5'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" };

  return (
    <fieldset className="min-w-0">
      <legend className="text-xs text-brand-ink/55 mb-1">{label}</legend>
      <div className="flex items-center gap-1.5">
        <select id={id} aria-label={`${label} hour`} value={h12} onChange={(e) => emit(Number(e.target.value), minute, period)} className={select} style={chevron}>
          {HOURS_12.map((h) => <option key={h} value={h}>{h}</option>)}
        </select>
        <span className="text-brand-ink/40 font-semibold">:</span>
        <select aria-label={`${label} minute`} value={minute} onChange={(e) => emit(h12, e.target.value, period)} className={select} style={chevron}>
          {MINUTES.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <div className="flex rounded-lg border border-brand-ink/15 overflow-hidden ml-1" role="group" aria-label={`${label} AM or PM`}>
          {['AM', 'PM'].map((p) => (
            <button
              key={p} type="button" aria-pressed={period === p} onClick={() => emit(h12, minute, p)}
              className={`text-xs font-semibold px-2.5 py-2 transition-colors ${period === p ? 'bg-brand-primary text-white' : 'bg-white text-brand-ink/60 hover:bg-brand-ink/5'}`}
            >{p}</button>
          ))}
        </div>
      </div>
    </fieldset>
  );
}

export default TimePicker;
