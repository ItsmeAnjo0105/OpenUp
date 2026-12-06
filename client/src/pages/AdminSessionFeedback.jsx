import { useEffect, useState } from 'react';
import { IconStarFilled, IconStar, IconMessageStar, IconLock, IconFilterOff } from '@tabler/icons-react';
import AdminLayout from '../components/AdminLayout';
import AdminTopBar from '../components/AdminTopBar';
import { getJson } from '../utils/resourceApi';

// Super Admin only: private post-session ratings & feedback for quality assurance.
// Residents' identities are not shown here; feedback is never shown to residents
// or published. Every view is recorded in the audit log.
const fmtDate = (iso) => new Date(iso).toLocaleString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const fmtMonth = (ym) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-PH', { month: 'short' });
const inputCls = 'border border-brand-ink/15 rounded-xl px-3 py-2 text-sm bg-brand-surface focus:outline-none focus:ring-2 focus:ring-brand-primary/30';

function Stars({ value, size = 15 }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (n <= value
        ? <IconStarFilled key={n} size={size} className="text-amber-400" />
        : <IconStar key={n} size={size} className="text-brand-ink/20" />))}
    </span>
  );
}

function Tile({ label, value, hint }) {
  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-4">
      <p className="text-xs text-brand-ink/55">{label}</p>
      <p className="font-display text-2xl font-semibold mt-1">{value}</p>
      {hint && <p className="text-[11px] text-brand-ink/45 mt-0.5">{hint}</p>}
    </div>
  );
}

