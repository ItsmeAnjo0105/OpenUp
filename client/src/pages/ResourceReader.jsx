import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  IconArrowLeft, IconBookmark, IconBookmarkFilled, IconDownload, IconExternalLink, IconClock, IconUser, IconCalendar, IconShieldCheck, IconArrowRight,
} from '@tabler/icons-react';
import Layout from '../components/Layout';
import CategoryArt from '../components/resources/CategoryArt';
import RichText from '../components/resources/RichText';
import GuidedActivity from '../components/resources/GuidedActivity';
import ResourceCard from '../components/resources/ResourceCard';
import { categoryByName } from '../data/resourceCategories';
import { getJson, typeMeta, isInternal, useBookmarks } from '../utils/resourceApi';

const IN_APP = { '/community': 'Go to Testimonials', '/group-counseling': 'See Group Sessions', '/booking': 'Book Counseling' };
const fmt = (d) => (d ? new Date(String(d).length === 10 ? `${d}T00:00:00` : d).toLocaleDateString('en-PH', { month: 'long', day: 'numeric', year: 'numeric' }) : '');

function ResourceReader() {
  const { key } = useParams();
  const navigate = useNavigate();
  const [r, setR] = useState(null);
  const [error, setError] = useState('');
  const [fileText, setFileText] = useState('');
  const [related, setRelated] = useState([]);
  const { isSaved, toggle, unavailable } = useBookmarks();

  useEffect(() => {
    let alive = true;
    window.scrollTo?.(0, 0);
    getJson(`/resources/item/${encodeURIComponent(key)}`).then(async ({ data, error: e }) => {
      if (!alive) return;
      if (e) { setError(e); return; }
      setR(data); setError(''); setFileText('');
      // Older resources without article text: show their plain-text file inline.
      if (!data.body && data.file_url && /\.txt$/i.test(data.file_path || '')) {
        try { const t = await (await fetch(data.file_url)).text(); if (alive) setFileText(t); } catch { /* download button still works */ }
      }
      if (data.category) {
        const { data: same } = await getJson(`/resources?category=${encodeURIComponent(data.category)}`);
        if (alive && Array.isArray(same)) setRelated(same.filter((x) => x.resource_id !== data.resource_id).slice(0, 4));
      }
    });
    return () => { alive = false; };
  }, [key]);

  const cat = categoryByName(r?.category);
  const accent = cat?.accent || '#2F5D50';
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate(cat ? `/resources/c/${cat.slug}` : '/resources'));

  if (error) {
    return (
      <Layout>
        <div className="max-w-3xl mx-auto py-10 text-center">
          <p className="font-display text-xl font-semibold">{error}</p>
          <Link to="/resources" className="inline-block mt-4 text-sm font-medium text-brand-primary hover:underline">Back to Wellness Resources</Link>
        </div>
      </Layout>
    );
  }
  if (!r) return <Layout><p className="max-w-3xl mx-auto text-sm text-brand-ink/50 py-10">Loading…</p></Layout>;

  const meta = typeMeta(r.resource_type);
  const saved = isSaved(r);
  const external = r.external_url && !isInternal(r.external_url);
  const externalLabel = r.resource_type === 'video' ? (/youtube/.test(r.external_url) ? 'Watch on YouTube' : `Watch on ${r.source_name || 'the original site'}`)
    : r.resource_type === 'audio' ? `Listen on ${r.source_name || 'the original site'}` : `Read on ${r.source_name || 'the original site'}`;

  return (
    <Layout>
      <div className="max-w-3xl mx-auto pb-12">
        <div className="flex items-center justify-between gap-3">
          <button type="button" onClick={back} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-ink/60 hover:text-brand-primary rounded-full px-2 py-1 -ml-2 hover:bg-brand-primary/5 transition-colors">
            <IconArrowLeft size={16} /> Back
          </button>
          {cat && <Link to={`/resources/c/${cat.slug}`} className="text-xs font-semibold rounded-full px-3 py-1 hover:shadow-sm transition-shadow" style={{ background: cat.soft, color: accent }}>{cat.name}</Link>}
        </div>

        <article className="mt-3 bg-brand-surface rounded-3xl border border-brand-ink/[0.06] shadow-sm overflow-hidden">
          {cat && <CategoryArt slug={cat.slug} className="w-full h-32 sm:h-40" />}
          <div className="px-5 sm:px-10 py-7">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide" style={{ color: accent }}>
              <meta.Icon size={15} /> {meta.label}
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold leading-tight mt-1.5">{r.title}</h1>
            {r.description && <p className="text-brand-ink/65 mt-2 leading-relaxed">{r.description}</p>}

            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-brand-ink/50 mt-4">
              {r.reading_minutes ? <span className="inline-flex items-center gap-1"><IconClock size={14} /> {r.reading_minutes} min {['video', 'audio', 'activity'].includes(r.resource_type) ? '' : 'read'}</span> : null}
              {r.author && <span className="inline-flex items-center gap-1"><IconUser size={14} /> {r.author}</span>}
              {r.published_on && <span className="inline-flex items-center gap-1"><IconCalendar size={14} /> {fmt(r.published_on)}</span>}
              {r.reviewed_contribution && <span className="inline-flex items-center gap-1 text-emerald-700"><IconShieldCheck size={14} /> Written by a licensed psychologist · Reviewed by OpenUp</span>}
            </div>

            <div className="flex flex-wrap gap-2 mt-5">
              {!unavailable && (
                <button type="button" onClick={() => toggle(r)} aria-pressed={saved}
                  className={`inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-full border transition-colors ${saved ? 'bg-brand-primary text-white border-brand-primary hover:bg-brand-primary-dark' : 'border-brand-ink/15 hover:border-brand-primary/50 hover:bg-brand-primary/5'}`}>
                  {saved ? <IconBookmarkFilled size={16} /> : <IconBookmark size={16} />} {saved ? 'Saved' : 'Save'}
                </button>
              )}
              {r.has_download && (
                <a href={r.file_url} target="_blank" rel="noopener noreferrer" download className="inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-full border border-brand-ink/15 hover:border-brand-primary/50 hover:bg-brand-primary/5 transition-colors">
                  <IconDownload size={16} /> Download
                </a>
              )}
            </div>

            {r.embed_url && (
              <div className="mt-6 aspect-video rounded-2xl overflow-hidden bg-black/5">
                <iframe src={r.embed_url} title={r.title} className="w-full h-full" loading="lazy" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
              </div>
            )}
            {r.activity_key && <div className="mt-6"><GuidedActivity activityKey={r.activity_key} accent={accent} /></div>}

            <div className="mt-6">
              {r.body ? <RichText text={r.body} accent={accent} />
                : fileText ? <div className="text-[15px] leading-7 text-brand-ink/80 whitespace-pre-wrap">{fileText.replace(/^.*\n=+\n+/, '')}</div>
                  : !r.embed_url && !r.activity_key && !r.external_url && r.has_download ? <p className="text-sm text-brand-ink/60">This resource is a file. Use <b>Download</b> above to open it.</p> : null}
            </div>

            {r.external_url && (
              isInternal(r.external_url) ? (
                <Link to={r.external_url} className="mt-6 inline-flex items-center gap-2 text-sm font-semibold px-5 py-2.5 rounded-full text-white hover:opacity-90 transition-opacity" style={{ background: accent }}>
                  {IN_APP[r.external_url] || 'Open in OpenUp'} <IconArrowRight size={16} />
                </Link>
              ) : (
                <div className="mt-6">
                  <a href={r.external_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-sm font-semibold px-5 py-2.5 rounded-full text-white hover:opacity-90 transition-opacity" style={{ background: accent }}>
                    {externalLabel} <IconExternalLink size={16} />
                  </a>
                  <p className="text-xs text-brand-ink/45 mt-2">Opens the original website in a new tab.</p>
                </div>
              )
            )}

            {(r.source_name || r.source_url) && (
              <div className="mt-8 rounded-2xl bg-brand-bg px-4 py-3 text-xs text-brand-ink/60 flex flex-wrap items-center gap-x-2 gap-y-1">
                <IconShieldCheck size={15} className="text-emerald-600" />
                <span>Source: <span className="font-medium text-brand-ink/75">{r.source_name || 'Original source'}</span></span>
                {r.updated_at && <><span>·</span><span>Last updated {fmt(r.updated_at)}</span></>}
                {r.source_url && (external || !isInternal(r.source_url)) && (
                  <a href={r.source_url} target="_blank" rel="noopener noreferrer" className="ml-auto inline-flex items-center gap-1 text-brand-primary font-medium hover:underline">View original source <IconExternalLink size={12} /></a>
                )}
              </div>
            )}
          </div>
        </article>

        {related.length > 0 && (
          <section className="mt-10">
            <h2 className="font-display text-lg font-semibold mb-3">More in {r.category}</h2>
            <div className="grid gap-4 sm:grid-cols-2">
              {related.map((x) => <ResourceCard key={x.resource_id} resource={x} />)}
            </div>
          </section>
        )}
      </div>
    </Layout>
  );
}

export default ResourceReader;
