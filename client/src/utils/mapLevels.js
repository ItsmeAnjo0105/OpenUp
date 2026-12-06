// Heatmap pin colours per monitoring level (green -> dark red; grey = no data / too few).
export const MAP_LEVELS = {
  low: { label: 'Low', color: '#16a34a', badge: 'bg-green-100 text-green-800' },
  mild: { label: 'Mild', color: '#eab308', badge: 'bg-yellow-100 text-yellow-800' },
  moderate: { label: 'Moderate', color: '#f97316', badge: 'bg-orange-100 text-orange-800' },
  high: { label: 'High', color: '#dc2626', badge: 'bg-red-100 text-red-700' },
  critical: { label: 'Critical', color: '#7f1d1d', badge: 'bg-red-900 text-white' },
  limited: { label: 'Too few to rate', color: '#9ca3af', badge: 'bg-gray-100 text-gray-700' },
  no_data: { label: 'No data', color: '#9ca3af', badge: 'bg-gray-100 text-gray-600' },
};

export function levelOf(b) { return MAP_LEVELS[b?.risk_band] || MAP_LEVELS.no_data; }