function AdminSessionFeedback() {
  const [filters, setFilters] = useState({ psychologist_id: '', rating: '', from: '', to: '' });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const q = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
    let on = true;
    getJson(`/admin/session-feedback${q ? `?${q}` : ''}`).then(({ data: d, error: e }) => {
      if (!on) return;
      if (e) setError(e); else { setError(''); setData(d); }
    });
    return () => { on = false; };
  }, [filters]);

  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  const s = data?.summary;
  const maxDist = Math.max(1, ...(s?.distribution || []).map((d) => d.count));
  const filtered = Object.values(filters).some(Boolean);

  return (
    <AdminLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2"><IconMessageStar size={22} className="text-brand-primary" /> Session Feedback</h1>
          <p className="text-brand-ink/60 text-sm">Private ratings and feedback residents gave after completed sessions.</p>
        </div>
        <AdminTopBar />
      </div>
      <p className="text-xs text-brand-ink/55 bg-brand-surface rounded-xl px-3 py-2 mt-3 mb-5 inline-flex items-center gap-1.5">
        <IconLock size={13} className="text-brand-primary" /> Super Admins only. Residents and psychologists never see individual ratings or feedback; views are recorded in the audit log.
      </p>

      <div className="flex flex-wrap gap-2 items-end mb-5">
        <label className="text-xs text-brand-ink/60 flex flex-col gap-1">Psychologist
          <select value={filters.psychologist_id} onChange={set('psychologist_id')} className={`${inputCls} min-w-[12rem]`}>
            <option value="">All psychologists</option>
            {data?.psychologists.map((p) => <option key={p.psychologist_id} value={p.psychologist_id}>{p.name}</option>)}
          </select>
        </label>
        <label className="text-xs text-brand-ink/60 flex flex-col gap-1">Rating
          <select value={filters.rating} onChange={set('rating')} className={inputCls}>
            <option value="">Any rating</option>
            {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} star{n > 1 ? 's' : ''}</option>)}
          </select>
        </label>
        <label className="text-xs text-brand-ink/60 flex flex-col gap-1">From
          <input type="date" value={filters.from} onChange={set('from')} max={filters.to || undefined} className={inputCls} />
        </label>
        <label className="text-xs text-brand-ink/60 flex flex-col gap-1">To
          <input type="date" value={filters.to} onChange={set('to')} min={filters.from || undefined} className={inputCls} />
        </label>
        {filtered && (
          <button onClick={() => setFilters({ psychologist_id: '', rating: '', from: '', to: '' })} className="text-sm font-medium px-3.5 py-2 rounded-full border border-brand-ink/15 text-brand-ink/70 hover:bg-brand-ink/5 inline-flex items-center gap-1.5">
            <IconFilterOff size={15} /> Clear
          </button>
        )}
      </div>

      {error && <p className="text-sm text-red-600 bg-red-50 rounded-xl px-4 py-2.5 mb-4">{error}</p>}
      {!data && !error && <p className="text-sm text-brand-ink/50">Loading…</p>}

      {s && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
            <Tile label="Average rating" value={s.average != null ? `${s.average.toFixed(1)} / 5` : '—'} hint={`${s.rated} rated session${s.rated === 1 ? '' : 's'}`} />
            <Tile label="Responses" value={s.responses} hint="Ratings or written feedback" />
            <Tile label="Low ratings (1–2★)" value={s.distribution.filter((d) => d.stars <= 2).reduce((a, d) => a + d.count, 0)} hint="Worth a closer look" />
            <Tile label="Skipped" value={s.skipped} hint="Residents who chose not to answer" />
          </div>

          <div className="grid lg:grid-cols-3 gap-4 mb-6">
            <section className="bg-brand-surface rounded-2xl shadow-sm p-4">
              <h2 className="font-semibold text-sm mb-3">Rating distribution</h2>
              <div className="space-y-2">
                {s.distribution.map((d) => (
                  <div key={d.stars} className="flex items-center gap-2 text-xs">
                    <span className="w-8 text-brand-ink/60">{d.stars}★</span>
                    <div className="flex-1 h-2.5 rounded-full bg-brand-ink/6 overflow-hidden">
                      <div className="h-full rounded-full bg-brand-primary" style={{ width: `${(d.count / maxDist) * 100}%` }} />
                    </div>
                    <span className="w-6 text-right text-brand-ink/70">{d.count}</span>
                  </div>
                ))}
              </div>
            </section>
            <section className="bg-brand-surface rounded-2xl shadow-sm p-4">
              <h2 className="font-semibold text-sm mb-3">Average by month</h2>
              <div className="flex items-end justify-between gap-2 h-28">
                {s.trend.map((t) => (
                  <div key={t.month} className="flex-1 flex flex-col items-center justify-end h-full" title={t.average != null ? `${t.average} average from ${t.count} rating${t.count === 1 ? '' : 's'}` : 'No ratings'}>
                    <span className="text-[10px] text-brand-ink/60 mb-1">{t.average != null ? t.average.toFixed(1) : '—'}</span>
                    <div className="w-full max-w-[28px] rounded-t-md bg-brand-primary/80" style={{ height: `${t.average ? (t.average / 5) * 70 : 2}%`, opacity: t.average ? 1 : 0.25 }} />
                    <span className="text-[10px] text-brand-ink/50 mt-1">{fmtMonth(t.month)}</span>
                  </div>
                ))}
              </div>
            </section>
            <section className="bg-brand-surface rounded-2xl shadow-sm p-4">
              <h2 className="font-semibold text-sm mb-3">By psychologist <span className="text-brand-ink/45 font-normal">(lowest first)</span></h2>
              {s.by_psychologist.length === 0 ? <p className="text-xs text-brand-ink/50">No ratings yet.</p> : (
                <ul className="space-y-1.5 max-h-40 overflow-y-auto">
                  {s.by_psychologist.map((p) => (
                    <li key={p.psychologist_id}>
                      <button onClick={() => setFilters((f) => ({ ...f, psychologist_id: String(p.psychologist_id) }))} className="w-full flex items-center gap-2 text-left text-xs rounded-lg px-2 py-1.5 hover:bg-brand-ink/5">
                        <span className="flex-1 min-w-0 truncate font-medium text-brand-ink">{p.name}</span>
                        <span className="text-brand-ink/70">{p.average.toFixed(1)}★</span>
                        <span className="text-brand-ink/45 w-14 text-right">{p.count} rating{p.count === 1 ? '' : 's'}</span>
                        {p.low > 0 && <span className="text-red-600 font-medium">{p.low} low</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <h2 className="font-display text-lg font-semibold mb-3">Submissions <span className="text-brand-ink/40 font-normal text-sm">({data.items.length})</span></h2>
          {data.items.length === 0 ? (
            <p className="text-sm text-brand-ink/55 bg-brand-surface rounded-2xl p-6 text-center">No feedback {filtered ? 'matches these filters' : 'yet'}.</p>
          ) : (
            <div className="space-y-2.5">
              {data.items.map((r) => (
                <article key={r.feedback_id} className="bg-brand-surface rounded-2xl shadow-sm p-4">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="min-w-0">
                      <p className="font-semibold text-sm">{r.psychologist_name}</p>
                      <p className="text-xs text-brand-ink/55">{r.session_ref}{r.session_at ? ` · session ${fmtDate(r.session_at)}` : ''}</p>
                    </div>
                    <div className="text-right">
                      {r.rating ? <Stars value={r.rating} /> : <span className="text-xs text-brand-ink/45">No rating</span>}
                      <p className="text-[11px] text-brand-ink/45 mt-0.5">Submitted {fmtDate(r.created_at)}</p>
                    </div>
                  </div>
                  {r.feedback
                    ? <p className="text-sm text-brand-ink/85 mt-2.5 whitespace-pre-line wrap-break-word bg-brand-bg rounded-xl px-3 py-2">{r.feedback}</p>
                    : <p className="text-xs text-brand-ink/45 mt-2">No written feedback.</p>}
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </AdminLayout>
  );
}

export default AdminSessionFeedback;
