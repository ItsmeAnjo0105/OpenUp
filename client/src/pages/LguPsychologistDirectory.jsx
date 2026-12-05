import { useEffect, useMemo, useState } from 'react';
import {
  IconStethoscope, IconSearch, IconUsers, IconX, IconCircleCheck, IconUserHeart, IconHeadphones, IconMapPin, IconRefresh, IconChevronRight,
} from '@tabler/icons-react';
import LguLayout from '../components/LguLayout';
import LguTopBar from '../components/LguTopBar';
import ExportReportButton from '../components/ExportReportButton';
import { buildPsychologists } from '../utils/lguReports';
import PsychologistProfileModal from '../components/PsychologistProfileModal';
import { AvailabilityTag } from '../components/PsychologistCard';
import { API_URL, authHeader } from '../config';
import { avatarColorFor } from '../utils/avatar';
import { playHover, playClick } from '../utils/sound';

// Every verified psychologist residents can book, with live availability and
// how many of THIS barangay's residents each one has worked with (counts only).
const SORTS = [['available', 'Available first'], ['engaged', 'Most of your residents'], ['name', 'Name (A–Z)'], ['price_low', 'Lowest fee'], ['price_high', 'Highest fee']];
const MODE = { online: { icon: IconHeadphones, label: 'Online' }, face_to_face: { icon: IconMapPin, label: 'Face-to-face' } };

function Stat({ icon, tint, label, value }) {
  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-4 flex items-center gap-3">
      <span className={`w-10 h-10 rounded-xl flex items-center justify-center ${tint}`}>{icon}</span>
      <div>
        <p className="text-2xl font-semibold leading-none tabular-nums">{value}</p>
        <p className="text-xs text-brand-ink/55 mt-1">{label}</p>
      </div>
    </div>
  );
}

