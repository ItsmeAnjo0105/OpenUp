import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconWind, IconCheck } from '@tabler/icons-react';
import { API_URL } from '../config';
import { MOOD_RESPONSES, MOOD_FACTORS, toneClasses } from '../utils/moodResponses';
import { confirmAction } from '../utils/confirm';

const BREATH_STEPS = ['Breathe in...', 'Hold...', 'Breathe out...', 'Hold...'];

function BreathingGuide() {
  const [open, setOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);

  useEffect(() => {
    if (!open) return;
    const openedAt = Date.now();
    const interval = setInterval(() => {
      setStepIndex(Math.floor((Date.now() - openedAt) / 4000) % 4);
    }, 1000);
    return () => clearInterval(interval);
  }, [open]);

  if (!open) {
    return (
      <button
        onClick={() => { setStepIndex(0); setOpen(true); }}
        className="interactive inline-flex items-center gap-1.5 text-xs font-medium px-3.5 py-2 rounded-full border border-brand-ink/15 bg-white text-brand-ink/80 transition-colors hover:bg-brand-primary/10 hover:border-brand-primary/50 hover:text-brand-primary"
      >
        <IconWind size={14} /> Try a 1-minute breathing exercise
      </button>
    );
  }

  return (
    <div className="flex flex-col items-center gap-3 py-4">
      <div className="w-16 h-16 rounded-full bg-sky-300/60 breathing-circle" />
      <p className="text-sm font-medium text-brand-ink/70">{BREATH_STEPS[stepIndex]}</p>
      <button onClick={() => setOpen(false)} className="text-xs text-brand-ink/40 underline hover:text-brand-primary">
        Close
      </button>
    </div>
  );
}

// Keyed by mood_id+mood_label from MoodTracker, so logging a new mood today
// (a fresh entry, or re-picking a different label) remounts this fresh
// instead of needing an effect to reset selectedTags/saved by hand.
function MoodResponse({ entry, userId, onTagsSaved }) {
  const [selectedTags, setSelectedTags] = useState(entry?.tags || []);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');

  if (!entry) return null;

  const response = MOOD_RESPONSES[entry.mood_label];
  if (!response) return null;

  const colors = toneClasses(response.tone);

  const toggleTag = (tag) => {
    setSaved(false);
    setSaveError('');
    setSelectedTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  };

  const saveTags = async () => {
    setSaving(true);
    setSaveError('');
    try {
      const res = await fetch(`${API_URL}/mood-entries/today`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: userId, tags: selectedTags }),
      });
      if (!res.ok) {
        setSaveError("Couldn't save that -- your mood log itself is still fine.");
        return;
      }
      setSaved(true);
      onTagsSaved?.();
    } catch {
      setSaveError('Could not reach the server.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={`rounded-2xl p-5 border ${colors.bg} ${colors.border}`}>
      <p className={`text-sm font-medium ${colors.text}`}>{response.message}</p>

      {response.breathing && (
        <div className="mt-3">
          <BreathingGuide />
        </div>
      )}

      <div className="flex flex-wrap gap-2 mt-4">
        {response.tone === 'crisis' && (
          <Link
            to="/crisis-companion"
            className="interactive text-xs font-medium px-3.5 py-2 rounded-full text-white bg-rose-600 transition-colors hover:bg-rose-700"
          >
            Talk to AI Crisis Companion
          </Link>
        )}
        {/* Everyday difficult feelings get self-care first; counseling stays
            one tap away in the sidebar and is offered for the heaviest choice. */}
        {response.tone === 'support' && (
          <>
            <Link
              to="/crisis-companion"
              className="interactive text-xs font-medium px-3.5 py-2 rounded-full border border-brand-ink/15 bg-white text-brand-ink/80 transition-colors hover:bg-brand-primary/10 hover:border-brand-primary/50 hover:text-brand-primary"
            >
              Talk it through with the AI Companion
            </Link>
            <Link
              to="/voice-journal"
              className="interactive text-xs font-medium px-3.5 py-2 rounded-full border border-brand-ink/15 bg-white text-brand-ink/80 transition-colors hover:bg-brand-primary/10 hover:border-brand-primary/50 hover:text-brand-primary"
            >
              Get self-care ideas in Voice Journal
            </Link>
          </>
        )}
        {response.tone === 'crisis' && (
          <Link
            to="/booking"
            className="interactive text-xs font-medium px-3.5 py-2 rounded-full border border-brand-ink/15 bg-white text-brand-ink/80 transition-colors hover:bg-brand-primary/10 hover:border-brand-primary/50 hover:text-brand-primary"
          >
            Talk to a psychologist, if you'd like
          </Link>
        )}
        {(response.tone === 'steady' || response.tone === 'uplift') && (
          <Link
            to="/voice-journal"
            className="interactive text-xs font-medium px-3.5 py-2 rounded-full border border-brand-ink/15 bg-white text-brand-ink/80 transition-colors hover:bg-brand-primary/10 hover:border-brand-primary/50 hover:text-brand-primary"
          >
            Note it in Voice Journal
          </Link>
        )}
      </div>

      <div className="mt-5 pt-4 border-t" style={{ borderColor: 'rgba(28,36,32,0.1)' }}>
        <p className={`text-xs font-medium mb-2 ${colors.accent}`}>What's contributing to this? (optional)</p>
        <div className="flex flex-wrap gap-1.5">
          {MOOD_FACTORS.map((tag) => (
            <button
              key={tag}
              onClick={() => toggleTag(tag)}
              aria-pressed={selectedTags.includes(tag)}
              className={`inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border transition-colors ${
                selectedTags.includes(tag)
                  ? 'bg-brand-primary text-white border-brand-primary hover:bg-brand-primary-dark hover:border-brand-primary-dark'
                  : 'bg-white border-brand-ink/15 text-brand-ink/70 hover:bg-brand-primary/10 hover:border-brand-primary/50 hover:text-brand-primary'
              }`}
            >
              {selectedTags.includes(tag) && <IconCheck size={13} />}
              {tag}
            </button>
          ))}
        </div>
        {selectedTags.length > 0 && (
          <button
            onClick={() => confirmAction({
              title: 'Save What Affected Your Mood',
              message: 'These factors will be added to today\'s mood check-in.',
              details: [{ label: 'Factors', value: selectedTags.join(', ') }],
              question: 'Are you sure you want to save these to today\'s check-in?',
              cancelLabel: 'Go Back',
              confirmLabel: 'Yes, Save',
              tone: 'neutral',
              onConfirm: saveTags,
            })}
            disabled={saving}
            className="mt-3 text-xs font-medium px-3.5 py-1.5 rounded-full bg-brand-primary text-white transition-colors hover:bg-brand-primary-dark disabled:opacity-60"
          >
            {saving ? 'Saving...' : saved ? 'Saved' : 'Save'}
          </button>
        )}
        {saveError && <p className="text-xs text-red-600 mt-2">{saveError}</p>}
      </div>
    </div>
  );
}

export default MoodResponse;
