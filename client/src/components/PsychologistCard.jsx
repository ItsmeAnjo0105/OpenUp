import { IconUser, IconStar, IconCircleCheck, IconMapPin, IconHeadphones, IconClock, IconCalendarEvent, IconArrowRight, IconMessageCircle2, IconCalendarTime } from '@tabler/icons-react';
import { formatSlotCompact } from '../utils/time';

// Two separate things, never mixed:
//  - PresenceTag: Online / Offline = is the psychologist signed in and connected
//    right now (live, from the server's presence tracking).
//  - AvailabilityLine / AvailabilityTag: open appointment times (slot engine).
// A psychologist can be Online with no open times, or Offline with open times.
export function PresenceTag({ online }) {
  if (online === undefined) return null;
  return (
    <span className={`flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full ${online ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200' : 'bg-brand-ink/5 text-brand-ink/55 ring-1 ring-brand-ink/10'}`} title={online ? 'Signed in and active on OpenUp now' : 'Not active on OpenUp right now'}>
      <span className="relative flex w-2 h-2">
        {online && <span className="absolute inline-flex w-full h-full rounded-full opacity-60 animate-ping motion-reduce:hidden bg-emerald-500" />}
        <span className={`relative inline-flex w-2 h-2 rounded-full ${online ? 'bg-emerald-500' : 'bg-brand-ink/30'}`} />
      </span>
      {online ? 'Online' : 'Offline'}
    </span>
  );
}

