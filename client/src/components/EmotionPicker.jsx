import { useState } from 'react';
import { IconChevronDown } from '@tabler/icons-react';
import { EMOTIONS } from '../utils/emotions';
import { confirmAction } from '../utils/confirm';
import { useT } from '../utils/i18n';

// The everyday feelings shown first; the rest open with "More feelings".
const COMMON = ['Calm', 'Happy', 'Good', 'Okay', 'Tired', 'Anxious', 'Down', 'Sad'];

// Emotion pills. `variant`: "dark" on a brand-primary card, "light" on a plain
// surface. `compact` shows the common feelings first (shorter page); the
// resident's current pick is always visible even if it's not a common one.
function EmotionPicker({ selectedLabel, onPick, disabled, variant = 'dark', compact = false }) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const showAll = !compact || expanded;
  const list = showAll ? EMOTIONS : EMOTIONS.filter((e) => COMMON.includes(e.label) || e.label === selectedLabel);
  const hiddenCount = EMOTIONS.length - list.length;

  return (
    <div className="flex flex-wrap gap-2">
      {list.map((e) => {
        const isSelected = selectedLabel === e.label;
        const base = 'flex items-center gap-2 pl-1.5 pr-4 py-1.5 rounded-full text-sm font-medium transition-colors disabled:opacity-60';
        const dark = isSelected
          ? 'bg-white text-brand-primary'
          : 'bg-white/15 text-white hover:bg-white/25';
        const light = isSelected
          ? 'bg-brand-primary text-white'
          : 'bg-brand-bg text-brand-ink/70 hover:bg-brand-primary hover:text-white';

        return (
          <button
            key={e.label}
            type="button"
            disabled={disabled}
            aria-pressed={isSelected}
            onClick={() => confirmAction({
              title: t('Save Mood Check-in'),
              message: t('You’re checking in as feeling “{feeling}” {emoji} for today. You can change it later today if you need to.', { feeling: t(e.label), emoji: e.emoji }),
              question: t('Are you sure you want to save this mood check-in?'),
              cancelLabel: t('Choose Again'),
              confirmLabel: t('Yes, Save Mood'),
              tone: 'neutral',
              onConfirm: () => onPick(e),
            })}
            className={`group ${base} ${variant === 'dark' ? dark : light}`}
          >
            <span
              className={`w-7 h-7 rounded-full flex items-center justify-center text-base transition-colors ${
                variant === 'dark'
                  ? isSelected ? 'bg-brand-primary/10' : 'bg-white/10'
                  : isSelected ? 'bg-white/20' : 'bg-white group-hover:bg-white/20'
              }`}
            >
              {e.emoji}
            </span>
            {t(e.label)}
          </button>
        );
      })}
      {compact && (
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
          className={`flex items-center gap-1 px-4 py-1.5 rounded-full text-sm font-medium border border-dashed transition-colors ${
            variant === 'dark'
              ? 'border-white/40 text-white/85 hover:bg-white/15 hover:border-white/70'
              : 'border-brand-ink/25 text-brand-ink/65 hover:bg-brand-primary/10 hover:border-brand-primary/50 hover:text-brand-primary'
          }`}
        >
          {expanded ? t('Fewer feelings') : t('More feelings ({count})', { count: hiddenCount })}
          <IconChevronDown size={15} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </button>
      )}
    </div>
  );
}

export default EmotionPicker;
