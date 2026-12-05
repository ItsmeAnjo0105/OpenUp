import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconCheck, IconRefresh, IconBookmark, IconBookmarkFilled, IconCircleCheck } from '@tabler/icons-react';
import { API_URL, authHeader } from '../config';
import { confirmAction } from '../utils/confirm';
import Celebration from './Celebration';
// Shared between VoiceJournal.jsx (right after recording, where the AI
// Reflection and Personalized Recommendations live in separate layout slots)
// and JournalHistory.jsx (revisiting a past entry, where they're stacked
// together) -- same underlying data from the entry either way, split into two
// independently-placeable pieces plus a combined wrapper for convenience.
function cleanText(s) {
  return (s || '').replace(/\*\*/g, '');
}

export function JournalReflection({ entry }) {
  if (!entry) return null;

  const hasAnalysis = entry.emotional_summary || entry.understanding_text
    || (entry.key_concerns?.length > 0) || (entry.emotional_insights?.length > 0);
  const emotionPills = [entry.emotion_result, ...(entry.secondary_emotions || [])].filter(Boolean);

  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-5">
      <p className="font-medium text-brand-primary text-sm mb-3">AI Reflection</p>

      {!hasAnalysis ? (
        <p className="text-sm text-brand-ink/50">No AI analysis available for this entry.</p>
      ) : (
        <div className="space-y-4">
          {entry.emotional_summary && (
            <div>
              <p className="text-xs font-medium text-brand-ink/50 mb-1">Emotional Summary</p>
              <p className="text-sm text-brand-ink/80">{cleanText(entry.emotional_summary)}</p>
            </div>
          )}
          {entry.understanding_text && (
            <div>
              <p className="text-xs font-medium text-brand-ink/50 mb-1">Understanding Your Feelings</p>
              <p className="text-sm text-brand-ink/80">{cleanText(entry.understanding_text)}</p>
            </div>
          )}
          {entry.key_concerns?.length > 0 && (
            <div>
              <p className="text-xs font-medium text-brand-ink/50 mb-1.5">Key Concerns Identified</p>
              <div className="flex flex-wrap gap-1.5">
                {entry.key_concerns.map((c) => (
                  <span key={c} className="text-xs font-medium bg-amber-100 text-amber-700 px-2.5 py-1 rounded-full">{c}</span>
                ))}
              </div>
            </div>
          )}
          {entry.emotional_insights?.length > 0 && (
            <div>
              <p className="text-xs font-medium text-brand-ink/50 mb-1">Emotional Insights</p>
              <ul className="space-y-1">
                {entry.emotional_insights.map((ins, i) => (
                  <li key={i} className="text-sm text-brand-ink/80">• {cleanText(ins)}</li>
                ))}
              </ul>
            </div>
          )}
          {entry.positive_signs && (
            <div>
              <p className="text-xs font-medium text-brand-ink/50 mb-1">A Sign of Strength</p>
              <p className="text-sm text-brand-ink/80">{cleanText(entry.positive_signs)}</p>
            </div>
          )}
          {entry.reflection_question && (
            <div className="bg-brand-primary/5 rounded-xl p-3.5">
              <p className="text-xs font-medium text-brand-primary mb-1">A gentle reflection</p>
              <p className="text-sm text-brand-ink/80 italic">"{cleanText(entry.reflection_question)}"</p>
            </div>
          )}
        </div>
      )}

      {emotionPills.length > 0 && (
        <div className="mt-4 pt-4 border-t border-brand-ink/10">
          <p className="text-xs font-medium text-brand-ink/50 mb-2">Possible emotions picked up</p>
          <div className="flex gap-2 flex-wrap">
            {emotionPills.map((label, i) => (
              <span key={label} className="text-xs font-medium bg-brand-primary/10 text-brand-primary px-3 py-1 rounded-full capitalize">
                {label}{i === 0 && entry.emotional_intensity ? ` · ${entry.emotional_intensity}` : ''}
              </span>
            ))}
          </div>
          <p className="text-[11px] text-brand-ink/40 mt-2">
            An AI estimate from your words, not a diagnosis -- only a licensed psychologist can assess this.
          </p>
        </div>
      )}
    </div>
  );
}

const STATUS_OF = (r) => r.status || (r.completed ? 'done' : 'todo');

