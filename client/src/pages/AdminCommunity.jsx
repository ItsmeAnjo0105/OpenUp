import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { IconFlag, IconCheck, IconTrash, IconEyeOff, IconEye, IconUserSearch, IconAlertTriangle, IconX, IconShieldLock, IconMessageCircle, IconQuote } from '@tabler/icons-react';
import AdminLayout from '../components/AdminLayout';
import AdminTopBar from '../components/AdminTopBar';
import { getJson } from '../utils/resourceApi';
import { confirmAction } from '../utils/confirm';
import { showToast } from '../utils/toast';
import { playHover, playClick } from '../utils/sound';

// Testimonials moderation. Items are shown anonymously; the author is revealed
// only through "Who wrote this?", which needs a stated purpose and is audit-logged.
const send = (path, method, body) => getJson(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const when = (d) => new Date(d).toLocaleString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const TABS = [
  ['reports', 'Reported'],
  ['safety', 'Safety review'],
  ['hidden', 'Hidden'],
  ['posts', 'All stories'],
];
const STATUS = {
  visible: ['Visible', 'bg-green-100 text-green-700'],
  held: ['Held for safety review', 'bg-amber-100 text-amber-800'],
  hidden: ['Hidden', 'bg-brand-ink/10 text-brand-ink/60'],
};

function Modal({ title, onClose, children }) {
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" className="bg-brand-surface rounded-2xl shadow-xl w-full max-w-md" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 pt-5 pb-2">
          <p className="font-display text-lg font-semibold">{title}</p>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 rounded-full text-brand-ink/40 hover:text-brand-ink/70 hover:bg-brand-ink/5"><IconX size={18} /></button>
        </div>
        <div className="px-6 pb-6">{children}</div>
      </div>
    </div>
  );
}

function IdentityLookup({ item, purposes, onClose }) {
  const [purpose, setPurpose] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const lookup = () => confirmAction({
    title: 'Reveal Author Identity',
    message: "This shows the resident's real account behind an anonymous post. Use it only for the stated purpose. The lookup is recorded in the audit log.",
    details: [{ label: 'Purpose', value: purposes[purpose] }],
    question: 'Are you sure you need to see who wrote this?',
    cancelLabel: 'Cancel', confirmLabel: 'Yes, Reveal Identity', tone: 'important',
    onConfirm: async () => {
      const r = await send(`/admin/testimonials/${item.testimonial_id}/identity`, 'POST', { purpose, ...(item.comment_id ? { comment_id: item.comment_id } : {}) });
      if (r.error) { setError(r.error); return { error: r.error }; }
      setResult(r.data);
      return undefined;
    },
  });
  return (
    <Modal title="Who wrote this?" onClose={onClose}>
      {!result ? (
        <>
          <p className="text-sm text-brand-ink/65">Residents post anonymously. Only look up the author when it's needed for moderation, safety, security or a legal request.</p>
          <p className="text-xs font-medium text-brand-ink/60 mt-4 mb-1.5">Purpose of this lookup</p>
          <div className="space-y-1.5">
            {Object.entries(purposes).map(([k, l]) => (
              <label key={k} className={`flex items-center gap-3 rounded-xl border px-3 py-2 text-sm cursor-pointer ${purpose === k ? 'border-brand-primary bg-brand-primary/5' : 'border-brand-ink/10 hover:bg-brand-ink/[0.03]'}`}>
                <input type="radio" name="purpose" checked={purpose === k} onChange={() => setPurpose(k)} className="accent-[#2F5D50]" /> {l}
              </label>
            ))}
          </div>
          {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
          <button type="button" disabled={!purpose} onClick={lookup} className="mt-4 w-full text-sm font-medium py-2.5 rounded-full bg-brand-primary text-white disabled:opacity-50">Continue</button>
        </>
      ) : (
        <>
          <dl className="rounded-xl bg-brand-bg px-4 py-3 text-sm space-y-1.5">
            {[['Name', result.name], ['Email', result.email], ['Barangay', result.barangay || 'Not set'], ['Account status', result.account_status], ['User ID', result.user_id]].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3"><dt className="text-brand-ink/55">{k}</dt><dd className="font-medium text-right break-all">{v ?? '—'}</dd></div>
            ))}
          </dl>
          <p className="flex items-center gap-1.5 text-xs text-brand-ink/55 mt-3"><IconShieldLock size={14} /> Recorded in the audit log ({result.purpose}). Don't share this outside the moderation or safety process.</p>
          <button type="button" onClick={onClose} className="mt-4 w-full text-sm font-medium py-2.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5">Close</button>
        </>
      )}
    </Modal>
  );
}

