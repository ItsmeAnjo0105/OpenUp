import { useEffect, useState } from 'react';
import { API_URL } from '../config';

// Daily Insights: a wrapping grid (no sideways scrolling, nothing cut off).
// Each card tints, lifts and outlines in its own accent colour on hover/focus.
// layout="column": one card per row on wide screens (used in a side column).
function DailyInsights({ userId, layout = 'grid' }) {
  const [cards, setCards] = useState([]);

  useEffect(() => {
    if (!userId) return;
    fetch(`${API_URL}/insights/user/${userId}`)
      .then((res) => res.json())
      .then((data) => setCards(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, [userId]);

  if (cards.length === 0) return null;

  return (
    <section aria-label="Daily insights">
      <div className="flex items-baseline justify-between mb-3">
        <p className="font-display text-lg font-semibold">Daily Insights</p>
        <p className="text-xs text-brand-ink/45">Based on your check-ins</p>
      </div>

      <div className={`grid gap-3 sm:grid-cols-2 ${layout === 'column' ? 'lg:grid-cols-1' : ''}`}>
        {cards.map((card, i) => {
          const locked = card.type === 'locked';
          return (
            <div
              key={i}
              tabIndex={0}
              className={`ou-insight group relative rounded-2xl p-4 border outline-none transition-all duration-200 ${locked ? 'opacity-80' : ''}`}
              style={{ '--accent': card.accentColor }}
            >
              <div className="flex items-start gap-3">
                <span className="ou-insight-icon w-10 h-10 rounded-xl flex items-center justify-center text-lg shrink-0 transition-transform duration-200">
                  {card.icon}
                </span>
                <div className="min-w-0">
                  <p className="ou-insight-label uppercase font-semibold tracking-wide text-[11px]">{card.label}</p>
                  <p className="font-semibold text-brand-ink text-[15px] leading-snug mt-0.5">{card.title}</p>
                  <p className="text-brand-ink/60 text-[13px] leading-relaxed mt-1">{card.subtext}</p>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export default DailyInsights;
