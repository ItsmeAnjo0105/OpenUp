import { getJson } from './resourceApi';

// Shared helpers for the age-based risk demographics (aggregates only).
export const AGE_GROUPS = ['minor', 'adult', 'senior'];
export const AGE_LABEL = { minor: 'Minors (15–17)', adult: 'Adults (18–55)', senior: 'Seniors (56+)', unclassified: 'Unclassified' };
export const AGE_SHORT = { minor: 'Minors', adult: 'Adults', senior: 'Seniors', unclassified: 'Unclassified' };
export const AGE_COLOR = { minor: '#7c3aed', adult: '#0284c7', senior: '#0f766e', all: '#475569' };
export const RISK_LEVELS = ['low', 'mild', 'moderate', 'high', 'critical'];
export const RISK_LABEL = { low: 'Low', mild: 'Mild', moderate: 'Moderate', high: 'High', critical: 'Critical' };
export const RISK_COLOR = { low: '#16a34a', mild: '#eab308', moderate: '#f97316', high: '#dc2626', critical: '#7f1d1d' };

export const shown = (v, suffix = '') => (v == null ? '—' : `${v}${suffix}`);
export const fewer = (min) => `Fewer than ${min}`;

// One export holding the five age reports, from the same aggregated data as the dashboard.
export function ageReportBuilder(endpoint, orgOf) {
  return async (range) => {
    const { data: d, error } = await getJson(`${endpoint}${endpoint.includes('?') ? '&' : '?'}from=${range.from}&to=${range.to}`);
    if (error) return { error };
    const s = d.summary;
    const min = d.min_group_size;
    const g = (k) => s.groups[k];
    const regCell = (k) => (g(k).registered == null ? fewer(min) : g(k).registered);
    const hidden = (k) => g(k).suppressed;
    const rows1 = [...AGE_GROUPS, 'unclassified'].map((k) => [AGE_LABEL[k], regCell(k), shown(g(k).registered_pct, '%'), hidden(k) ? fewer(min) : g(k).monitored, hidden(k) ? '—' : shown(g(k).monitored_pct, '%')]);
    const rows2 = AGE_GROUPS.map((k) => (hidden(k) || !g(k).levels
      ? [AGE_LABEL[k], ...RISK_LEVELS.map(() => hidden(k) ? 'Hidden' : '—'), '—', '—']
      : [AGE_LABEL[k], ...RISK_LEVELS.map((l) => `${g(k).levels[l].count} (${g(k).levels[l].pct ?? 0}%)`), g(k).flagged, shown(g(k).hc_pct, '%')]));
    const ranked = (d.barangays || []).filter((b) => b.hc_pct != null).sort((a, b) => b.hc_pct - a.hc_pct);
    const tables = [
      { heading: 'Age Group Demographics', columns: ['Age group', 'Registered', '% of registered', 'Monitored', '% of monitored'], rows: rows1, numeric: [1, 3] },
      { heading: 'Mental Health Risk by Age Group', columns: ['Age group', ...RISK_LEVELS.map((l) => RISK_LABEL[l]), 'Flagged', 'High + Critical %'], rows: rows2 },
      { heading: 'Age Group Wellness Trends (High + Critical %)', columns: ['Period', 'All monitored', ...AGE_GROUPS.map((k) => AGE_SHORT[k])], rows: d.trend.map((t) => [t.label, shown(t.all, '%'), ...AGE_GROUPS.map((k) => shown(t[k], '%'))]) },
    ];
    if (d.barangays) {
      tables.push({
        heading: 'Most At-Risk Barangays',
        columns: ['Barangay', 'Registered', 'Monitored', 'Flagged', 'High + Critical %', 'Most affected age group', 'Change vs previous (pts)'],
        rows: ranked.map((b) => [b.name, b.registered, b.monitored, b.flagged, `${b.hc_pct}%`, b.most_affected?.label || '—', b.change == null ? '—' : `${b.change > 0 ? '+' : ''}${b.change}`]),
        numeric: [1, 2, 3],
      });
      tables.push({
        heading: 'Barangay Demographic Comparison',
        columns: ['Barangay', 'Registered', ...AGE_GROUPS.map((k) => `${AGE_SHORT[k]} (H+C %)`), 'Unclassified'],
        rows: d.barangays.map((b) => [b.name, b.registered, ...AGE_GROUPS.map((k) => {
          const x = b.groups[k];
          if (x.registered == null) return `${fewer(min)} registered`;
          if (!x.registered) return '0';
          return `${x.registered} (${x.suppressed ? 'too few to rate' : x.hc_pct == null ? 'no data' : `${x.hc_pct}%`})`;
        }), b.groups.unclassified.registered]),
        numeric: [1],
      });
    }
    return {
      report: {
        title: 'Age & Mental Health Risk Demographics Report',
        org: orgOf ? orgOf(d) : '',
        summary: [
          ['Registered residents', String(s.registered)],
          ['Monitored residents', s.monitored == null ? fewer(min) : String(s.monitored)],
          ['High + Critical (all monitored)', shown(s.hc_pct, '%')],
          ['Most affected age group', s.most_affected ? `${AGE_SHORT[s.most_affected.group]} (${s.most_affected.hc_pct}%)` : 'Not enough data'],
        ],
        sections: s.recommendations.map((r) => ({ heading: `Suggested program: ${r.program}`, body: r.reason })),
        tables,
        footer: `Aggregated totals only. Age groups come from registered birthdates; residents without one are "Unclassified". Groups with fewer than ${min} monitored residents are hidden (minors' per-barangay breakdowns need ${min * 2}). Risk levels are monitoring signals from wellness checks and safety flags, not diagnoses.`,
      },
    };
  };
}
