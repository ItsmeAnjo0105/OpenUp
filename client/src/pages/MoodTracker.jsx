import { useState, useEffect } from 'react';
import Layout from '../components/Layout';
import DailyInsights from '../components/DailyInsights';
import MoodCalendar from '../components/MoodCalendar';
import EmotionPicker from '../components/EmotionPicker';
import MoodResponse from '../components/MoodResponse';
import { API_URL } from '../config';

function MoodTracker() {
  const [entries, setEntries] = useState([]);
  const [saving, setSaving] = useState(false);
  const [insightsKey, setInsightsKey] = useState(0);
  const user = JSON.parse(localStorage.getItem('openup_user') || 'null');

  const loadEntries = () => {
    fetch(`${API_URL}/mood-entries/user/${user.user_id}`)
      .then((res) => res.json())
      .then((data) => setEntries(Array.isArray(data) ? data : []))
      .catch(() => {});
  };

  useEffect(() => {
    if (user) loadEntries();
  }, [user]);

  const handleLogMood = async (emotion) => {
    setSaving(true);
    try {
      await fetch(`${API_URL}/mood-entries`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: user.user_id, mood_level: emotion.level, mood_label: emotion.label }),
      });
      loadEntries();
    } catch {
      // silent fail is fine here; chart just won't update
    } finally {
      setSaving(false);
    }
  };

  if (!user) return null;

  const today = new Date().toISOString().split('T')[0];
  const todayEntry = entries.find((e) => e.entry_date === today);

  return (
    <Layout>
      {/* Two columns on wide screens (check-in + calendar | insights) so nothing
          needs a long scroll; one column on phones and tablets. */}
      <div className="max-w-6xl mx-auto">
        <div className="mb-5">
          <h1 className="font-display text-2xl font-semibold">Mood Tracker</h1>
          <p className="text-sm text-brand-ink/55">Check in once a day and watch your patterns over time.</p>
        </div>

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] items-start">
          <div className="space-y-6 min-w-0">
            <div className="bg-brand-primary rounded-2xl p-5 sm:p-6">
              <div className="flex items-center justify-between gap-3 mb-4">
                <p className="text-white font-medium">{todayEntry ? "Today's mood" : "Log today's mood"}</p>
                {todayEntry && <span className="text-xs text-white/70">Tap another feeling to change it</span>}
              </div>
              <EmotionPicker
                selectedLabel={todayEntry?.mood_label}
                onPick={handleLogMood}
                disabled={saving}
                variant="dark"
                compact
              />
            </div>

            {todayEntry && (
              <MoodResponse
                key={`${todayEntry.mood_id}-${todayEntry.mood_label}`}
                entry={todayEntry}
                userId={user.user_id}
                onTagsSaved={() => setInsightsKey((k) => k + 1)}
              />
            )}

            <MoodCalendar userId={user.user_id} />
          </div>

          <aside className="lg:sticky lg:top-6">
            <DailyInsights key={insightsKey} userId={user.user_id} layout="column" />
          </aside>
        </div>
      </div>
    </Layout>
  );
}

export default MoodTracker;
