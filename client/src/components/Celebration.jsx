import { useEffect, useState } from 'react';
import { IconHeartFilled, IconSparkles, IconX } from '@tabler/icons-react';

// A short, gentle celebration after a resident completes a wellness activity:
// soft confetti, a growing sprout and a bouncing heart, then a kind message.
// No sound, no flashing; motion is skipped for people who prefer reduced motion
// (see .ou-* rules in index.css). Click anywhere, press Esc, or wait to close.
const MESSAGES = [
  "You're making progress, one step at a time!",
  'Great job! You showed up for yourself today.',
  'Every little step counts. Keep going!',
  "We're proud of you for taking care of yourself.",
  'You deserve to celebrate your small victories.',
  'Look at you! Another positive step forward.',
  "Remember, progress doesn't have to be perfect.",
  'You did something good for yourself today. Keep it up!',
];
const COLORS = ['#2F5D50', '#6FB59B', '#A7E3CF', '#F4C76A', '#F2A7B6', '#9CC9F0'];

function Celebration({ title, onClose }) {
  const [message] = useState(() => MESSAGES[Math.floor(Math.random() * MESSAGES.length)]);
  const [pieces] = useState(() => Array.from({ length: 22 }, (_, i) => {
    const angle = (Math.PI * 2 * i) / 22 + Math.random() * 0.4;
    const dist = 110 + Math.random() * 90;
    return {
      dx: `${Math.round(Math.cos(angle) * dist)}px`,
      dy: `${Math.round(Math.sin(angle) * dist * 0.8 + 40)}px`,
      rot: `${Math.round(Math.random() * 360)}deg`,
      delay: `${Math.round(Math.random() * 250)}ms`,
      color: COLORS[i % COLORS.length],
      round: i % 3 === 0,
    };
  }));

  useEffect(() => {
    const timer = setTimeout(onClose, 5000);
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { clearTimeout(timer); document.removeEventListener('keydown', onKey); };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-brand-ink/10" onClick={onClose} role="status" aria-live="polite">
      <div className="relative" onClick={(e) => e.stopPropagation()}>
        {/* confetti burst from the card's centre */}
        <div className="pointer-events-none absolute left-1/2 top-1/2" aria-hidden="true">
          {pieces.map((p, i) => (
            <span
              key={i}
              className="ou-confetti absolute block"
              style={{
                '--dx': p.dx, '--dy': p.dy, '--rot': p.rot, animationDelay: p.delay,
                width: p.round ? 8 : 6, height: p.round ? 8 : 12, borderRadius: p.round ? 999 : 2, background: p.color,
              }}
            />
          ))}
        </div>

        <div className="ou-pop relative w-[19rem] max-w-[calc(100vw-2rem)] bg-brand-surface rounded-3xl shadow-2xl px-6 pt-7 pb-6 text-center">
          <button type="button" onClick={onClose} aria-label="Close" className="absolute top-3 right-3 p-1 rounded-full text-brand-ink/35 hover:text-brand-ink/70 hover:bg-brand-ink/5">
            <IconX size={16} />
          </button>
          <div className="relative mx-auto w-16 h-16" aria-hidden="true">
            <span className="absolute inset-0 rounded-full bg-emerald-50" />
            {/* a small sprout growing behind the heart */}
            <svg viewBox="0 0 64 64" className="absolute inset-0 w-full h-full">
              <g className="ou-sprout" style={{ transformOrigin: '32px 52px' }}>
                <path d="M32 52 V30" stroke="#2F5D50" strokeWidth="3" strokeLinecap="round" fill="none" />
                <path d="M32 36 C22 34 18 26 19 20 C27 20 32 27 32 36 Z" fill="#6FB59B" />
                <path d="M32 31 C40 29 45 22 45 16 C37 16 32 22 32 31 Z" fill="#A7E3CF" />
              </g>
            </svg>
            <IconHeartFilled size={22} className="ou-heart absolute -right-1 -top-1 text-rose-400" />
            <IconSparkles size={16} className="ou-sparkle absolute -left-2 top-1 text-amber-400" />
          </div>
          <p className="font-display text-lg font-semibold mt-3">Activity completed</p>
          {title && <p className="text-xs text-brand-ink/50 mt-0.5 line-clamp-2">{title}</p>}
          <p className="text-sm text-brand-ink/75 mt-3 leading-relaxed flex items-start justify-center gap-1.5">
            <IconSparkles size={15} className="text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{message}</span>
          </p>
          <button type="button" onClick={onClose} className="mt-5 text-sm font-semibold px-5 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark transition-colors">
            Thank you
          </button>
        </div>
      </div>
    </div>
  );
}

export default Celebration;
