import { useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, Marker, Circle, ZoomControl, useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MAP_LEVELS, levelOf } from '../utils/mapLevels';
import { Map as MapIcon, Satellite, LocateFixed, X, Users, UserCheck, AlertTriangle, HeartPulse, TrendingUp, TrendingDown, Minus, ArrowRight, ShieldCheck } from 'lucide-react';

// Interactive city-wide heatmap (Leaflet + OpenStreetMap / Esri imagery).
// Every pin is one barangay coloured by its monitoring level from the server
// (GET /lgu/citywide-overview). Aggregated totals only -- never a resident.
// Barangays with too few monitored residents show "Too few to rate" and no
// counts (the server already withholds them).

const LEGEND = ['critical', 'high', 'moderate', 'mild', 'low', 'no_data'];

const TILES = {
  map: {
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  },
  satellite: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics',
    maxZoom: 19,
  },
};
const LABELS = 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';

const iconCache = new Map();
function pinIcon(band, { selected, mine }) {
  const k = `${band}|${selected}|${mine}`;
  if (iconCache.has(k)) return iconCache.get(k);
  const c = (MAP_LEVELS[band] || MAP_LEVELS.no_data).color;
  const s = selected ? 1.25 : 1;
  const w = Math.round(30 * s); const h = Math.round(40 * s);
  const inner = band === 'limited'
    ? '<text x="15" y="19" text-anchor="middle" font-size="11" font-weight="700" fill="#6b7280" font-family="system-ui">?</text>'
    : mine ? '<path d="M15 9.2l1.7 3.5 3.8.5-2.8 2.6.7 3.8L15 17.8l-3.4 1.8.7-3.8-2.8-2.6 3.8-.5z" fill="' + c + '"/>' : `<circle cx="15" cy="15" r="4.2" fill="${c}"/>`;
  const html = `<svg width="${w}" height="${h}" viewBox="0 0 30 40" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))">
    <path d="M15 1C7.3 1 1 7.1 1 14.8 1 25 15 39 15 39s14-14 14-24.2C29 7.1 22.7 1 15 1z" fill="${c}" stroke="${selected ? '#0f172a' : '#ffffff'}" stroke-width="${selected ? 2.2 : 1.6}"/>
    <circle cx="15" cy="15" r="7.5" fill="#ffffff"/>${inner}</svg>`;
  const icon = L.divIcon({ html, className: 'openup-pin', iconSize: [w, h], iconAnchor: [w / 2, h], popupAnchor: [0, -h] });
  iconCache.set(k, icon);
  return icon;
}

// Fits all pins on first load; flies to a barangay only when the user picks one.
function MapController({ points, flyTarget, fitKey }) {
  const map = useMap();
  const fitted = useRef(null);
  useEffect(() => {
    if (!points.length || fitted.current === fitKey) return;
    fitted.current = fitKey;
    map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng])), { padding: [40, 40], maxZoom: 13 });
  }, [map, points, fitKey]);
  useEffect(() => {
    if (flyTarget?.lat == null) return;
    map.flyTo([flyTarget.lat, flyTarget.lng], Math.max(map.getZoom(), 13), { duration: 0.6 });
  }, [map, flyTarget?.barangay_id, flyTarget?.lat, flyTarget?.lng, flyTarget?.n]);
  return null;
}

function FitButton({ points }) {
  const map = useMap();
  return (
    <button
      type="button" aria-label="Show all barangays" title="Show all barangays"
      onClick={() => points.length && map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng])), { padding: [40, 40], maxZoom: 13 })}
      className="leaflet-bar border-0! shadow-md! bg-white w-[34px] h-[34px] rounded-lg flex items-center justify-center text-slate-700 hover:bg-slate-50"
    >
      <LocateFixed size={17} />
    </button>
  );
}


// The selected barangay's aggregated figures (side panel and mobile bottom sheet).
const AGE_ROWS = [['minor', 'Minors (15–17)', '#7c3aed'], ['adult', 'Adults (18–55)', '#0284c7'], ['senior', 'Seniors (56+)', '#0f766e'], ['unclassified', 'Unclassified', '#9ca3af']];

