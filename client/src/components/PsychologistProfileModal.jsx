import { useEffect, useState } from 'react';
import {
  IconX, IconUser, IconRosetteDiscountCheck, IconStar, IconBriefcase, IconHeadphones, IconMapPin, IconClock,
  IconCalendarEvent, IconArrowRight, IconMessageCircle2, IconZoomIn,
} from '@tabler/icons-react';
import { AvailabilityTag, AvailabilityLine } from './PsychologistCard';

// A resident's fuller look at one psychologist before booking: large photo
// (tap to enlarge), credentials, full bio, every specialty, consultation types,
// fee and live availability, with Book / Message right here.
const MODE = {
  online: { icon: IconHeadphones, label: 'Online', hint: 'Audio call in OpenUp' },
  face_to_face: { icon: IconMapPin, label: 'Face-to-face', hint: 'In person' },
};

function Photo({ url, name, size, onZoom }) {
  const inner = url
    ? <img src={url} alt={name} className="w-full h-full object-cover" />
    : (
      <div className="w-full h-full flex items-center justify-center" style={{ background: 'linear-gradient(135deg, #5DCAA5 0%, #2b4d3f 100%)' }}>
        <IconUser size={size / 2.4} color="white" stroke={1.5} />
      </div>
    );
  if (!url) return <div className="rounded-full overflow-hidden ring-4 ring-white shadow-md" style={{ width: size, height: size }}>{inner}</div>;
  return (
    <button type="button" onClick={onZoom} aria-label="Enlarge profile photo"
      className="group relative rounded-full overflow-hidden ring-4 ring-white shadow-md focus-visible:outline-2 focus-visible:outline-brand-primary" style={{ width: size, height: size }}>
      {inner}
      <span className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
        <IconZoomIn size={22} className="text-white opacity-0 group-hover:opacity-100 transition-opacity" />
      </span>
    </button>
  );
}

