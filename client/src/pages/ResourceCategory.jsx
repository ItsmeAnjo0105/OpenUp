import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { IconArrowLeft, IconSearch } from '@tabler/icons-react';
import Layout from '../components/Layout';
import CategoryArt from '../components/resources/CategoryArt';
import ResourceCard from '../components/resources/ResourceCard';
import SupportDirectory from '../components/resources/SupportDirectory';
import { categoryBySlug } from '../data/resourceCategories';
import { getJson, typeMeta } from '../utils/resourceApi';

const SORTS = [
  ['recommended', 'Recommended'],
  ['newest', 'Newest'],
  ['az', 'A to Z'],
  ['quick', 'Quickest to read'],
];

function ResourceCategory() {
  const { slug } = useParams();
  const [params] = useSearchParams();
  const cat = categoryBySlug(slug);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [topic, setTopic] = useState('');
  const [sort, setSort] = useState('recommended');

  useEffect(() => {
    if (!cat) return;
    getJson(`/resources?category=${encodeURIComponent(cat.name)}`).then(({ data, error: e }) => (e ? setError(e) : setRows(data)));
  }, [cat]);

  const types = useMemo(() => [...new Set((rows || []).map((r) => r.resource_type))], [rows]);
  const topics = useMemo(() => {
    const n = {};
    for (const r of rows || []) for (const t of r.tags || []) n[t] = (n[t] || 0) + 1;
    return Object.entries(n).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12).map(([t]) => t);
  }, [rows]);

  const visible = useMemo(() => {
    const q = query.toLowerCase().trim();
    const list = (rows || []).filter((r) => (!type || r.resource_type === type)
      && (!topic || (r.tags || []).includes(topic))
      && (!q || [r.title, r.description, (r.tags || []).join(' '), r.source_name].join(' ').toLowerCase().includes(q)));
    const by = {
      recommended: (a, b) => (a.sort_order ?? 100) - (b.sort_order ?? 100),
      newest: (a, b) => String(b.published_on || b.created_at).localeCompare(String(a.published_on || a.created_at)),
      az: (a, b) => a.title.localeCompare(b.title),
      quick: (a, b) => (a.reading_minutes ?? 99) - (b.reading_minutes ?? 99),
    }[sort];
    return [...list].sort(by);
  }, [rows, query, type, topic, sort]);

  if (!cat) {
    return (
      <Layout>
        <div className="max-w-3xl mx-auto py-10 text-center">
          <p className="font-display text-xl font-semibold">This category doesn't exist.</p>
          <Link to="/resources" className="inline-block mt-4 text-sm font-medium text-brand-primary hover:underline">Back to Wellness Resources</Link>
        </div>
      </Layout>
    );
  }

  const isDirectory = cat.slug === 'find-support';

  return (
    <Layout>
      <div className="max-w-6xl mx-auto pb-10">
        <Link to="/resources" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-ink/60 hover:text-brand-primary rounded-full px-2 py-1 -ml-2 hover:bg-brand-primary/5 transition-colors">
          <IconArrowLeft size={16} /> Wellness Resources
        </Link>

        <header className="mt-3 grid md:grid-cols-[1fr_300px] rounded-3xl overflow-hidden border border-brand-ink/[0.06] shadow-sm" style={{ background: cat.soft }}>
          <div className="p-6 sm:p-8 order-2 md:order-1">
            <span className="inline-flex w-11 h-11 rounded-xl bg-white shadow-sm items-center justify-center" style={{ color: cat.accent }}><cat.Icon size={22} /></span>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold mt-3">{cat.name}</h1>
            <p className="text-brand-ink/70 mt-2 leading-relaxed max-w-xl">{cat.intro}</p>
          </div>
          <CategoryArt slug={cat.slug} className="w-full h-40 md:h-full order-1 md:order-2" />
        </header>

        {isDirectory && (
          <section className="mt-6">
            <h2 className="font-display text-xl font-semibold mb-3">Support directory</h2>
            <SupportDirectory initialQuery={params.get('q') || ''} />
          </section>
        )}

        <section className={isDirectory ? 'mt-10' : 'mt-6'}>
          {isDirectory && <h2 className="font-display text-xl font-semibold mb-3">Guides</h2>}
          {!isDirectory && (
            <div className="rounded-2xl bg-brand-surface border border-brand-ink/[0.06] shadow-sm p-4 flex flex-col gap-3">
              <div className="flex flex-col sm:flex-row gap-3">
                <label className="relative flex-1">
                  <span className="sr-only">Search in {cat.name}</span>
                  <IconSearch size={17} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-brand-ink/40" />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search in ${cat.name}`} className="w-full rounded-xl border border-brand-ink/15 pl-10 pr-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-primary/40" />
                </label>
                <label className="flex items-center gap-2 text-xs font-medium text-brand-ink/55">
                  Sort
                  <select value={sort} onChange={(e) => setSort(e.target.value)} className="rounded-xl border border-brand-ink/15 bg-white px-3 py-2.5 text-sm text-brand-ink focus:outline-none focus:ring-2 focus:ring-brand-primary/40">
                    {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </label>
              </div>
              {types.length > 1 && (
                <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by type">
                  {[['', 'All types'], ...types.map((t) => [t, typeMeta(t).label])].map(([v, l]) => (
                    <button key={v || 'all'} type="button" onClick={() => setType(v)} aria-pressed={type === v}
                      className={`text-xs font-medium px-3.5 py-1.5 rounded-full transition-colors ${type === v ? 'text-white' : 'border border-brand-ink/15 text-brand-ink/70 hover:border-brand-primary/40 hover:bg-brand-primary/5'}`}
                      style={type === v ? { background: cat.accent } : undefined}>{l}</button>
                  ))}
                </div>
              )}
              {topics.length > 2 && (
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by topic">
                  <span className="text-xs text-brand-ink/45 mr-1">Topics:</span>
                  {topics.map((t) => (
                    <button key={t} type="button" onClick={() => setTopic(topic === t ? '' : t)} aria-pressed={topic === t}
                      className={`text-[11px] px-2.5 py-1 rounded-full capitalize transition-colors ${topic === t ? 'bg-brand-ink text-white' : 'bg-brand-ink/5 text-brand-ink/65 hover:bg-brand-ink/10'}`}>{t}</button>
                  ))}
                </div>
              )}
            </div>
          )}

          {error && <p className="text-sm text-red-600 mt-5">{error}</p>}
          {!rows && !error && <p className="text-sm text-brand-ink/50 mt-5">Loading…</p>}
          {rows && rows.length === 0 && !isDirectory && <p className="text-sm text-brand-ink/55 mt-5">There are no resources in this category yet.</p>}
          {rows && rows.length > 0 && visible.length === 0 && <p className="text-sm text-brand-ink/55 mt-5">Nothing matches. Try another word or clear the filters.</p>}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 mt-5">
            {visible.map((r) => <ResourceCard key={r.resource_id} resource={r} />)}
          </div>
        </section>
      </div>
    </Layout>
  );
}

export default ResourceCategory;