// Age groups of the selected barangay (aggregated; small groups hidden).
function AgeBlock({ age, min }) {
  if (!age) return null;
  return (
    <div className="mt-4 rounded-2xl border border-brand-ink/8 p-3">
      <p className="text-sm font-semibold">Age groups</p>
      <ul className="mt-2 space-y-1.5">
        {AGE_ROWS.map(([k, label, color]) => {
          const g = age.groups[k];
          const reg = g.registered == null ? `Fewer than ${min}` : g.registered;
          const risk = k === 'unclassified' ? 'no birthdate on file' : g.suppressed ? 'too few to rate' : g.hc_pct == null ? 'no check-ins' : `${g.hc_pct}% High + Critical`;
          return (
            <li key={k} className="flex items-center gap-2 text-xs">
              <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color }} aria-hidden="true" />
              <span className="flex-1 min-w-0 truncate text-brand-ink/70">{label}</span>
              <span className="font-semibold">{reg}</span>
              <span className={`w-28 text-right ${g.hc_pct > 0 ? 'text-red-600' : 'text-brand-ink/45'}`}>{risk}</span>
            </li>
          );
        })}
      </ul>
      {age.most_affected && <p className="text-[11px] text-brand-ink/60 mt-2">Most affected: <b>{age.most_affected.label}</b> ({age.most_affected.hc_pct}% High + Critical)</p>}
    </div>
  );
}

export function BarangayDetail({ b, noun, isMine, onOpenMine, onClose, age, minGroup = 5 }) {
  const lvl = levelOf(b);
  const hidden = b.risk_band === 'limited';
  const noData = b.risk_band === 'no_data';
  const rate = b.flagged_rate;
  const wellness = rate != null ? 100 - rate : null;
  const cur = b.current_assessment_flag_rate; const prev = b.previous_flagged_rate;
  const diff = cur != null && prev != null ? cur - prev : null;
  const Trend = diff == null ? Minus : diff > 0 ? TrendingUp : diff < 0 ? TrendingDown : Minus;
  const rows = [
    { icon: Users, label: 'Registered residents', value: b.resident_count },
    { icon: UserCheck, label: 'Monitored residents', value: hidden ? `Fewer than ${b.min_group_size}` : b.monitored_count },
    { icon: AlertTriangle, label: 'Flagged residents', value: hidden ? 'Hidden (too few)' : noData ? '—' : b.high_risk_count },
    { icon: HeartPulse, label: 'Risk percentage', value: rate != null ? `${rate}%` : '—' },
  ];
  return (
    <div>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs text-brand-ink/50">{b.city || 'Barangay'}{isMine ? ' · your barangay' : ''}</p>
          <h3 className="font-display text-xl font-semibold truncate flex items-center gap-2">
            <span className="w-3 h-3 rounded-full shrink-0" style={{ background: lvl.color }} aria-hidden="true" /> {b.name}
          </h3>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${lvl.badge}`}>{lvl.label}{['high', 'critical'].includes(b.risk_band) ? ' risk' : ''}</span>
          {onClose && <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-brand-ink/50 hover:text-brand-ink"><X size={18} /></button>}
        </div>
      </div>

      <div className="mt-4 rounded-2xl bg-brand-bg p-4 flex items-center gap-4">
        <div className="relative w-20 h-20 shrink-0" aria-hidden="true">
          <svg viewBox="0 0 36 36" className="w-20 h-20 -rotate-90">
            <circle cx="18" cy="18" r="15.5" fill="none" stroke="#e5e7eb" strokeWidth="4" />
            {wellness != null && <circle cx="18" cy="18" r="15.5" fill="none" stroke={lvl.color} strokeWidth="4" strokeLinecap="round" strokeDasharray={`${(wellness / 100) * 97.4} 97.4`} />}
          </svg>
          <span className="absolute inset-0 flex items-center justify-center font-display text-lg font-semibold">{wellness != null ? `${wellness}%` : '—'}</span>
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold">Wellness level</p>
          <p className="text-xs text-brand-ink/60 mt-0.5 leading-relaxed">
            {wellness != null ? `Share of monitored residents not flagged this ${noun}.`
              : hidden ? `Fewer than ${b.min_group_size} residents were monitored, so this barangay isn't rated (to protect privacy).`
                : `No resident checked in or took a wellness check this ${noun}. This is not the same as no distress.`}
          </p>
        </div>
      </div>

      <dl className="mt-4 divide-y divide-brand-ink/8">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center justify-between gap-3 py-2.5 text-sm">
            <dt className="flex items-center gap-2 text-brand-ink/65"><r.icon size={16} className="text-brand-primary shrink-0" /> {r.label}</dt>
            <dd className="font-semibold text-right">{r.value}</dd>
          </div>
        ))}
        <div className="flex items-center justify-between gap-3 py-2.5 text-sm">
          <dt className="flex items-center gap-2 text-brand-ink/65"><Trend size={16} className="text-brand-primary shrink-0" /> Vs previous {noun}</dt>
          <dd className="font-semibold text-right">
            {diff == null ? <span className="text-brand-ink/45 font-normal text-xs">Not enough data to compare</span>
              : <span className={diff > 0 ? 'text-red-600' : diff < 0 ? 'text-green-700' : ''}>{diff > 0 ? '+' : ''}{diff} pts <span className="text-brand-ink/45 font-normal text-xs">({prev}% → {cur}%)</span></span>}
          </dd>
        </div>
      </dl>
      {diff != null && <p className="text-[11px] text-brand-ink/45">Change in the share of monitored residents whose wellness check raised a safety flag.</p>}

      <AgeBlock age={age} min={minGroup} />

      {isMine && onOpenMine && (
        <button type="button" onClick={onOpenMine} className="mt-4 w-full inline-flex items-center justify-center gap-2 text-sm font-semibold py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">
          View your barangay's details <ArrowRight size={16} />
        </button>
      )}
      <p className="mt-3 text-[11px] text-brand-ink/45 flex items-start gap-1.5"><ShieldCheck size={13} className="shrink-0 mt-px" /> Totals only. No resident names, assessments, journals or records are shown.</p>
    </div>
  );
}

