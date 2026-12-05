import { tr, dateLocale } from './i18n';

// DASS-21 -- Depression Anxiety Stress Scales, 21-item version
// Lovibond, S.H. & Lovibond, P.F. (1995). Manual for the Depression Anxiety
// Stress Scales (2nd ed.). Sydney: Psychology Foundation. The questionnaire is
// in the public domain. Item wording, the 0-3 response scale and the
// "over the past week" reference period are the original instrument's.
// Items keep their official numbers (q1..q21); scoring happens on the server
// (server/dass21.js) and is mirrored here only for display.

export const DASS_INSTRUCTIONS =
  'Please read each statement and choose how much it applied to you over the past week. There are no right or wrong answers. Do not spend too much time on any statement.';

export const SCALE = [
  { value: 0, short: 'Did not apply', label: 'Did not apply to me at all' },
  { value: 1, short: 'Some of the time', label: 'Applied to me to some degree, or some of the time' },
  { value: 2, short: 'A good part of the time', label: 'Applied to me to a considerable degree, or a good part of the time' },
  { value: 3, short: 'Most of the time', label: 'Applied to me very much, or most of the time' },
];

export const ITEMS = {
  1: 'I found it hard to wind down',
  2: 'I was aware of dryness of my mouth',
  3: 'I couldn’t seem to experience any positive feeling at all',
  4: 'I experienced breathing difficulty (e.g. excessively rapid breathing, breathlessness in the absence of physical exertion)',
  5: 'I found it difficult to work up the initiative to do things',
  6: 'I tended to over-react to situations',
  7: 'I experienced trembling (e.g. in the hands)',
  8: 'I felt that I was using a lot of nervous energy',
  9: 'I was worried about situations in which I might panic and make a fool of myself',
  10: 'I felt that I had nothing to look forward to',
  11: 'I found myself getting agitated',
  12: 'I found it difficult to relax',
  13: 'I felt down-hearted and blue',
  14: 'I was intolerant of anything that kept me from getting on with what I was doing',
  15: 'I felt I was close to panic',
  16: 'I was unable to become enthusiastic about anything',
  17: 'I felt I wasn’t worth much as a person',
  18: 'I felt that I was rather touchy',
  19: 'I was aware of the action of my heart in the absence of physical exertion (e.g. sense of heart rate increase, heart missing a beat)',
  20: 'I felt scared without any good reason',
  21: 'I felt that life was meaningless',
};

// The three subscales, 7 official items each.
export const SECTIONS = [
  { key: 'depression', title: 'Mood', full: 'Depression / mood-related', items: [3, 5, 10, 13, 16, 17, 21], color: '#6A5FC1' },
  { key: 'anxiety', title: 'Anxiety', full: 'Anxiety', items: [2, 4, 7, 9, 15, 19, 20], color: '#1E8A63' },
  { key: 'stress', title: 'Stress', full: 'Stress', items: [1, 6, 8, 11, 12, 14, 18], color: '#C07A1C' },
];

// Shown after the 21 items. Not part of the DASS-21 and never scored.
export const SAFETY_QUESTION = {
  text: 'In the past week, have you had thoughts of hurting yourself, or that life isn’t worth living?',
  options: [
    { value: 0, label: 'No' },
    { value: 1, label: 'Yes, briefly' },
    { value: 2, label: 'Yes, often' },
    { value: 3, label: 'Yes, most of the time' },
  ],
};

export const MAX_SCORE = 42;

export const SEVERITY = {
  normal: { label: 'Normal', tone: 'bg-emerald-50 text-emerald-800 ring-emerald-200', bar: '#1E8A63', rank: 0 },
  mild: { label: 'Mild', tone: 'bg-lime-50 text-lime-800 ring-lime-200', bar: '#7DA23B', rank: 1 },
  moderate: { label: 'Moderate', tone: 'bg-amber-50 text-amber-800 ring-amber-200', bar: '#C07A1C', rank: 2 },
  severe: { label: 'Severe', tone: 'bg-orange-50 text-orange-800 ring-orange-200', bar: '#D0622B', rank: 3 },
  extremely_severe: { label: 'Extremely severe', tone: 'bg-rose-50 text-rose-800 ring-rose-200', bar: '#C2414B', rank: 4 },
};