function DirectoryCard({ p, eng, onView }) {
  const name = p.User?.name || `Psychologist #${p.psychologist_id}`;
  const specialties = p.specialties || [];
  const modes = (p.consultation_types || []).filter((m) => MODE[m]);
  return (
    <button type="button" onClick={() => onView(p)} onMouseEnter={playHover}
      className="group text-left bg-brand-surface rounded-2xl shadow-sm p-5 border border-transparent hover:border-brand-primary/30 hover:shadow-md transition flex flex-col">
      <div className="flex items-start gap-3">
        {p.profile_photo_url
          ? <img src={p.profile_photo_url} alt="" className="w-12 h-12 rounded-full object-cover shrink-0" />
          : <span className={`w-12 h-12 rounded-full flex items-center justify-center text-base font-semibold text-white shrink-0 ${avatarColorFor(name)}`}>{name[0]?.toUpperCase()}</span>}
        <div className="min-w-0 flex-1">
          <p className="font-semibold truncate group-hover:text-brand-primary">{name}</p>
          <p className="text-xs text-brand-ink/55 truncate">{p.credentials || 'Psychologist'}</p>
          <div className="mt-1.5"><AvailabilityTag status={p.availability_status} /></div>
        </div>
      </div>
      <div className="flex flex-wrap gap-1 mt-3 min-h-[22px]">
        {specialties.slice(0, 3).map((s) => <span key={s} className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-brand-primary/10 text-brand-primary">{s}</span>)}
        {specialties.length > 3 && <span className="text-[11px] text-brand-ink/45 px-1">+{specialties.length - 3}</span>}
        {specialties.length === 0 && <span className="text-[11px] text-brand-ink/40">No specialties listed</span>}
      </div>
      <div className="flex-1" />
      <div className="mt-4 pt-3 border-t border-brand-ink/[0.06] flex items-center justify-between gap-2 text-xs">
        <span className={eng?.residents ? 'text-emerald-700 font-medium flex items-center gap-1' : 'text-brand-ink/45 flex items-center gap-1'}>
          <IconUserHeart size={14} /> {eng?.residents ? `${eng.residents} of your resident${eng.residents === 1 ? '' : 's'}` : 'None of your residents yet'}
        </span>
        <span className="font-semibold text-sm text-brand-ink">₱{Number(p.session_price || 0).toLocaleString()}</span>
      </div>
      <div className="flex items-center justify-between mt-2 text-[11px] text-brand-ink/50">
        <span className="flex items-center gap-2">
          {(modes.length ? modes : ['online']).map((m) => { const I = MODE[m].icon; return <span key={m} className="inline-flex items-center gap-0.5"><I size={12} />{MODE[m].label}</span>; })}
          {p.years_experience != null && <span>· {p.years_experience}+ yrs</span>}
        </span>
        <span className="inline-flex items-center text-brand-primary font-medium opacity-0 group-hover:opacity-100 transition-opacity">View <IconChevronRight size={13} /></span>
      </div>
    </button>
  );
}

function LguPsychologistDirectory() {
  const [psychologists, setPsychologists] = useState(null);
  const [engagement, setEngagement] = useState({});
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [search, setSearch] = useState('');
  const [specialty, setSpecialty] = useState('All');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [sort, setSort] = useState('available');
  const [viewId, setViewId] = useState(null);

  useEffect(() => {
    let alive = true;
    fetch(`${API_URL}/psychologists`)
      .then((res) => res.json().then((body) => ({ ok: res.ok, body })))
      .then(({ ok, body }) => { if (alive) { if (ok && Array.isArray(body)) { setPsychologists(body); setError(''); } else setError(body?.error || 'Could not load the directory.'); } })
      .catch(() => { if (alive) setError('Could not reach the server.'); });
    fetch(`${API_URL}/lgu/me/psychologist-engagement`, { headers: authHeader() })
      .then((res) => (res.ok ? res.json() : {}))
      .then((d) => { if (alive) setEngagement(d || {}); })
      .catch(() => {});
    return () => { alive = false; };
  }, [tick]);

  const list = useMemo(() => psychologists || [], [psychologists]);
  const specialties = useMemo(() => ['All', ...[...new Set(list.flatMap((p) => p.specialties || []))].sort()], [list]);
  const isAvail = (p) => p.availability_status?.state === 'available' && !p.availability_status?.in_session;

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const filtered = list.filter((p) => {
      if (specialty !== 'All' && !(p.specialties || []).includes(specialty)) return false;
      if (availableOnly && !isAvail(p)) return false;
      return !needle || `${p.User?.name || ''} ${p.credentials || ''} ${(p.specialties || []).join(' ')}`.toLowerCase().includes(needle);
    });
    const eng = (p) => engagement[p.psychologist_id]?.residents || 0;
    const nm = (p) => p.User?.name || '';
    const cmp = {
      available: (a, b) => Number(isAvail(b)) - Number(isAvail(a)) || nm(a).localeCompare(nm(b)),
      engaged: (a, b) => eng(b) - eng(a) || nm(a).localeCompare(nm(b)),
      name: (a, b) => nm(a).localeCompare(nm(b), 'en', { sensitivity: 'base' }),
      price_low: (a, b) => Number(a.session_price) - Number(b.session_price),
      price_high: (a, b) => Number(b.session_price) - Number(a.session_price),
    }[sort];
    return [...filtered].sort(cmp);
  }, [list, search, specialty, availableOnly, sort, engagement]);

  const availableCount = list.filter(isAvail).length;
  const servingCount = list.filter((p) => engagement[p.psychologist_id]?.residents).length;
  const viewing = viewId != null ? list.find((p) => p.psychologist_id === viewId) : null;
  const viewingEng = viewing ? engagement[viewing.psychologist_id] : null;

  return (
    <LguLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
            <IconStethoscope size={22} className="text-brand-primary" /> Psychologist Directory
          </h1>
          <p className="text-brand-ink/60 text-sm">Every verified psychologist available to residents on OpenUp.</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
          <ExportReportButton reportName="Psychologist Directory Report" auditKey="lgu-psychologists" periods={['custom', 'all']} build={buildPsychologists} />
          <LguTopBar />
        </div>
      </div>

      {error && (
        <div className="mt-5 bg-red-50 text-red-700 rounded-2xl p-4 flex items-center justify-between gap-3 text-sm">
          <span>{error}</span>
          <button type="button" onClick={() => setTick((x) => x + 1)} className="flex items-center gap-1.5 font-medium px-3 py-1.5 rounded-full bg-white ring-1 ring-red-200"><IconRefresh size={14} /> Try again</button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-6 mb-5">
        <Stat icon={<IconUsers size={19} />} tint="bg-brand-primary/10 text-brand-primary" label="Verified psychologists" value={psychologists ? list.length : '–'} />
        <Stat icon={<IconCircleCheck size={19} />} tint="bg-emerald-100 text-emerald-700" label="Available today" value={psychologists ? availableCount : '–'} />
        <Stat icon={<IconUserHeart size={19} />} tint="bg-violet-100 text-violet-700" label="Working with your residents" value={psychologists ? servingCount : '–'} />
      </div>

      <div className="flex flex-col md:flex-row gap-2 mb-3">
        <label className="relative flex-1">
          <span className="sr-only">Search psychologists</span>
          <IconSearch size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-brand-ink/40" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name, credentials, specialty…"
            className="w-full border border-brand-ink/15 rounded-full pl-10 pr-10 py-2.5 text-sm bg-brand-surface" />
          {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search" className="absolute right-4 top-1/2 -translate-y-1/2 text-brand-ink/40"><IconX size={15} /></button>}
        </label>
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort" className="rounded-full border border-brand-ink/15 bg-brand-surface px-4 py-2.5 text-sm">
          {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-5">
        {specialties.map((s) => (
          <button key={s} type="button" aria-pressed={specialty === s} onClick={() => { playClick(); setSpecialty(s); }}
            className={`text-xs font-medium px-3.5 py-1.5 rounded-full border transition-colors ${specialty === s ? 'bg-brand-primary text-white border-brand-primary' : 'border-brand-ink/15 text-brand-ink/70 hover:bg-brand-ink/5'}`}>{s}</button>
        ))}
        <button type="button" aria-pressed={availableOnly} onClick={() => setAvailableOnly((v) => !v)}
          className={`sm:ml-auto flex items-center gap-1.5 text-xs font-medium px-3.5 py-1.5 rounded-full border ${availableOnly ? 'bg-emerald-600 text-white border-emerald-600' : 'border-emerald-300 text-emerald-800 bg-emerald-50 hover:bg-emerald-100'}`}>
          <span className={`w-2 h-2 rounded-full ${availableOnly ? 'bg-white' : 'bg-emerald-500'}`} /> Available today
        </button>
      </div>

      {!psychologists && !error && <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">{[0, 1, 2].map((i) => <div key={i} className="h-48 rounded-2xl bg-brand-surface shadow-sm animate-pulse" />)}</div>}
      {psychologists && (visible.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-brand-ink/15 px-6 py-10 text-center text-sm text-brand-ink/55">
          {list.length === 0 ? 'No verified psychologists yet.' : 'No psychologists match these filters.'}
        </div>
      ) : (
        <>
          <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {visible.map((p) => <DirectoryCard key={p.psychologist_id} p={p} eng={engagement[p.psychologist_id]} onView={(x) => { playClick(); setViewId(x.psychologist_id); }} />)}
          </div>
          <p className="text-xs text-brand-ink/45 mt-3">Showing {visible.length} of {list.length} psychologists</p>
        </>
      ))}

      {viewing && (
        <PsychologistProfileModal
          psychologist={viewing}
          onClose={() => setViewId(null)}
          extra={(
            <section className="mt-5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-brand-ink/45 mb-2">With your residents</h3>
              <div className="grid grid-cols-3 gap-2">
                {[['Residents', viewingEng?.residents || 0], ['Completed sessions', viewingEng?.completed || 0], ['Upcoming', viewingEng?.upcoming || 0]].map(([l, v]) => (
                  <div key={l} className="rounded-xl bg-brand-bg/70 px-3 py-2.5">
                    <p className="text-[11px] text-brand-ink/50">{l}</p>
                    <p className="text-sm font-semibold mt-0.5 tabular-nums">{v}</p>
                  </div>
                ))}
              </div>
            </section>
          )}
        />
      )}
    </LguLayout>
  );
}

export default LguPsychologistDirectory;
