import { useEffect, useState } from 'react';
import { Cake, Pencil, Lock } from 'lucide-react';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';

// Own birthdate + age (residents and psychologists). Only the person sees this;
// LGU and Super Admin only ever get age-GROUP totals. The age is worked out
// from today's date (Asia/Manila) on every render, so it moves on by itself
// after a birthday.
const MIN_AGE = { resident: 15, psychologist: 21 };
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
function ageFrom(ymd, ref = today()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').slice(0, 10));
  if (!m) return null;
  const [ty, tm, td] = ref.split('-').map(Number);
  return ty - +m[1] - ((tm < +m[2] || (tm === +m[2] && td < +m[3])) ? 1 : 0);
}
const GROUP = (age) => (age == null || age < 15 ? null : age <= 17 ? 'Minor (15–17)' : age <= 55 ? 'Adult (18–55)' : 'Senior (56+)');
const longDate = (ymd) => new Date(`${ymd}T12:00:00+08:00`).toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric' });

function problem(value, role) {
  if (!value) return 'Enter your birthdate.';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (!d || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3] || +m[1] < 1900) return 'Enter a valid date.';
  if (value > today()) return 'Your birthdate cannot be in the future.';
  const age = ageFrom(value);
  if (age > 120) return 'Enter a valid date.';
  const min = MIN_AGE[role];
  if (min && age < min) return role === 'psychologist' ? `Psychologists must be at least ${min} years old.` : `OpenUp is for residents ${min} years old and above.`;
  return '';
}

function BirthdateField({ role, className = '' }) {
  const [saved, setSaved] = useState(undefined); // undefined = loading, null = none on file
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    fetch(`${API_URL}/users/me`, { headers: authHeader() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setSaved(d?.birthdate ? String(d.birthdate).slice(0, 10) : null))
      .catch(() => setSaved(null));
  }, []);

  const age = ageFrom(saved);
  const start = () => { setValue(saved || ''); setError(''); setNote(''); setEditing(true); };
  const save = async (e) => {
    e.preventDefault();
    const p = problem(value, role);
    if (p) { setError(p); return; }
    if (value === saved) { setEditing(false); return; }
    const newAge = ageFrom(value);
    await confirmAction({
      title: 'Save your birthdate?',
      message: 'Your age is calculated from it automatically. Only you can see your birthdate and age.',
      details: [
        ...(saved ? [{ label: 'Current', value: longDate(saved) }] : []),
        { label: 'New birthdate', value: longDate(value) },
        { label: 'Age', value: `${newAge} years old` },
      ],
      confirmLabel: 'Save birthdate', tone: 'important',
      onConfirm: async () => {
        try {
          const res = await fetch(`${API_URL}/users/me`, { method: 'PATCH', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ birthdate: value }) });
          const d = await res.json().catch(() => ({}));
          if (!res.ok) return { error: d.error || 'Could not save your birthdate.' };
          setSaved(String(d.birthdate).slice(0, 10)); setEditing(false); setNote('Your birthdate was updated.');
          return undefined;
        } catch {
          return { error: 'Could not reach the server.' };
        }
      },
    });
  };

  return (
    <section className={`bg-brand-surface rounded-2xl shadow-sm p-6 ${className}`} aria-labelledby="birthdate-title">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="birthdate-title" className="font-semibold flex items-center gap-2"><Cake size={19} className="text-brand-primary" /> Birthdate &amp; age</h2>
          <p className="text-xs text-brand-ink/55 mt-1 flex items-center gap-1"><Lock size={12} /> Only you can see this. Reports only ever use age-group totals.</p>
        </div>
        {!editing && saved !== undefined && (
          <button type="button" onClick={start} className="inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5 shrink-0">
            <Pencil size={14} /> {saved ? 'Edit' : 'Add'}
          </button>
        )}
      </div>
      {note && <p role="status" className="text-sm text-brand-primary bg-brand-primary/10 rounded-xl px-3 py-2 mt-3">{note}</p>}
      {saved === undefined ? <p className="text-sm text-brand-ink/50 mt-4">Loading…</p> : editing ? (
        <form onSubmit={save} className="mt-4 flex flex-wrap items-end gap-3">
          <label className="text-sm font-medium">Birthdate
            <input type="date" value={value} max={today()} min="1900-01-01" onChange={(e) => { setValue(e.target.value); setError(''); }} required
              className="mt-1.5 block border border-brand-ink/15 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-primary/30" />
          </label>
          {value && !problem(value, role) && <p className="text-sm text-brand-ink/60 pb-2">Age: <b>{ageFrom(value)}</b></p>}
          <div className="flex gap-2 pb-0.5">
            <button type="button" onClick={() => setEditing(false)} className="text-sm font-medium px-4 py-2 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5">Cancel</button>
            <button type="submit" className="text-sm font-semibold px-5 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">Save</button>
          </div>
          {error && <p role="alert" className="basis-full text-sm text-red-600">{error}</p>}
        </form>
      ) : saved ? (
        <dl className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
          <div><dt className="text-xs text-brand-ink/55">Birthdate</dt><dd className="font-semibold">{longDate(saved)}</dd></div>
          <div><dt className="text-xs text-brand-ink/55">Age</dt><dd className="font-semibold">{age} years old</dd></div>
          {role === 'resident' && GROUP(age) && <div><dt className="text-xs text-brand-ink/55">Age group</dt><dd className="font-semibold">{GROUP(age)}</dd></div>}
        </dl>
      ) : (
        <p className="text-sm text-brand-ink/60 mt-4">No birthdate on file yet. Add it so your age is shown here{role === 'resident' ? ' and counted (anonymously) in your barangay’s age-group totals' : ''}.</p>
      )}
    </section>
  );
}

export default BirthdateField;