const TAG = {
  available: { label: 'Open times today', cls: 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200', dot: 'bg-emerald-500' },
  unavailable: { label: 'No open times today', cls: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200', dot: 'bg-amber-500' },
};

export function AvailabilityTag({ status }) {
  if (!status) return null;
  const t = !status.in_session && status.state === 'available' ? TAG.available : TAG.unavailable;
  return (
    <span className={`flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full ${t.cls}`}>
      <span className="relative flex w-2 h-2">
        <span className={`relative inline-flex w-2 h-2 rounded-full ${t.dot}`} />
      </span>
      {t.label}
    </span>
  );
}

export function AvailabilityLine({ status }) {
  if (!status) return null;
  const slots = status.today_slots || [];
  return (
    <div className={`text-left mt-3 rounded-xl px-3 py-2.5 text-xs ${slots.length ? 'bg-emerald-50/70' : 'bg-amber-50/70'}`}>
      <p className="flex items-center gap-1.5 font-semibold text-brand-ink/80">
        <IconCalendarTime size={13} className="shrink-0" /> Open for booking today
      </p>
      {slots.length ? (
        <ul className="flex flex-wrap gap-1 mt-1.5" aria-label="Open times today">
          {slots.map((t) => (
            <li key={t} className="font-medium text-emerald-800 bg-white/80 ring-1 ring-emerald-200 rounded-md px-1.5 py-0.5 tabular-nums">{formatSlotCompact(t)}</li>
          ))}
        </ul>
      ) : (
        <p className="text-brand-ink/60 mt-1">
          No open times today.
          {status.next_slot && <> Next opening: {new Date(`${status.next_slot.date}T00:00:00`).toLocaleDateString('en-PH', { weekday: 'short', month: 'short', day: 'numeric' })}, {formatSlotCompact(status.next_slot.time)}.</>}
        </p>
      )}
    </div>
  );
}

const MAX_VISIBLE_TAGS = 3;

function PsychologistCard({ psychologist, onBook, onMessage, onView }) {
  const name = psychologist.User?.name || `Psychologist #${psychologist.psychologist_id}`;
  const specialties = psychologist.specialties || [];
  const visibleTags = specialties.slice(0, MAX_VISIBLE_TAGS);
  const extraCount = specialties.length - visibleTags.length;

  return (
    <div
      className="bg-brand-surface rounded-2xl overflow-hidden flex flex-col"
      style={{ border: '1.5px solid rgba(28,36,32,0.12)' }}
    >
      <div className="p-4 pb-0 flex items-start justify-between gap-2">
        {psychologist.is_verified ? (
          <span className="flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-green-100 text-green-700">
            <IconCircleCheck size={12} stroke={2} /> Verified
          </span>
        ) : <span />}
        <PresenceTag online={psychologist.online} />
      </div>

      <div className="flex justify-center pt-2">
        <button
          type="button" onClick={() => onView?.(psychologist)} aria-label={`View ${name}'s profile`}
          className="group relative w-20 h-20 rounded-full overflow-hidden shrink-0 ring-2 ring-transparent hover:ring-brand-primary/40 focus-visible:ring-brand-primary transition"
        >
          {psychologist.profile_photo_url ? (
            <img src={psychologist.profile_photo_url} alt="" className="w-full h-full object-cover transition-transform group-hover:scale-105" />
          ) : (
            <div
              className="w-full h-full flex items-center justify-center"
              style={{ background: 'linear-gradient(135deg, #5DCAA5 0%, #2b4d3f 100%)' }}
            >
              <IconUser size={32} color="white" stroke={1.5} />
            </div>
          )}
        </button>
      </div>

      <div className="p-4 pt-3 flex flex-col flex-1 text-center">
        <button type="button" onClick={() => onView?.(psychologist)} className="text-sm font-semibold text-brand-ink truncate hover:text-brand-primary hover:underline underline-offset-2">{name}</button>
        <button type="button" onClick={() => onView?.(psychologist)} className="self-center text-[11px] font-medium text-brand-primary/80 hover:text-brand-primary mt-0.5">View profile</button>
        {psychologist.credentials && (
          <p className="text-xs text-brand-ink/50 truncate">{psychologist.credentials}</p>
        )}

        {psychologist.rating != null && (
          <span className="flex items-center justify-center gap-1 text-xs font-medium text-brand-ink/70 mt-1">
            <IconStar size={13} fill="#E8A33D" color="#E8A33D" />
            {Number(psychologist.rating).toFixed(1)}
          </span>
        )}

        {visibleTags.length > 0 && (
          <div className="flex flex-wrap justify-center gap-1 mt-2">
            {visibleTags.map((tag) => (
              <span
                key={tag}
                className="text-[10px] font-medium px-2 py-0.5 rounded-full"
                style={{ backgroundColor: 'rgba(93,202,165,0.18)', color: '#2b4d3f' }}
              >
                {tag}
              </span>
            ))}
            {extraCount > 0 && (
              <span className="text-[10px] font-medium px-2 py-0.5 rounded-full text-brand-ink/50 bg-brand-ink/5">
                +{extraCount} more
              </span>
            )}
          </div>
        )}

        <div className="text-left mt-3 space-y-1.5">
          {psychologist.years_experience != null && (
            <p className="flex items-center gap-1.5 text-xs text-brand-ink/60">
              <IconUser size={13} className="shrink-0" /> {psychologist.years_experience}+ years experience
            </p>
          )}
          <p className="flex items-center gap-1.5 text-xs text-brand-ink/60">
            <IconMapPin size={13} className="shrink-0" /> Cebu City
          </p>
          <p className="flex items-center gap-1.5 text-xs text-brand-ink/60">
            <IconHeadphones size={13} className="shrink-0" /> Online audio session
          </p>
        </div>

        <AvailabilityLine status={psychologist.availability_status} />

        {/* Pins the price/duration footer, bio, and button to the bottom of the
            card regardless of how much variable content (tags, years, bio) sits
            above -- otherwise cards in the same row misalign when one has less. */}
        <div className="flex-1" />

        <div className="flex items-center justify-between mt-3 pt-3" style={{ borderTop: '1px solid rgba(28,36,32,0.08)' }}>
          <span className="flex items-center gap-1 text-xs text-brand-ink/50">
            <IconClock size={13} /> 1 hour/session
          </span>
          <span className="text-sm font-semibold text-brand-ink">
            ₱{Number(psychologist.session_price).toLocaleString()}
          </span>
        </div>

        {psychologist.bio && (
          <p className="text-xs text-brand-ink/60 mt-3 text-left line-clamp-3">{psychologist.bio}</p>
        )}

        <div className="flex items-center gap-2 mt-4">
          <button
            onClick={() => onMessage(psychologist)}
            title="Ask a question before booking"
            aria-label="Message this psychologist to ask a question before booking"
            className="shrink-0 w-10 h-10 flex items-center justify-center rounded-full border transition-colors hover:bg-brand-ink/5"
            style={{ borderColor: 'rgba(28,36,32,0.15)', color: '#2b4d3f' }}
          >
            <IconMessageCircle2 size={17} />
          </button>
          <button
            onClick={() => onBook(psychologist)}
            className="flex-1 flex items-center justify-center gap-1.5 text-sm font-medium py-2.5 rounded-full text-white transition-opacity hover:opacity-90"
            style={{ backgroundColor: '#2b4d3f' }}
          >
            <IconCalendarEvent size={15} /> Book an appointment <IconArrowRight size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default PsychologistCard;
