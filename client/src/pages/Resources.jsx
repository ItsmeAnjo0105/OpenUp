import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconSearch, IconArrowRight, IconBookmarks, IconPhoneCall, IconX, IconMapPin } from '@tabler/icons-react';
import Layout from '../components/Layout';
import CategoryArt from '../components/resources/CategoryArt';
import ResourceCard from '../components/resources/ResourceCard';
import { RESOURCE_CATEGORIES } from '../data/resourceCategories';
import { getJson, useBookmarks } from '../utils/resourceApi';

// Wellness Resources hub: category cards first, search across everything,
// and the resident's saved resources.
function Resources() {
  const [resources, setResources] = useState(null);
  const [directory, setDirectory] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  const [searching, setSearching] = useState(false);
  const bookmarks = useBookmarks();

  useEffect(() => {
    getJson('/resources').then(({ data, error: e }) => (e ? setError(e) : setResources(data)));
    getJson('/support-directory').then(({ data }) => setDirectory(Array.isArray(data) ? data : []));
  }, []);

  // Server-side search (title, topic, tags, category and article text), debounced.
  useEffect(() => {
    const q = query.trim();
    if (!q) return undefined;
    const t = setTimeout(async () => {
      const { data } = await getJson(`/resources?search=${encodeURIComponent(q)}`);
      setResults(Array.isArray(data) ? data : []);
      setSearching(false);
    }, 280);
    return () => clearTimeout(t);
  }, [query]);

  const onQuery = (v) => {
    setQuery(v);
    if (!v.trim()) { setResults(null); setSearching(false); } else setSearching(true);
  };

  const counts = useMemo(() => {
    const m = {};
    for (const r of resources || []) m[r.category] = (m[r.category] || 0) + 1;
    return m;
  }, [resources]);

  const q = query.trim().toLowerCase();
  const matchingCategories = q ? RESOURCE_CATEGORIES.filter((c) => `${c.name} ${c.description}`.toLowerCase().includes(q)) : [];
  const matchingServices = q && directory ? directory.filter((d) => [d.name, d.city, d.province, d.region, (d.services || []).join(' ')].join(' ').toLowerCase().includes(q)) : [];

  const countLabel = (c) => {
    const n = counts[c.name] || 0;
    if (c.slug === 'find-support') {
      const d = directory?.length || 0;
      if (!d && !n) return null;
      return [d ? `${d} verified ${d === 1 ? 'service' : 'services'}` : null, n ? `${n} ${n === 1 ? 'guide' : 'guides'}` : null].filter(Boolean).join(' · ');
    }
    return resources && n ? `${n} ${n === 1 ? 'resource' : 'resources'}` : null;
  };

  return (
    <Layout>
      <div className="max-w-6xl mx-auto pb-10">
        <header className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#2F5D50] to-[#3F8F72] text-white px-6 py-8 sm:px-10 sm:py-10">
          <div className="absolute -right-16 -top-16 w-64 h-64 rounded-full bg-white/10" aria-hidden="true" />
          <div className="absolute right-24 -bottom-20 w-48 h-48 rounded-full bg-white/5" aria-hidden="true" />
          <div className="relative max-w-2xl">
            <h1 className="font-display text-3xl sm:text-4xl font-semibold">Explore Wellness Resources</h1>
            <p className="text-white/80 mt-2 leading-relaxed">
              Discover helpful information, activities, stories, and support to help you understand your emotions and take care of your mental well-being.
            </p>
            <label className="relative block mt-6">
              <span className="sr-only">Search resources</span>
              <IconSearch size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-brand-ink/40" />
              <input
                value={query}
                onChange={(e) => onQuery(e.target.value)}
                placeholder="Search by title, topic or keyword (e.g. sleep, anxiety, breathing)"
                className="w-full rounded-full bg-white text-brand-ink pl-11 pr-11 py-3 text-sm shadow-lg focus:outline-none focus:ring-4 focus:ring-white/30"
              />
              {query && (
                <button type="button" onClick={() => onQuery('')} aria-label="Clear search" className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 rounded-full text-brand-ink/40 hover:text-brand-ink hover:bg-brand-ink/5">
                  <IconX size={16} />
                </button>
              )}
            </label>
          </div>
        </header>

        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-rose-50 border border-rose-100 px-4 py-3 text-sm text-rose-900">
          <IconPhoneCall size={17} className="shrink-0" />
          <span className="font-medium">Need help right now?</span>
          <span className="text-rose-900/80">Call <a href="tel:911" className="font-semibold underline">911</a> or the NCMH Crisis Hotline <a href="tel:1553" className="font-semibold underline">1553</a>, or</span>
          <Link to="/crisis-companion" className="font-semibold underline hover:text-rose-700">open the AI Crisis Companion</Link>
        </div>

        {error && <p className="text-sm text-red-600 mt-6">{error}</p>}

        {q ? (
          <section className="mt-8" aria-live="polite">
            <h2 className="font-display text-xl font-semibold">Search results for “{query.trim()}”</h2>
            {matchingCategories.length > 0 && (
              <div className="flex flex-wrap gap-2 mt-4">
                {matchingCategories.map((c) => (
                  <Link key={c.slug} to={`/resources/c/${c.slug}`} className="inline-flex items-center gap-2 text-sm font-medium rounded-full px-4 py-2 border transition-colors hover:shadow-sm" style={{ background: c.soft, color: c.accent, borderColor: `${c.accent}33` }}>
                    <c.Icon size={16} /> {c.name} <IconArrowRight size={14} />
                  </Link>
                ))}
              </div>
            )}
            {matchingServices.length > 0 && (
              <Link to={`/resources/c/find-support?q=${encodeURIComponent(query.trim())}`} className="mt-4 flex items-center gap-3 rounded-2xl bg-[#E6F0FA] text-[#2F6FA8] px-4 py-3 text-sm font-medium hover:shadow-sm transition-shadow">
                <IconMapPin size={18} /> {matchingServices.length} matching {matchingServices.length === 1 ? 'service' : 'services'} in the support directory <IconArrowRight size={14} className="ml-auto" />
              </Link>
            )}
            {searching && !results ? (
              <p className="text-sm text-brand-ink/50 mt-6">Searching…</p>
            ) : results && results.length === 0 && !matchingCategories.length && !matchingServices.length ? (
              <p className="text-sm text-brand-ink/55 mt-6">No resources match your search. Try a different word, or browse the categories.</p>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 mt-5">
                {(results || []).map((r) => <ResourceCard key={r.resource_id} resource={r} showCategory />)}
              </div>
            )}
          </section>
        ) : (
          <section className="mt-8" aria-label="Resource categories">
            <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
              {RESOURCE_CATEGORIES.map((c) => {
                const label = countLabel(c);
                return (
                  <Link
                    key={c.slug}
                    to={`/resources/c/${c.slug}`}
                    className="group flex flex-col h-full bg-brand-surface rounded-3xl overflow-hidden border border-brand-ink/[0.06] shadow-sm transition-all duration-300 hover:shadow-xl hover:scale-[1.015] hover:border-emerald-300 hover:ring-2 hover:ring-emerald-200 focus-visible:ring-4 focus-visible:ring-brand-primary/40 outline-none"
                  >
                    <div className="relative h-40 overflow-hidden">
                      <CategoryArt slug={c.slug} className="w-full h-full transition-transform duration-500 group-hover:scale-110" />
                      <span className="absolute left-4 bottom-3 w-10 h-10 rounded-xl bg-white/95 shadow flex items-center justify-center" style={{ color: c.accent }}>
                        <c.Icon size={21} stroke={1.8} />
                      </span>
                    </div>
                    <div className="flex flex-col flex-1 p-5">
                      <h2 className="font-display text-lg font-semibold leading-snug">{c.name}</h2>
                      <p className="text-sm text-brand-ink/60 mt-1.5 leading-relaxed flex-1">{c.description}</p>
                      <div className="flex items-center justify-between mt-4 text-xs">
                        <span className="text-brand-ink/45 font-medium">{label || ''}</span>
                        <span className="inline-flex items-center gap-1 font-semibold text-sm rounded-full px-3 py-1.5 transition-colors" style={{ background: c.soft, color: c.accent }}>
                          Explore <IconArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" />
                        </span>
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        )}

        <section id="saved" className="mt-12">
          <div className="flex items-center gap-2">
            <IconBookmarks size={20} className="text-brand-primary" />
            <h2 className="font-display text-xl font-semibold">Saved Resources</h2>
            {bookmarks.list.length > 0 && <span className="text-xs font-semibold rounded-full bg-brand-primary/10 text-brand-primary px-2 py-0.5">{bookmarks.list.length}</span>}
          </div>
          {bookmarks.unavailable ? (
            <p className="text-sm text-brand-ink/50 mt-3">{bookmarks.unavailable}</p>
          ) : !bookmarks.loaded ? (
            <p className="text-sm text-brand-ink/50 mt-3">Loading your saved resources…</p>
          ) : bookmarks.list.length === 0 ? (
            <div className="mt-3 rounded-2xl border border-dashed border-brand-ink/15 px-5 py-6 text-sm text-brand-ink/55">
              Nothing saved yet. Tap the bookmark icon on any guide, video or activity to keep it here for later.
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 mt-4">
              {bookmarks.list.map((r) => <ResourceCard key={r.resource_id} resource={r} showCategory />)}
            </div>
          )}
        </section>
      </div>
    </Layout>
  );
}

export default Resources;
