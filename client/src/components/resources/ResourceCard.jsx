import { Link } from 'react-router-dom';
import { IconBookmark, IconBookmarkFilled, IconClock, IconArrowRight } from '@tabler/icons-react';
import { categoryByName } from '../../data/resourceCategories';
import { typeMeta, resourcePath, useBookmarks } from '../../utils/resourceApi';
import DownloadResourceButton from './DownloadResourceButton';

// One resource in a list. The whole card opens the resource's own page (never a
// direct download); the bookmark button sits above the card link.
function ResourceCard({ resource: r, showCategory = false }) {
  const { isSaved, toggle, unavailable } = useBookmarks();
  const cat = categoryByName(r.category);
  const accent = cat?.accent || '#2F5D50';
  const soft = cat?.soft || '#E3F4EF';
  const meta = typeMeta(r.resource_type);
  const saved = isSaved(r);

  return (
    <article className="group relative flex flex-col bg-brand-surface rounded-2xl border border-brand-ink/[0.06] shadow-sm p-5 transition-all duration-200 hover:shadow-md hover:-translate-y-0.5 hover:border-emerald-300 focus-within:ring-2 focus-within:ring-brand-primary/40">
      <Link to={resourcePath(r)} className="absolute inset-0 rounded-2xl" aria-label={`${meta.action}: ${r.title}`} />
      <div className="flex items-start gap-3">
        <span className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105" style={{ background: soft, color: accent }}>
          <meta.Icon size={22} stroke={1.7} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap text-[11px] font-semibold uppercase tracking-wide" style={{ color: accent }}>
            <span>{meta.label}</span>
            {showCategory && r.category && <><span className="text-brand-ink/25">•</span><span className="text-brand-ink/45 normal-case tracking-normal font-medium">{r.category}</span></>}
          </div>
          <h3 className="font-semibold leading-snug mt-0.5 text-brand-ink group-hover:text-brand-primary transition-colors">{r.title}</h3>
        </div>
        {!unavailable && (
          <button
            type="button"
            onClick={() => toggle(r)}
            aria-pressed={saved}
            aria-label={saved ? `Remove "${r.title}" from saved` : `Save "${r.title}"`}
            title={saved ? 'Remove from saved' : 'Save for later'}
            className={`relative z-10 -mr-1 -mt-1 p-2 rounded-full transition-colors ${saved ? 'text-brand-primary hover:bg-brand-primary/10' : 'text-brand-ink/35 hover:text-brand-primary hover:bg-brand-primary/10'}`}
          >
            {saved ? <IconBookmarkFilled size={19} /> : <IconBookmark size={19} />}
          </button>
        )}
      </div>
      {r.description && <p className="text-sm text-brand-ink/60 mt-2.5 leading-relaxed line-clamp-3">{r.description}</p>}
      <div className="mt-auto pt-4 flex items-center justify-between gap-3 text-xs text-brand-ink/50">
        <span className="flex items-center gap-2 min-w-0">
          {r.reading_minutes ? <span className="inline-flex items-center gap-1 shrink-0"><IconClock size={13} /> {r.reading_minutes} min</span> : null}
          {r.source_name && r.source_name !== 'OpenUp' && <span className="truncate">{r.source_name}</span>}
          <DownloadResourceButton resource={r} compact />
        </span>
        <span className="inline-flex items-center gap-1 font-semibold shrink-0" style={{ color: accent }}>
          {meta.action} <IconArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" />
        </span>
      </div>
    </article>
  );
}

export default ResourceCard;