// Official cut-offs (on the x2 score), for the scale legend.
export const CUTOFFS = {
  depression: [['normal', 0, 9], ['mild', 10, 13], ['moderate', 14, 20], ['severe', 21, 27], ['extremely_severe', 28, 42]],
  anxiety: [['normal', 0, 7], ['mild', 8, 9], ['moderate', 10, 14], ['severe', 15, 19], ['extremely_severe', 20, 42]],
  stress: [['normal', 0, 14], ['mild', 15, 18], ['moderate', 19, 25], ['severe', 26, 33], ['extremely_severe', 34, 42]],
};

// Plain-language meaning of each level. Never a diagnosis or a label.
export function explain(scale, severity) {
  const area = tr({ depression: 'low mood', anxiety: 'anxious feelings', stress: 'stress and tension' }[scale]);
  switch (severity) {
    case 'normal': return tr('Your answers suggest {area} has been within the usual range this past week.', { area });
    case 'mild': return tr('Your answers suggest some {area} this past week — a little more than usual. Small self-care steps can help.', { area });
    case 'moderate': return tr('Your answers suggest a noticeable level of {area} this past week. It’s worth paying attention to, and support can help.', { area });
    case 'severe': return tr('Your answers suggest a high level of {area} this past week. Talking with a psychologist could really help.', { area });
    default: return tr('Your answers suggest a very high level of {area} this past week. Please consider reaching out for support — you don’t have to manage this alone.', { area });
  }
}

// Recommendations link to real OpenUp resources (/resources/r/:slug) and features.
export const RECOMMENDATIONS = {
  depression: {
    title: 'For your mood',
    tips: ['Write down a few thoughts or one good thing each day', 'Plan one small, enjoyable activity', 'Reach out to someone you trust'],
    links: [
      { label: 'Journaling Prompts for Hard Days', to: '/resources/r/journaling-prompts-for-hard-days' },
      { label: 'Small Daily Self-Care Habits', to: '/resources/r/small-daily-self-care-habits' },
      { label: 'Gentle Reminders for Hard Days', to: '/resources/r/gentle-reminders-for-hard-days' },
      { label: 'Record a Voice Journal entry', to: '/voice-journal' },
    ],
  },
  anxiety: {
    title: 'For anxious feelings',
    tips: ['Slow your breathing for a minute', 'Ground yourself in what you can see, hear and feel', 'Practise a short relaxation or mindfulness exercise'],
    links: [
      { label: '4-7-8 Breathing Exercise', to: '/resources/r/4-7-8-breathing-exercise' },
      { label: 'The 5-4-3-2-1 Grounding Technique', to: '/resources/r/5-4-3-2-1-grounding-technique' },
      { label: 'A Simple Mindfulness Practice', to: '/resources/r/a-simple-mindfulness-practice' },
      { label: 'Guided 4-7-8 Breathing (audio)', to: '/resources/r/guided-breathing-478' },
    ],
  },
  stress: {
    title: 'For stress',
    tips: ['Break big tasks into small steps', 'Take short breaks and rest properly', 'Move your body — a walk or stretching helps'],
    links: [
      { label: 'Managing Everyday Stress', to: '/resources/r/managing-everyday-stress' },
      { label: 'Balancing School, Work and Rest', to: '/resources/r/balancing-school-work-and-rest' },
      { label: 'Progressive Muscle Relaxation', to: '/resources/r/progressive-muscle-relaxation' },
      { label: 'Building a Healthy Sleep Routine', to: '/resources/r/healthy-sleep-routine' },
    ],
  },
};

export const fmtMonth = (period) => new Date(`${period}-15T12:00:00+08:00`).toLocaleDateString(dateLocale(), { month: 'long', year: 'numeric', timeZone: 'Asia/Manila' });
export const fmtShortMonth = (period) => new Date(`${period}-15T12:00:00+08:00`).toLocaleDateString(dateLocale(), { month: 'short', year: '2-digit', timeZone: 'Asia/Manila' });
