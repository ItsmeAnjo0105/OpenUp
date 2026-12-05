// DASS-21 scoring (Lovibond & Lovibond, 1995). Items are keyed by their
// official number (q1..q21); each is answered 0-3 for the past week.
// Each scale = sum of its 7 items x 2 (0-42), compared with the official
// severity cut-offs, which differ per scale.

const SCALE_ITEMS = {
  depression: [3, 5, 10, 13, 16, 17, 21],
  anxiety: [2, 4, 7, 9, 15, 19, 20],
  stress: [1, 6, 8, 11, 12, 14, 18],
};

// Upper bound (inclusive) of each band; anything above the last is extremely severe.
const CUTOFFS = {
  depression: [['normal', 9], ['mild', 13], ['moderate', 20], ['severe', 27]],
  anxiety: [['normal', 7], ['mild', 9], ['moderate', 14], ['severe', 19]],
  stress: [['normal', 14], ['mild', 18], ['moderate', 25], ['severe', 33]],
};

const SEVERITIES = ['normal', 'mild', 'moderate', 'severe', 'extremely_severe'];

function severityFor(scale, score) {
  for (const [label, max] of CUTOFFS[scale]) if (score <= max) return label;
  return 'extremely_severe';
}

// Validates the 21 answers. Returns { error } or { scores }.
function scoreDass21(answers) {
  if (!answers || typeof answers !== 'object') return { error: 'Please answer all 21 statements.' };
  for (let n = 1; n <= 21; n += 1) {
    const v = answers[`q${n}`];
    if (!Number.isInteger(v) || v < 0 || v > 3) return { error: 'Please answer all 21 statements.' };
  }
  const scores = {};
  for (const [scale, items] of Object.entries(SCALE_ITEMS)) {
    const raw = items.reduce((sum, n) => sum + answers[`q${n}`], 0);
    const score = raw * 2;
    scores[scale] = { raw, score, severity: severityFor(scale, score) };
  }
  return { scores };
}

// Barangay-level aggregates only know low / moderate / elevated:
// all normal -> low; any mild or moderate -> moderate; any severe+ -> elevated.
function overallBand(scores) {
  const worst = Math.max(...Object.values(scores).map((s) => SEVERITIES.indexOf(s.severity)));
  if (worst >= 3) return 'elevated';
  if (worst >= 1) return 'moderate';
  return 'low';
}

module.exports = { SCALE_ITEMS, CUTOFFS, SEVERITIES, severityFor, scoreDass21, overallBand };
