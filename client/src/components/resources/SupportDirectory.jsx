import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  IconPhone, IconMail, IconWorld, IconBrandFacebook, IconMapPin, IconClock, IconShieldCheck, IconSearch, IconExternalLink, IconCalendarPlus, IconAlertTriangle,
} from '@tabler/icons-react';
import { getJson } from '../../utils/resourceApi';

const TYPE_LABEL = {
  crisis_hotline: 'Crisis hotline', hospital: 'Hospital', clinic: 'Clinic / facility', online: 'Online counseling',
  government_service: 'Government service', organization: 'Organization',
};
const CLASS_LABEL = { government: 'Government', private: 'Private', non_profit: 'Non-profit', foundation: 'Foundation' };
const MODE_LABEL = { face_to_face: 'Face-to-face', online: 'Online', hybrid: 'Online & face-to-face', phone: 'By phone' };
const fmtDate = (d) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
const telHref = (p) => `tel:${p.replace(/[^\d+]/g, '')}`;

function Select({ label, value, onChange, options }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-brand-ink/55 min-w-0">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className="w-full rounded-xl border border-brand-ink/15 bg-white px-3 py-2 text-sm text-brand-ink focus:outline-none focus:ring-2 focus:ring-brand-primary/40">
        <option value="">All</option>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

// Verified mental health services. Every listing shows where it was verified and when.
function SupportDirectory({ initialQuery = '' }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [f, setF] = useState({ q: initialQuery, region: '', place: '', type: '', sector: '', cost: '', mode: '' });
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v, ...(k === 'region' ? { place: '' } : {}) }));

  useEffect(() => {
    getJson('/support-directory').then(({ data, error: e }) => (e ? setError(e) : setRows(data)));
  }, []);

  const opts = useMemo(() => {
    const list = rows || [];
    const uniq = (xs) => [...new Set(xs.filter(Boolean))].sort();
    const regions = uniq(list.map((r) => r.region));
    const places = uniq(list.filter((r) => !f.region || r.region === f.region).flatMap((r) => [r.city && r.province ? `${r.city}, ${r.province}` : r.city || r.province]));
    const types = uniq(list.flatMap((r) => r.categories || []));
    const sectors = uniq(list.map((r) => r.classification));
    return { regions, places, types, sectors };
  }, [rows, f.region]);

  const visible = useMemo(() => (rows || []).filter((r) => {
    if (f.region && r.region !== f.region) return false;
    if (f.place && (r.city && r.province ? `${r.city}, ${r.province}` : r.city || r.province) !== f.place) return false;
    if (f.type && !(r.categories || []).includes(f.type)) return false;
    if (f.sector && r.classification !== f.sector) return false;
    if (f.cost === 'free' && !r.is_free) return false;
    if (f.cost === 'paid' && r.is_free) return false;
    if (f.mode === 'online' && !['online', 'hybrid', 'phone'].includes(r.mode)) return false;
    if (f.mode === 'face_to_face' && !['face_to_face', 'hybrid'].includes(r.mode)) return false;
    if (f.q) {
      const hay = [r.name, r.city, r.province, r.region, r.address, (r.services || []).join(' '), (r.categories || []).map((c) => TYPE_LABEL[c]).join(' ')].join(' ').toLowerCase();
      if (!hay.includes(f.q.toLowerCase().trim())) return false;
    }
    return true;
  }).sort((a, b) => Number((b.categories || []).includes('crisis_hotline')) - Number((a.categories || []).includes('crisis_hotline'))
    || Number(/Central Visayas/.test(b.region || '')) - Number(/Central Visayas/.test(a.region || ''))
    || a.name.localeCompare(b.name)), [rows, f]);

  const active = Object.entries(f).some(([k, v]) => k !== 'q' && v);

  return (
    <div>
      <div className="rounded-2xl bg-brand-surface border border-brand-ink/[0.06] shadow-sm p-4 sm:p-5">
        <label className="relative block">
          <span className="sr-only">Search services</span>
          <IconSearch size={17} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-brand-ink/40" />
          <input value={f.q} onChange={(e) => set('q')(e.target.value)} placeholder="Search by name, city or service" className="w-full rounded-xl border border-brand-ink/15 pl-10 pr-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-primary/40" />
        </label>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3 mt-3">
          <Select label="Region" value={f.region} onChange={set('region')} options={opts.regions.map((r) => [r, r])} />
          <Select label="Province or city" value={f.place} onChange={set('place')} options={opts.places.map((p) => [p, p])} />
          <Select label="Type of service" value={f.type} onChange={set('type')} options={opts.types.map((t) => [t, TYPE_LABEL[t] || t])} />
          <Select label="Government or private" value={f.sector} onChange={set('sector')} options={opts.sectors.map((s) => [s, CLASS_LABEL[s] || s])} />
          <Select label="Cost" value={f.cost} onChange={set('cost')} options={[['free', 'Free'], ['paid', 'Paid / PhilHealth / HMO']]} />
          <Select label="Online or face-to-face" value={f.mode} onChange={set('mode')} options={[['online', 'Online or by phone'], ['face_to_face', 'Face-to-face']]} />
        </div>
        {active && (
          <button type="button" onClick={() => setF({ q: f.q, region: '', place: '', type: '', sector: '', cost: '', mode: '' })} className="mt-3 text-xs font-medium text-brand-primary hover:underline">Clear filters</button>
        )}
      </div>

      <Link to="/booking" className="mt-4 flex items-center gap-3 rounded-2xl bg-brand-primary text-white px-5 py-4 hover:bg-brand-primary-dark transition-colors">
        <IconCalendarPlus size={22} className="shrink-0" />
        <span className="text-sm"><span className="font-semibold">Talk to a licensed psychologist on OpenUp.</span> <span className="text-white/80">Book an online counseling session.</span></span>
      </Link>

      {error && <p className="text-sm text-red-600 mt-5">{error}</p>}
      {!rows && !error && <p className="text-sm text-brand-ink/50 mt-5">Loading services…</p>}
      {rows && (
        <p className="text-sm text-brand-ink/55 mt-5" aria-live="polite">
          Showing {visible.length} of {rows.length} verified {rows.length === 1 ? 'service' : 'services'}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-2 mt-3">
        {visible.map((r) => {
          const crisis = (r.categories || []).includes('crisis_hotline');
          return (
            <article key={r.provider_id} className={`rounded-2xl border shadow-sm p-5 flex flex-col transition-shadow hover:shadow-md ${crisis ? 'bg-rose-50/70 border-rose-200' : 'bg-brand-surface border-brand-ink/[0.06]'}`}>
              <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
                {(r.categories || []).map((c) => (
                  <span key={c} className={`rounded-full px-2 py-0.5 ${c === 'crisis_hotline' ? 'bg-rose-600 text-white' : 'bg-[#E6F0FA] text-[#2F6FA8]'}`}>{TYPE_LABEL[c] || c}</span>
                ))}
                <span className="rounded-full px-2 py-0.5 bg-brand-ink/5 text-brand-ink/60">{CLASS_LABEL[r.classification] || r.classification}</span>
                <span className={`rounded-full px-2 py-0.5 ${r.is_free ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}>{r.is_free ? 'Free' : (r.payment || []).join(', ') || 'Paid'}</span>
                <span className="rounded-full px-2 py-0.5 bg-brand-ink/5 text-brand-ink/60">{MODE_LABEL[r.mode] || r.mode}</span>
              </div>
              <h3 className="font-semibold text-[15px] leading-snug mt-2.5">{r.name}</h3>
              <div className="text-sm text-brand-ink/65 mt-2 space-y-1.5">
                {(r.address || r.region) && (
                  <p className="flex gap-2"><IconMapPin size={16} className="shrink-0 mt-0.5 text-brand-ink/40" /><span>{r.address || ''}{r.address ? <br /> : null}<span className="text-brand-ink/45">{r.region}</span></span></p>
                )}
                {r.hours && <p className="flex gap-2"><IconClock size={16} className="shrink-0 mt-0.5 text-brand-ink/40" />{r.hours}</p>}
                {(r.phones || []).length > 0 && (
                  <p className="flex gap-2 flex-wrap items-center"><IconPhone size={16} className="shrink-0 text-brand-ink/40" />
                    {r.phones.map((p, i) => <a key={p} href={telHref(p)} className="font-semibold text-brand-primary hover:underline">{p}{i < r.phones.length - 1 ? ',' : ''}</a>)}
                  </p>
                )}
                {r.email && <p className="flex gap-2 min-w-0"><IconMail size={16} className="shrink-0 mt-0.5 text-brand-ink/40" /><a href={`mailto:${r.email}`} className="text-brand-primary hover:underline break-all">{r.email}</a></p>}
                {(r.website || r.facebook) && (
                  <p className="flex gap-3 flex-wrap">
                    {r.website && <a href={r.website} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand-primary hover:underline"><IconWorld size={15} /> Website</a>}
                    {r.facebook && <a href={r.facebook} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand-primary hover:underline"><IconBrandFacebook size={15} /> Facebook</a>}
                  </p>
                )}
                {r.notes && <p className="text-xs text-brand-ink/55 leading-relaxed pt-1">{r.notes}</p>}
              </div>
              {(r.services || []).length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-3">
                  {r.services.map((s) => <span key={s} className="text-[11px] rounded-full border border-brand-ink/10 px-2 py-0.5 text-brand-ink/60">{s}</span>)}
                </div>
              )}
              <div className="flex-1" />
              <div className="pt-3 mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-brand-ink/50 border-t border-brand-ink/[0.06]">
                <IconShieldCheck size={14} className="text-emerald-600" />
                <span>Source: {r.source_name}</span>
                <span>·</span>
                <span>Verified {fmtDate(r.last_verified)}</span>
                <a href={r.source_url} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 text-brand-primary hover:underline">View source <IconExternalLink size={12} /></a>
              </div>
            </article>
          );
        })}
      </div>
      {rows && visible.length === 0 && <p className="text-sm text-brand-ink/55 mt-4">No services match these filters. Try clearing a filter or searching a nearby city.</p>}

      <p className="flex gap-2 text-xs text-brand-ink/50 mt-6 leading-relaxed">
        <IconAlertTriangle size={15} className="shrink-0 mt-0.5" />
        Listings come from verified public sources and show when they were last checked. Hours, fees and contact details can change, so please call ahead to confirm. Being listed here is not an endorsement by OpenUp.
      </p>
    </div>
  );
}

export default SupportDirectory;