async function recCall(path, method, body) {
  try {
    const res = await fetch(`${API_URL}${path}`, { method, headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    return res.ok ? { data } : { error: data.error || 'Something went wrong. Please try again.' };
  } catch {
    return { error: 'Could not reach the server.' };
  }
}

const doneLabel = (iso) => (iso ? new Date(iso).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');

// Asks before completing (no accidental taps), saves, then resolves true.
function confirmCompletion(title, path, onSaved) {
  return confirmAction({
    title: 'Did you complete this activity?',
    message: "Take a moment to confirm that you've completed this recommendation.",
    details: title ? [{ label: 'Activity', value: cleanText(title) }] : undefined,
    confirmLabel: 'Yes, Mark as Done',
    cancelLabel: 'Not Yet',
    tone: 'important',
    onConfirm: async () => {
      const r = await recCall(path, 'PATCH', { status: 'done' });
      if (r.error) return { error: r.error };
      onSaved?.(r.data);
      return undefined;
    },
  });
}

// The resident's saved and completed activities across their entries.
function ActivityOverview({ onClose }) {
  const [data, setData] = useState(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    fetch(`${API_URL}/voice-journal-recommendations/overview`, { headers: authHeader() })
      .then((r) => (r.ok ? r.json() : { saved: [], completed: [] }))
      .then(setData)
      .catch(() => setData({ saved: [], completed: [] }));
  }, [tick]);
  const [celebrate, setCelebrate] = useState(null);
  const markDone = async (item) => {
    const ok = await confirmCompletion(item.title, `/voice-journal/${item.journal_id}/recommendations/${item.index}`, () => setTick((t) => t + 1));
    if (ok) setCelebrate(cleanText(item.title));
  };
  return (
    <div className="mt-4 rounded-xl border border-brand-ink/10 p-4 space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold">My activities</p>
        <button onClick={onClose} className="text-xs text-brand-ink/50 hover:text-brand-primary">Hide</button>
      </div>
      {celebrate && <Celebration title={celebrate} onClose={() => setCelebrate(null)} />}
      {!data ? <p className="text-xs text-brand-ink/50">Loading…</p> : (
        <>
          <div>
            <p className="text-xs font-semibold text-brand-ink/60 flex items-center gap-1"><IconBookmark size={13} /> Saved for later ({data.saved.length})</p>
            {data.saved.length === 0 ? <p className="text-xs text-brand-ink/45 mt-1">Nothing saved yet.</p> : (
              <ul className="mt-2 space-y-2">
                {data.saved.map((s) => (
                  <li key={`${s.journal_id}-${s.index}`} className="flex items-start justify-between gap-2 text-sm">
                    <span><span className="font-medium">{cleanText(s.title)}</span>{s.how_to && <span className="block text-xs text-brand-ink/55">{cleanText(s.how_to)}</span>}</span>
                    <button onClick={() => markDone(s)} className="shrink-0 text-xs font-medium px-2.5 py-1 rounded-full border border-brand-ink/15 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800 transition-colors">Mark as done</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <p className="text-xs font-semibold text-brand-ink/60 flex items-center gap-1"><IconCircleCheck size={13} /> Completed ({data.completed_count || 0})</p>
            {data.completed.length === 0 ? <p className="text-xs text-brand-ink/45 mt-1">Activities you finish will show here.</p> : (
              <ul className="mt-2 space-y-1">
                {data.completed.slice(0, 10).map((c) => (
                  <li key={`${c.journal_id}-${c.index}`} className="text-sm flex justify-between gap-2">
                    <span className="text-brand-ink/70">{cleanText(c.title)}</span>
                    <span className="text-[11px] text-emerald-700 shrink-0 inline-flex items-center gap-1"><IconCheck size={11} /> {doneLabel(c.done_at || c.entry_date)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function JournalRecommendations({ entry, onEntryUpdate, emptyHint }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const [showActivities, setShowActivities] = useState(false);
  const [celebrate, setCelebrate] = useState(null);
  if (!entry || !entry.recommendations?.length) {
    return emptyHint ? <p className="text-xs text-brand-ink/50">{emptyHint}</p> : null;
  }
  const level = entry.support_level || 1;

  const run = async (key, path, method, body) => {
    setBusy(key);
    setError('');
    const r = await recCall(path, method, body);
    setBusy(null);
    if (r.error) { setError(r.error); return; }
    if (r.data?.recommendations && onEntryUpdate) onEntryUpdate({ recommendations: r.data.recommendations });
  };
  const setStatus = (i, status) => run(`s${i}`, `/voice-journal/${entry.journal_id}/recommendations/${i}`, 'PATCH', { status });
  const another = (i) => run(`a${i}`, `/voice-journal/${entry.journal_id}/recommendations/${i}/alternative`, 'POST');
  const complete = async (i) => {
    const title = entry.recommendations[i]?.title;
    setError('');
    const ok = await confirmCompletion(title, `/voice-journal/${entry.journal_id}/recommendations/${i}`, (data) => {
      if (data?.recommendations && onEntryUpdate) onEntryUpdate({ recommendations: data.recommendations });
    });
    if (ok) setCelebrate(cleanText(title));
  };
  const doneCount = entry.recommendations.filter((r) => STATUS_OF(r) === 'done').length;

  return (
    <div>
      {celebrate && <Celebration title={celebrate} onClose={() => setCelebrate(null)} />}
      {doneCount > 0 && (
        <p className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 rounded-full px-2.5 py-1 mb-2">
          <IconCircleCheck size={13} /> {doneCount} of {entry.recommendations.length} done
        </p>
      )}
      <p className="text-sm text-brand-ink/70 mb-3">
        {entry.feeling_phrase ? <>Based on your recent entry, you may be feeling <span className="font-medium text-brand-ink">{cleanText(entry.feeling_phrase)}</span>.</> : 'Based on your recent entry.'}
      </p>
      {entry.support_message && (
        <div className={`rounded-xl px-3.5 py-3 mb-3 text-sm leading-relaxed ${level === 3 ? 'bg-rose-50 text-rose-900' : level === 2 ? 'bg-amber-50 text-amber-900' : 'bg-brand-primary/5 text-brand-ink/80'}`}>
          <p>{cleanText(entry.support_message)}</p>
          {level === 3 && (
            <p className="mt-2 text-xs font-medium">If you are in immediate danger, call 911. You can also <Link to="/crisis-companion" className="underline">get support now</Link>.</p>
          )}
          {level === 2 && (
            <p className="mt-2 text-xs">When you feel ready: <Link to="/booking" className="underline font-medium">Book Counseling</Link> or <Link to="/crisis-companion" className="underline font-medium">talk it through with the AI Companion</Link>.</p>
          )}
        </div>
      )}
      <ol className="space-y-3">
        {entry.recommendations.map((r, i) => {
          const status = STATUS_OF(r);
          const support = r.kind === 'professional' || r.kind === 'safety';
          return (
            <li key={`${r.id ?? i}-${r.title}`} className={`border rounded-xl p-4 transition-colors ${status === 'done' ? 'border-emerald-200 bg-emerald-50/50' : support ? 'border-amber-200 bg-amber-50/30' : 'border-brand-ink/10'}`}>
              <div className="flex items-start gap-3">
                <span className={`w-6 h-6 rounded-full text-xs font-semibold flex items-center justify-center shrink-0 ${status === 'done' ? 'bg-emerald-500 text-white' : 'bg-brand-primary/10 text-brand-primary'}`}>
                  {status === 'done' ? <IconCheck size={13} /> : i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={`text-sm font-semibold ${status === 'done' ? 'text-emerald-900' : ''}`}>{cleanText(r.title)}</p>
                  {r.explanation && <p className="text-sm text-brand-ink/70 mt-1">{cleanText(r.explanation)}</p>}
                  {r.why_it_helps && <p className="text-xs text-brand-ink/55 mt-2"><span className="font-medium">Why it may help:</span> {cleanText(r.why_it_helps)}</p>}
                  {r.how_to && <p className="text-xs text-brand-ink/55 mt-1"><span className="font-medium">Try this:</span> {cleanText(r.how_to)}</p>}
                  {onEntryUpdate && (
                    <div className="flex flex-wrap gap-1.5 mt-3">
                      {status === 'done' ? (
                        <>
                          <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800">
                            <IconCircleCheck size={13} /> Completed{r.done_at ? ` · ${doneLabel(r.done_at)}` : ''}
                          </span>
                          <button disabled={busy} onClick={() => setStatus(i, 'todo')} className="text-[11px] text-brand-ink/45 hover:text-brand-ink/70 underline-offset-2 hover:underline">Undo</button>
                        </>
                      ) : (
                        <>
                          <button disabled={busy} onClick={() => complete(i)} className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full border border-brand-ink/15 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800 transition-colors"><IconCheck size={12} /> Mark as done</button>
                          {!support && (
                            <button disabled={busy} onClick={() => another(i)} className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full border border-brand-ink/15 hover:bg-brand-primary/10 hover:border-brand-primary/50 hover:text-brand-primary transition-colors disabled:opacity-60">
                              <IconRefresh size={12} className={busy === `a${i}` ? 'animate-spin' : ''} /> {busy === `a${i}` ? 'Finding another…' : 'Try another'}
                            </button>
                          )}
                          <button disabled={busy} onClick={() => setStatus(i, status === 'saved' ? 'todo' : 'saved')} className={`inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full border transition-colors ${status === 'saved' ? 'border-sky-300 bg-sky-50 text-sky-800' : 'border-brand-ink/15 hover:bg-sky-50 hover:border-sky-300 hover:text-sky-800'}`}>
                            {status === 'saved' ? <IconBookmarkFilled size={12} /> : <IconBookmark size={12} />} {status === 'saved' ? 'Saved' : 'Save for later'}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      {error && <p className="text-xs text-red-600 mt-2">{error}</p>}
      {onEntryUpdate && (
        showActivities
          ? <ActivityOverview onClose={() => setShowActivities(false)} />
          : <button onClick={() => setShowActivities(true)} className="mt-3 text-xs font-medium text-brand-primary hover:underline">My saved and completed activities</button>
      )}
    </div>
  );
}

function JournalAnalysis({ entry, onEntryUpdate }) {
  if (!entry) return null;
  return (
    <div className="space-y-4">
      <JournalReflection entry={entry} />
      {entry.recommendations?.length > 0 && (
        <div className="bg-brand-surface rounded-2xl shadow-sm p-5">
          <p className="font-display text-base font-semibold mb-1">Personalized Recommendations to Do</p>
          <JournalRecommendations entry={entry} onEntryUpdate={onEntryUpdate} />
        </div>
      )}
    </div>
  );
}

export default JournalAnalysis;