function CitywideMap({ list, visibleIds, selectedId, onSelect, mineId, fitKey, flyTo }) {
  const [layer, setLayer] = useState('map');
  const points = useMemo(() => list.filter((b) => b.lat != null && b.lng != null), [list]);
  const shown = points.filter((b) => !visibleIds || visibleIds.has(b.barangay_id));
  const selected = points.find((b) => b.barangay_id === selectedId) || null;
  const tile = TILES[layer];

  return (
    <div className="relative isolate rounded-2xl overflow-hidden h-[420px] sm:h-[480px] lg:h-[560px] bg-slate-100">
      <MapContainer center={[10.33, 123.88]} zoom={12} zoomControl={false} scrollWheelZoom className="w-full h-full" attributionControl>
        <TileLayer key={layer} url={tile.url} attribution={tile.attribution} maxZoom={tile.maxZoom} />
        {layer === 'satellite' && <TileLayer url={LABELS} attribution="" maxZoom={19} />}
        <ZoomControl position="topleft" />
        <MapController points={points} flyTarget={flyTo ? { ...points.find((p) => p.barangay_id === flyTo.id), n: flyTo.n } : null} fitKey={fitKey} />
        {selected && (
          <Circle center={[selected.lat, selected.lng]} radius={700} pathOptions={{ color: levelOf(selected).color, fillColor: levelOf(selected).color, fillOpacity: 0.18, weight: 1.5 }} />
        )}
        {shown.map((b) => (
          <Marker
            key={b.barangay_id}
            position={[b.lat, b.lng]}
            title={`${b.name}: ${levelOf(b).label}`}
            alt={`${b.name}, ${levelOf(b).label}`}
            icon={pinIcon(b.risk_band, { selected: b.barangay_id === selectedId, mine: b.barangay_id === mineId })}
            zIndexOffset={b.barangay_id === selectedId ? 1000 : 0}
            eventHandlers={{ click: () => onSelect(b.barangay_id) }}
          />
        ))}
        <div className="leaflet-top leaflet-left" style={{ top: 84 }}>
          <div className="leaflet-control ml-[10px]"><FitButton points={points} /></div>
        </div>
      </MapContainer>

      {/* Map / Satellite */}
      <div className="absolute top-3 right-3 z-[500] flex rounded-full bg-white shadow-md p-1 text-xs font-medium">
        {[['map', 'Map', MapIcon], ['satellite', 'Satellite', Satellite]].map(([k, label, Icon]) => (
          <button key={k} type="button" onClick={() => setLayer(k)} aria-pressed={layer === k} className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full transition-colors ${layer === k ? 'bg-brand-primary text-white' : 'text-slate-700 hover:bg-slate-100'}`}>
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>

      {/* Permanent legend */}
      <div className="absolute left-3 bottom-6 z-[500] bg-white/95 rounded-xl shadow-md px-3 py-2.5 max-w-[calc(100%-1.5rem)]">
        <p className="text-[11px] font-semibold text-slate-800 mb-1.5">Risk level</p>
        <ul className="grid grid-cols-3 sm:flex sm:flex-wrap gap-x-3 gap-y-1">
          {LEGEND.map((k) => (
            <li key={k} className="flex items-center gap-1.5 text-[11px] text-slate-700 whitespace-nowrap">
              <span className="w-2.5 h-2.5 rounded-full" style={{ background: MAP_LEVELS[k].color }} aria-hidden="true" />
              {k === 'no_data' ? 'No data / Too few' : MAP_LEVELS[k].label}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default CitywideMap;