function AdminCommunity() {
  const [params] = useSearchParams();
  const [tab, setTab] = useState(TABS.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'reports');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [lookup, setLookup] = useState(null);
  const focusPost = Number(params.get('post')) || null;

  const load = () => send('/admin/testimonials', 'GET').then(({ data: d, error: e }) => (e ? setError(e) : (setError(''), setData(d))));
  useEffect(() => { load(); }, []);

  const path = (i) => (i.kind === 'comment' ? `/admin/testimonials/${i.testimonial_id}/comments/${i.comment_id}` : `/admin/testimonials/${i.testimonial_id}`);
  const noun = (i) => (i.kind === 'comment' ? 'comment' : 'story');

  const moderate = (i, action) => {
    const copy = {
      keep: ['Keep Content', i.status === 'held' ? 'The item becomes visible to residents again and its reports are closed.' : 'The reports are dismissed and the content stays visible.', 'Yes, Keep It'],
      hide: ['Hide Content', "Residents won't see it anymore. The author still sees it, marked as hidden, and is notified. You can restore it later.", 'Yes, Hide'],
      restore: ['Restore Content', 'It becomes visible to residents again, and the author is notified.', 'Yes, Restore'],
    }[action];
    confirmAction({
      title: copy[0], message: copy[1], question: `Are you sure you want to ${action === 'keep' ? 'keep' : action} this ${noun(i)}?`,
      cancelLabel: 'Cancel', confirmLabel: copy[2], tone: action === 'hide' ? 'important' : 'neutral',
      onConfirm: async () => {
        const r = await send(`${path(i)}/moderate`, 'POST', { action });
        if (r.error) return { error: r.error };
        showToast(action === 'hide' ? 'Content hidden.' : action === 'restore' ? 'Content restored.' : 'Reports dismissed.'); load();
        return undefined;
      },
    });
  };
  const remove = (i) => confirmAction({
    title: `Remove ${i.kind === 'comment' ? 'Comment' : 'Story'}`,
    message: `This permanently deletes the ${noun(i)}${i.kind === 'post' ? ' and all its comments' : ''}. To keep a record, hide it instead.`,
    question: 'Are you sure? This action cannot be undone.', requireText: 'REMOVE',
    cancelLabel: 'Cancel', confirmLabel: 'Yes, Remove', tone: 'destructive',
    onConfirm: async () => {
      const r = await send(i.kind === 'comment' ? `/testimonials/${i.testimonial_id}/comments/${i.comment_id}` : `/testimonials/${i.testimonial_id}`, 'DELETE');
      if (r.error) return { error: r.error };
      showToast('Removed.'); load();
      return undefined;
    },
  });

  const items = (data?.items || []).filter((i) => {
    if (tab === 'reports' && !(i.open_reports > 0)) return false;
    if (tab === 'safety' && i.status !== 'held') return false;
    if (tab === 'hidden' && i.status !== 'hidden') return false;
    if (tab === 'posts' && i.kind !== 'post') return false;
    return !search || `${i.title || ''} ${i.post_title || ''} ${i.body}`.toLowerCase().includes(search.toLowerCase());
  }).sort((a, b) => (b.testimonial_id === focusPost) - (a.testimonial_id === focusPost) || (b.open_reports || 0) - (a.open_reports || 0) || String(b.created_at).localeCompare(String(a.created_at)));

  const count = { reports: data?.counts.reports, safety: data?.counts.safety, hidden: data?.counts.hidden, posts: data?.counts.posts };

  return (
    <AdminLayout>
      <div className="flex items-start justify-between gap-4 mb-1 flex-wrap">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2"><IconFlag size={22} className="text-brand-primary" /> Testimonials</h1>
          <p className="text-brand-ink/60 text-sm">Review reported and held testimonials. Authors stay anonymous unless a lookup is needed.</p>
        </div>
        <AdminTopBar search={search} onSearchChange={setSearch} searchPlaceholder="Search testimonials..." />
      </div>

      <div className="flex gap-1 mt-4 border-b border-brand-ink/10 overflow-x-auto" role="tablist">
        {TABS.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`shrink-0 inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 -mb-px border-b-2 transition-colors ${tab === k ? 'border-brand-primary text-brand-primary' : 'border-transparent text-brand-ink/55 hover:text-brand-ink'}`}>
            {l}
            {count[k] > 0 && <span className={`text-[11px] font-semibold rounded-full px-1.5 ${k === 'safety' ? 'bg-amber-100 text-amber-800' : k === 'reports' ? 'bg-rose-100 text-rose-700' : 'bg-brand-ink/10 text-brand-ink/60'}`}>{count[k]}</span>}
          </button>
        ))}
      </div>

      {tab === 'safety' && (
        <p className="flex gap-2 rounded-xl bg-amber-50 border border-amber-100 px-4 py-3 text-sm text-amber-900 mt-4">
          <IconAlertTriangle size={18} className="shrink-0 mt-0.5" />
          These were held automatically because they may mention self-harm or danger. The author was shown crisis hotlines right away. Follow OpenUp's crisis procedure. If someone may be at risk, use "Who wrote this?" (purpose: safety) and escalate through the usual channels.
        </p>
      )}

      {error && <p className="text-sm text-red-600 mt-4">{error}</p>}
      {!data && !error && <p className="text-sm text-brand-ink/50 mt-6">Loading…</p>}
      {data && items.length === 0 && <p className="text-sm text-brand-ink/50 mt-6">{tab === 'reports' ? 'No open reports. Nice and calm.' : tab === 'safety' ? 'Nothing is waiting for a safety review.' : tab === 'hidden' ? 'No hidden content.' : 'No testimonials yet.'}</p>}

      <div className="space-y-3 mt-4">
        {items.map((i) => {
          const [statusLabel, statusCls] = STATUS[i.status] || STATUS.visible;
          return (
            <div key={`${i.kind}-${i.comment_id || i.testimonial_id}`} className={`bg-brand-surface rounded-2xl shadow-sm p-5 ${i.testimonial_id === focusPost ? 'ring-2 ring-amber-300' : ''}`}>
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap text-[11px] font-medium">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-brand-primary/10 text-brand-primary">
                      {i.kind === 'comment' ? <><IconMessageCircle size={12} /> Comment</> : <><IconQuote size={12} /> Story</>}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full ${statusCls}`}>{statusLabel}</span>
                    {i.category_label && <span className="px-2 py-0.5 rounded-full bg-brand-ink/5 text-brand-ink/60">{i.category_label}</span>}
                    <span className="text-brand-ink/45 font-normal">Anonymous Resident · {when(i.created_at)}{i.edited ? ' · edited' : ''}</span>
                  </div>
                  {i.kind === 'comment' && i.post_title && <p className="text-xs text-brand-ink/50 mt-1.5">On story: "{i.post_title}"</p>}
                  {i.title && <p className="font-semibold mt-1.5">{i.title}</p>}
                  <p className="text-sm text-brand-ink/75 mt-1 whitespace-pre-wrap break-words line-clamp-6">{i.body}</p>
                  {i.open_reports > 0 && (
                    <div className="mt-3 rounded-xl bg-rose-50 border border-rose-100 px-3 py-2">
                      <p className="text-xs font-semibold text-rose-800">{i.open_reports} open {i.open_reports === 1 ? 'report' : 'reports'} (reporters stay anonymous)</p>
                      <div className="flex flex-wrap gap-1.5 mt-1.5">
                        {Object.entries(i.reasons).map(([r, n]) => <span key={r} className="text-[11px] px-2 py-0.5 rounded-full bg-white text-rose-700 border border-rose-200">{r}{n > 1 ? ` ×${n}` : ''}</span>)}
                      </div>
                      {i.details.length > 0 && <ul className="mt-1.5 space-y-0.5 text-xs text-rose-900/80">{i.details.slice(0, 3).map((d, k) => <li key={k}>"{d}"</li>)}</ul>}
                    </div>
                  )}
                </div>
                <div className="flex flex-col gap-1.5 shrink-0 min-w-[9rem]">
                  {(i.open_reports > 0 || i.status === 'held') && i.status !== 'hidden' && (
                    <button onClick={() => { playClick(); moderate(i, 'keep'); }} onMouseEnter={playHover} className="interactive inline-flex items-center justify-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full text-white" style={{ backgroundColor: '#2b4d3f' }}>
                      <IconCheck size={13} /> {i.status === 'held' ? 'Approve & show' : 'Keep (dismiss)'}
                    </button>
                  )}
                  {i.status !== 'hidden' ? (
                    <button onClick={() => { playClick(); moderate(i, 'hide'); }} onMouseEnter={playHover} className="interactive inline-flex items-center justify-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-amber-300 text-amber-800 hover:bg-amber-50"><IconEyeOff size={13} /> Hide</button>
                  ) : (
                    <button onClick={() => { playClick(); moderate(i, 'restore'); }} onMouseEnter={playHover} className="interactive inline-flex items-center justify-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5"><IconEye size={13} /> Restore</button>
                  )}
                  <button onClick={() => { playClick(); setLookup(i); }} onMouseEnter={playHover} className="interactive inline-flex items-center justify-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5"><IconUserSearch size={13} /> Who wrote this?</button>
                  <button onClick={() => { playClick(); remove(i); }} onMouseEnter={playHover} className="interactive inline-flex items-center justify-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-red-300 text-red-600 hover:bg-red-50"><IconTrash size={13} /> Remove</button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {lookup && <IdentityLookup item={lookup} purposes={data?.purposes || {}} onClose={() => setLookup(null)} />}
    </AdminLayout>
  );
}

export default AdminCommunity;
