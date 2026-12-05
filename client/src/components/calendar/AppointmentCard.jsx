import { IconClock, IconCash, IconCheck, IconX, IconRefresh, IconCircleCheck } from '@tabler/icons-react';
import { deriveStatus, STATUS_META, formatTimeRange, residentName } from '../../utils/appointmentStatus';

const STATUS_ICONS = { clock: IconClock, cash: IconCash, check: IconCheck, x: IconX, refresh: IconRefresh, done: IconCircleCheck };

// The actual colored, rectangular event card (never a bare dot) -- used inside
// the month grid (compact), the week columns, and the day timeline (full).
function AppointmentCard({ booking, onClick, compact = false, style }) {
  // A scheduled group session: only "Group Session" and its title.
  if (booking.kind === 'group') {
    const done = booking.status === 'completed' || booking.phase === 'ended';
    return (
      <button
        onClick={(e) => { e.stopPropagation(); onClick(booking); }}
        style={style}
        title={`Group Session: ${booking.topic}`}
        className={`interactive w-full text-left rounded-lg border px-2 py-1 ${done ? 'bg-indigo-50/60 border-indigo-200 text-indigo-900/70' : 'bg-indigo-50 border-indigo-300 text-indigo-900'} ${compact ? 'mb-0.5' : 'mb-1.5 px-2.5 py-1.5'}`}
      >
        <p className={`font-semibold uppercase tracking-wide opacity-80 ${compact ? 'text-[9px]' : 'text-[10px]'}`}>Group Session</p>
        <p className={`font-semibold truncate ${compact ? 'text-[11px]' : 'text-xs'}`}>{booking.topic}</p>
      </button>
    );
  }
  const status = deriveStatus(booking);
  const meta = STATUS_META[status];
  const Icon = STATUS_ICONS[meta.icon];
  const name = residentName(booking);

  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick(booking); }}
      style={style}
      className={`interactive w-full text-left rounded-lg border px-2 py-1 ${meta.card} ${compact ? 'mb-0.5' : 'mb-1.5 px-2.5 py-1.5'}`}
    >
      <div className="flex items-center gap-1 min-w-0">
        <Icon size={compact ? 10 : 12} className="shrink-0" />
        <p className={`font-semibold truncate ${compact ? 'text-[11px]' : 'text-xs'}`}>{name}</p>
        {status === 'pending' && (
          <span className="relative ml-auto flex w-2 h-2 shrink-0" title="New request waiting for your review">
            <span className="absolute inline-flex w-full h-full rounded-full bg-amber-400 opacity-75 animate-ping" />
            <span className="relative inline-flex w-2 h-2 rounded-full bg-amber-500" />
          </span>
        )}
      </div>
      <p className={`truncate opacity-80 ${compact ? 'text-[10px]' : 'text-[11px]'}`}>{formatTimeRange(booking.schedule)}</p>
      {!compact && <p className="text-[11px] font-medium mt-0.5">{meta.label}</p>}
    </button>
  );
}

export default AppointmentCard;