// onBook / onMessage are optional (the barangay directory shows the profile
// without booking); `extra` renders above the buttons.
function PsychologistProfileModal({ psychologist: p, onClose, onBook, onMessage, extra = null }) {
  const [zoom, setZoom] = useState(false);
  const name = p.User?.name || `Psychologist #${p.psychologist_id}`;
  const modes = (p.consultation_types || []).filter((m) => MODE[m]);
  const shownModes = modes.length ? modes : ['online'];

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (zoom) setZoom(false); else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoom, onClose]);

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center px-4 py-6" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="psy-profile-name"
        className="bg-brand-surface rounded-2xl shadow-xl w-full max-w-lg max-h-[92dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        {/* Header band */}
        <div className="relative h-24 rounded-t-2xl" style={{ background: 'linear-gradient(120deg, #2b4d3f 0%, #3f7a63 60%, #5DCAA5 100%)' }}>
          <button type="button" onClick={onClose} aria-label="Close"
            className="absolute top-3 right-3 w-8 h-8 rounded-full bg-white/15 text-white hover:bg-white/25 flex items-center justify-center"><IconX size={18} /></button>
        </div>

        <div className="px-6 pb-6">
          <div className="flex items-end justify-between gap-3 -mt-12">
            <Photo url={p.profile_photo_url} name={name} size={96} onZoom={() => setZoom(true)} />
            <div className="pb-1"><AvailabilityTag status={p.availability_status} /></div>
          </div>

          <h2 id="psy-profile-name" className="font-display text-xl font-semibold mt-3">{name}</h2>
          {p.credentials && <p className="text-sm text-brand-ink/60">{p.credentials}</p>}
          <div className="flex flex-wrap items-center gap-2 mt-2">
            {p.is_verified && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-green-100 text-green-800">
                <IconRosetteDiscountCheck size={13} /> PRC verified
              </span>
            )}
            {p.rating != null && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-brand-ink/70">
                <IconStar size={13} fill="#E8A33D" color="#E8A33D" /> {Number(p.rating).toFixed(1)}
              </span>
            )}
          </div>

          {/* Quick facts */}
          <dl className={`grid gap-2 mt-5 ${p.years_experience != null ? 'grid-cols-3' : 'grid-cols-2'}`}>
            {p.years_experience != null && (
              <div className="rounded-xl bg-brand-bg/70 px-3 py-2.5">
                <dt className="text-[11px] text-brand-ink/50 flex items-center gap-1"><IconBriefcase size={12} /> Experience</dt>
                <dd className="text-sm font-semibold mt-0.5">{p.years_experience}+ yrs</dd>
              </div>
            )}
            <div className="rounded-xl bg-brand-bg/70 px-3 py-2.5">
              <dt className="text-[11px] text-brand-ink/50 flex items-center gap-1"><IconClock size={12} /> Session</dt>
              <dd className="text-sm font-semibold mt-0.5">1 hour</dd>
            </div>
            <div className="rounded-xl bg-brand-bg/70 px-3 py-2.5">
              <dt className="text-[11px] text-brand-ink/50">Fee</dt>
              <dd className="text-sm font-semibold mt-0.5">₱{Number(p.session_price).toLocaleString()}</dd>
            </div>
          </dl>

          {p.bio && (
            <section className="mt-5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-brand-ink/45 mb-1.5">About</h3>
              <p className="text-sm text-brand-ink/75 leading-relaxed whitespace-pre-line">{p.bio}</p>
            </section>
          )}

          {(p.specialties || []).length > 0 && (
            <section className="mt-5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-brand-ink/45 mb-2">Can help with</h3>
              <div className="flex flex-wrap gap-1.5">
                {p.specialties.map((tag) => (
                  <span key={tag} className="text-xs font-medium px-2.5 py-1 rounded-full" style={{ backgroundColor: 'rgba(93,202,165,0.18)', color: '#2b4d3f' }}>{tag}</span>
                ))}
              </div>
            </section>
          )}

          <section className="mt-5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-brand-ink/45 mb-2">Consultation</h3>
            <div className="flex flex-wrap gap-2">
              {shownModes.map((m) => {
                const Icon = MODE[m].icon;
                return (
                  <span key={m} className="inline-flex items-center gap-2 text-sm rounded-xl border border-brand-ink/10 px-3 py-2">
                    <Icon size={16} className="text-brand-primary" />
                    <span><span className="font-medium">{MODE[m].label}</span> <span className="text-xs text-brand-ink/50">· {MODE[m].hint}</span></span>
                  </span>
                );
              })}
            </div>
          </section>

          <section className="mt-5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-brand-ink/45 mb-0">Availability</h3>
            <AvailabilityLine status={p.availability_status} />
          </section>

          {extra}

          {onBook && onMessage && <div className="flex items-center gap-2 mt-6">
            <button type="button" onClick={() => onMessage(p)} aria-label="Send a message before booking" title="Ask a question before booking"
              className="shrink-0 h-11 px-4 flex items-center gap-1.5 rounded-full border border-brand-ink/15 text-sm font-medium hover:bg-brand-ink/5" style={{ color: '#2b4d3f' }}>
              <IconMessageCircle2 size={17} /> Message
            </button>
            <button type="button" onClick={() => onBook(p)}
              className="flex-1 h-11 flex items-center justify-center gap-1.5 text-sm font-semibold rounded-full text-white hover:opacity-90" style={{ backgroundColor: '#2b4d3f' }}>
              <IconCalendarEvent size={16} /> Book an appointment <IconArrowRight size={15} />
            </button>
          </div>}
        </div>
      </div>

      {zoom && p.profile_photo_url && (
        <div className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-6" onClick={(e) => { e.stopPropagation(); setZoom(false); }}>
          <img src={p.profile_photo_url} alt={name} className="max-w-full max-h-[85dvh] rounded-2xl shadow-2xl object-contain" />
          <button type="button" onClick={(e) => { e.stopPropagation(); setZoom(false); }} aria-label="Close photo"
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 text-white hover:bg-white/25 flex items-center justify-center"><IconX size={20} /></button>
        </div>
      )}
    </div>
  );
}

export default PsychologistProfileModal;
