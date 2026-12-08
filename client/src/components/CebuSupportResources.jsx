import { useState } from 'react';
import { IconPhone, IconMapPin, IconClock, IconExternalLink, IconMail, IconAlertTriangle, IconChevronDown, IconHeartHandshake, IconInfoCircle } from '@tabler/icons-react';

// Cebu mental health support options shown under an AI Companion reply when
// it notices moderate, high or possibly urgent distress. Data comes from
// server/supportDirectory.js, where every contact detail is checked; anything
// that couldn't be confirmed is labelled instead of shown.
const STATUS_NOTE = {
  confirmed: null,
  listed: 'Listed details — please confirm before relying on them',
  unverified: 'Contact details need verification',
};
const telHref = (n) => `tel:${String(n).replace(/[^0-9+]/g, '')}`;

function ResourceCard({ r }) {
  return (
    <li className="rounded-xl border border-brand-ink/10 bg-brand-surface p-3">
      <p className="text-sm font-semibold text-brand-ink">{r.name}</p>
      <p className="text-xs text-brand-ink/70 mt-0.5 leading-relaxed">{r.description}</p>
      <div className="mt-2 space-y-1 text-xs text-brand-ink/75">
        {r.phones?.length > 0 && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1"><IconPhone size={13} className="shrink-0 text-brand-primary" />
            {r.phones.map((p) => <a key={p} href={telHref(p)} className="font-semibold text-brand-primary underline-offset-2 hover:underline">{p}</a>)}
          </p>
        )}
        {r.email && <p className="flex items-center gap-1.5 break-all"><IconMail size={13} className="shrink-0 text-brand-primary" /> <a href={`mailto:${r.email}`} className="text-brand-primary hover:underline">{r.email}</a></p>}
        {r.location && <p className="flex items-start gap-1.5"><IconMapPin size={13} className="shrink-0 mt-px text-brand-ink/50" /> {r.location}</p>}
        {r.hours && <p className="flex items-start gap-1.5"><IconClock size={13} className="shrink-0 mt-px text-brand-ink/50" /> {r.hours}</p>}
        {r.link && <p><a href={r.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-brand-primary hover:underline">Official page <IconExternalLink size={12} /></a></p>}
      </div>
      {STATUS_NOTE[r.status] && <p className="mt-2 text-[11px] text-amber-800 bg-amber-50 rounded-lg px-2 py-1">{STATUS_NOTE[r.status]}. {r.note}</p>}
    </li>
  );
}

function CebuSupportResources({ data }) {
  const urgent = data.level === 'immediate';
  const [open, setOpen] = useState(urgent || data.level === 'high');
  const first = urgent ? 3 : data.resources.length;
  const [showAll, setShowAll] = useState(false);
  const list = showAll ? data.resources : data.resources.slice(0, first);
  return (
    <div className={`mt-2 rounded-2xl border p-3 text-left ${urgent ? 'border-red-200 bg-red-50/70' : 'border-purple-200/70 bg-purple-50/50'}`}>
      {data.emergency?.length > 0 && (
        <div className={`rounded-xl px-3 py-2 mb-2 ${urgent ? 'bg-red-100 text-red-900' : 'bg-brand-surface text-brand-ink/80'}`}>
          <p className="text-xs font-semibold flex items-center gap-1.5"><IconAlertTriangle size={14} /> If you are in danger right now</p>
          <ul className="mt-1 space-y-0.5 text-xs">
            {data.emergency.map((e) => (
              <li key={e.name}><b>{e.name}:</b> {e.contact.split(' · ').map((n, i) => <span key={n}>{i > 0 && ' · '}<a href={telHref(n)} className="font-semibold underline">{n}</a></span>)} <span className="opacity-75">— {e.note}</span></li>
            ))}
          </ul>
        </div>
      )}
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="w-full flex items-center justify-between gap-2 text-sm font-semibold text-brand-ink">
        <span className="flex items-center gap-1.5"><IconHeartHandshake size={16} className="text-brand-primary" /> Mental health support in Cebu</span>
        <IconChevronDown size={16} className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <>
          <ul className="mt-2 grid gap-2 sm:grid-cols-2">{list.map((r) => <ResourceCard key={r.id} r={r} />)}</ul>
          {!showAll && data.resources.length > first && (
            <button type="button" onClick={() => setShowAll(true)} className="mt-2 text-xs font-semibold text-brand-primary hover:underline">Show {data.resources.length - first} more</button>
          )}
          <p className="mt-2 text-[11px] text-brand-ink/50 flex items-start gap-1"><IconInfoCircle size={12} className="shrink-0 mt-px" /> Checked {new Date(`${data.last_checked}T12:00:00+08:00`).toLocaleDateString('en-PH', { dateStyle: 'medium' })}. OpenUp does not contact these organizations for you; reaching out is your choice.</p>
        </>
      )}
    </div>
  );
}

export default CebuSupportResources;
