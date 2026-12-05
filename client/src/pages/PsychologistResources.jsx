import { useEffect, useState } from 'react';
import { IconWriting, IconPlus, IconX, IconEye, IconPencil, IconSend, IconArrowBackUp, IconTrash, IconExternalLink, IconMessageExclamation, IconShieldCheck } from '@tabler/icons-react';
import PsychologistLayout from '../components/PsychologistLayout';
import PsychologistTopBar from '../components/PsychologistTopBar';
import RichText from '../components/resources/RichText';
import { RESOURCE_CATEGORIES, categoryByName } from '../data/resourceCategories';
import { getJson, TYPE_META } from '../utils/resourceApi';
import { confirmAction } from '../utils/confirm';
import { showToast } from '../utils/toast';

// Psychologists write Wellness Resources articles; an admin reviews each one
// before residents can see it.
const STATUS = {
  draft: { label: 'Draft', cls: 'bg-brand-ink/5 text-brand-ink/60' },
  pending: { label: 'Awaiting admin review', cls: 'bg-amber-50 text-amber-800' },
  changes_requested: { label: 'Changes requested', cls: 'bg-rose-50 text-rose-700' },
  approved: { label: 'Published', cls: 'bg-emerald-100 text-emerald-800' },
};
const TYPES = ['article', 'guide', 'activity', 'video', 'story'];
const EMPTY = { title: '', category: RESOURCE_CATEGORIES[1].name, resource_type: 'article', description: '', body: '', embed_url: '', source_name: '', source_url: '', tags: '' };
const inputCls = 'w-full border border-brand-ink/15 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-primary/40';
const wordCount = (s) => String(s || '').split(/\s+/).filter(Boolean).length;
const fmt = (d) => (d ? new Date(d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : '');
const send = (path, method, body) => getJson(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });

function Editor({ initial, onClose, onSaved }) {
  const editing = !!initial?.resource_id;
  const [f, setF] = useState(() => (editing ? {
    ...EMPTY, ...Object.fromEntries(Object.keys(EMPTY).map((k) => [k, initial[k] ?? ''])), tags: (initial.tags || []).join(', '),
  } : EMPTY));
  const [tab, setTab] = useState('write');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const cat = categoryByName(f.category);

  const save = async (e) => {
    e.preventDefault();
    setSaving(true); setError('');
    const r = editing ? await send(`/psychologist/resources/${initial.resource_id}`, 'PATCH', f) : await send('/psychologist/resources', 'POST', f);
    setSaving(false);
    if (r.error) { setError(r.error); return; }
    onSaved(editing ? 'Draft saved.' : 'Draft created. Submit it for review when it is ready.');
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-start sm:items-center justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-brand-surface rounded-2xl shadow-xl w-full max-w-3xl my-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 pt-5 pb-3 border-b border-brand-ink/[0.06]">
          <p className="font-display text-lg font-semibold">{editing ? 'Edit article' : 'Write an article'}</p>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 rounded-full text-brand-ink/40 hover:text-brand-ink/70 hover:bg-brand-ink/5"><IconX size={18} /></button>
        </div>
        <form onSubmit={save} className="px-6 py-5 max-h-[75vh] overflow-y-auto space-y-3">
          {error && <p className="text-sm text-red-600">{error}</p>}
          {initial?.review_note && initial.review_status === 'changes_requested' && (
            <div className="rounded-xl bg-rose-50 border border-rose-100 px-4 py-3 text-sm text-rose-800">
              <p className="font-semibold flex items-center gap-1.5"><IconMessageExclamation size={16} /> Admin feedback</p>
              <p className="mt-1 whitespace-pre-wrap">{initial.review_note}</p>
            </div>
          )}
          <label className="block"><span className="text-xs font-medium text-brand-ink/60 block mb-1">Title</span><input required value={f.title} onChange={set('title')} className={inputCls} /></label>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block"><span className="text-xs font-medium text-brand-ink/60 block mb-1">Category</span>
              <select value={f.category} onChange={set('category')} className={inputCls}>{RESOURCE_CATEGORIES.map((c) => <option key={c.slug} value={c.name}>{c.name}</option>)}</select>
            </label>
            <label className="block"><span className="text-xs font-medium text-brand-ink/60 block mb-1">Type</span>
              <select value={f.resource_type} onChange={set('resource_type')} className={inputCls}>{TYPES.map((t) => <option key={t} value={t}>{TYPE_META[t].label}</option>)}</select>
            </label>
          </div>
          <label className="block"><span className="text-xs font-medium text-brand-ink/60 block mb-1">Short description (shown on the card)</span><textarea value={f.description} onChange={set('description')} rows={2} maxLength={500} className={`${inputCls} resize-none`} /></label>

          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-medium text-brand-ink/60">Article text</span>
              <div className="flex gap-1 text-xs" role="tablist">
                {[['write', 'Write'], ['preview', 'Preview']].map(([k, l]) => (
                  <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`px-3 py-1 rounded-full ${tab === k ? 'bg-brand-primary text-white' : 'text-brand-ink/60 hover:bg-brand-ink/5'}`}>{l}</button>
                ))}
              </div>
            </div>
            {tab === 'write' ? (
              <textarea value={f.body} onChange={set('body')} rows={14} className={`${inputCls} font-mono text-[13px] leading-6`} placeholder={'## A heading\nA short paragraph.\n\n- A bullet point\n1. A numbered step\n> A gentle note'} />
            ) : (
              <div className="border border-brand-ink/10 rounded-lg px-4 py-4 min-h-[16rem]">{f.body ? <RichText text={f.body} accent={cat?.accent} /> : <p className="text-sm text-brand-ink/40">Nothing to preview yet.</p>}</div>
            )}
            <p className="text-[11px] text-brand-ink/45 mt-1">
              {wordCount(f.body)} words · Formatting: ## heading, - bullet, 1. step, &gt; note, **bold**, [link](https://...). Write in plain, kind language for residents, and avoid diagnosing.
            </p>
          </div>
          {f.resource_type === 'video' && (
            <label className="block"><span className="text-xs font-medium text-brand-ink/60 block mb-1">YouTube link</span><input value={f.embed_url} onChange={set('embed_url')} placeholder="https://www.youtube.com/watch?v=..." className={inputCls} /></label>
          )}
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block"><span className="text-xs font-medium text-brand-ink/60 block mb-1">Based on a source? Name it (optional)</span><input value={f.source_name} onChange={set('source_name')} placeholder="e.g. World Health Organization" className={inputCls} /></label>
            <label className="block"><span className="text-xs font-medium text-brand-ink/60 block mb-1">Source link (optional)</span><input value={f.source_url} onChange={set('source_url')} placeholder="https://" className={inputCls} /></label>
          </div>
          <label className="block"><span className="text-xs font-medium text-brand-ink/60 block mb-1">Topics / keywords (comma-separated)</span><input value={f.tags} onChange={set('tags')} placeholder="e.g. sleep, students, stress" className={inputCls} /></label>
          <div className="flex gap-2 pt-2">
            <button type="button" onClick={onClose} className="interactive flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20">Cancel</button>
            <button type="submit" disabled={saving} className="interactive flex-1 text-sm font-medium py-2.5 rounded-full bg-brand-primary text-white disabled:opacity-60">{saving ? 'Saving…' : 'Save draft'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function PsychologistResources() {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [editor, setEditor] = useState(null);
  const [preview, setPreview] = useState(null);

  const load = () => send('/psychologist/resources', 'GET').then(({ data, error: e }) => (e ? setError(e) : (setError(''), setRows(data))));
  useEffect(() => { load(); }, []);

  const act = (r, path, method, body, ok) => async () => {
    const res = await send(`/psychologist/resources/${r.resource_id}${path}`, method, body);
    if (res.error) return { error: res.error };
    showToast(ok); load();
    return undefined;
  };
  const submit = (r) => confirmAction({
    title: 'Submit for Review',
    message: 'An OpenUp admin will review your article before residents can see it. Your name and professional title will appear as the author.',
    details: [{ label: 'Article', value: r.title }],
    question: 'I confirm this is my own original writing, or that I have permission to use any material from others and have credited the source.',
    cancelLabel: 'Go Back', confirmLabel: 'Yes, Submit for Review', tone: 'important',
    onConfirm: act(r, '/submit', 'POST', { attest: true }, 'Submitted for review. You will be notified once an admin decides.'),
  });
  const withdraw = (r) => confirmAction({
    title: 'Withdraw from Review', message: 'The article goes back to your drafts so you can edit it. You can submit it again anytime.',
    question: 'Are you sure you want to withdraw this article from review?', cancelLabel: 'Keep in Review', confirmLabel: 'Yes, Withdraw', tone: 'neutral',
    onConfirm: act(r, '/withdraw', 'POST', null, 'Article withdrawn to your drafts.'),
  });
  const remove = (r) => confirmAction({
    title: 'Delete Draft', message: `"${r.title}" will be permanently deleted.`, question: 'Are you sure you want to delete this draft? This action cannot be undone.',
    cancelLabel: 'Cancel', confirmLabel: 'Yes, Delete', tone: 'destructive',
    onConfirm: act(r, '', 'DELETE', null, 'Draft deleted.'),
  });

  const counts = (rows || []).reduce((m, r) => ({ ...m, [r.review_status]: (m[r.review_status] || 0) + 1 }), {});

  return (
    <PsychologistLayout>
      <div className="flex items-start justify-between gap-4 mb-1 flex-wrap">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2"><IconWriting size={22} className="text-brand-primary" /> Wellness Articles</h1>
          <p className="text-brand-ink/60 text-sm">Write guides for residents' Wellness Resources. An admin reviews every article before it is published.</p>
        </div>
        <div className="flex items-center gap-3">
          <PsychologistTopBar />
          <button type="button" onClick={() => setEditor({})} className="interactive flex items-center gap-1.5 text-sm font-medium px-4 py-2.5 rounded-full text-white bg-brand-primary hover:bg-brand-primary-dark whitespace-nowrap"><IconPlus size={16} /> Write an article</button>
        </div>
      </div>

      <div className="grid sm:grid-cols-4 gap-3 mt-6">
        {[['draft', 'Drafts'], ['pending', 'Awaiting review'], ['changes_requested', 'Changes requested'], ['approved', 'Published']].map(([k, l]) => (
          <div key={k} className="bg-brand-surface rounded-2xl shadow-sm px-4 py-3">
            <p className="text-2xl font-semibold">{counts[k] || 0}</p>
            <p className="text-xs text-brand-ink/55">{l}</p>
          </div>
        ))}
      </div>

      <p className="flex items-center gap-1.5 text-xs text-brand-ink/50 mt-4"><IconShieldCheck size={14} className="text-emerald-600" /> Only verified psychologists can write articles. Write original content, credit any sources, and never include client information.</p>

      {error && <p className="text-sm text-red-600 mt-4">{error}</p>}
      {rows && rows.length === 0 && (
        <div className="mt-6 rounded-2xl border border-dashed border-brand-ink/15 px-6 py-10 text-center">
          <p className="font-medium">You haven't written any articles yet.</p>
          <p className="text-sm text-brand-ink/55 mt-1">Share practical guidance on coping, sleep, stress or supporting loved ones.</p>
          <button type="button" onClick={() => setEditor({})} className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark"><IconPlus size={16} /> Write your first article</button>
        </div>
      )}

      <div className="space-y-3 mt-5">
        {(rows || []).map((r) => {
          const st = STATUS[r.review_status] || STATUS.draft;
          const editable = ['draft', 'changes_requested'].includes(r.review_status);
          return (
            <div key={r.resource_id} className="bg-brand-surface rounded-2xl shadow-sm p-5">
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap text-[11px] font-medium">
                    <span className={`px-2 py-0.5 rounded-full ${st.cls}`}>{st.label}</span>
                    <span className="px-2 py-0.5 rounded-full bg-brand-primary/10 text-brand-primary">{r.category}</span>
                    <span className="text-brand-ink/45">{TYPE_META[r.resource_type]?.label}</span>
                  </div>
                  <p className="font-medium mt-1.5">{r.title}</p>
                  {r.description && <p className="text-sm text-brand-ink/60 mt-0.5 line-clamp-2">{r.description}</p>}
                  <p className="text-xs text-brand-ink/45 mt-1.5">
                    {r.review_status === 'pending' ? `Submitted ${fmt(r.submitted_at)}` : r.review_status === 'approved' ? `Published ${fmt(r.reviewed_at)}` : `Last edited ${fmt(r.updated_at)}`} · {wordCount(r.body)} words
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button type="button" onClick={() => setPreview(r)} className="interactive inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5"><IconEye size={14} /> Preview</button>
                  {editable && <button type="button" onClick={() => setEditor(r)} className="interactive inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5"><IconPencil size={14} /> Edit</button>}
                  {editable && <button type="button" onClick={() => submit(r)} className="interactive inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark"><IconSend size={14} /> Submit for review</button>}
                  {r.review_status === 'pending' && <button type="button" onClick={() => withdraw(r)} className="interactive inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5"><IconArrowBackUp size={14} /> Withdraw</button>}
                  {editable && <button type="button" onClick={() => remove(r)} className="interactive inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-red-300 text-red-600 hover:bg-red-50"><IconTrash size={14} /> Delete</button>}
                  {r.review_status === 'approved' && r.is_published && <a href={`/resources/r/${r.slug}`} target="_blank" rel="noreferrer" className="interactive inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5"><IconExternalLink size={14} /> View live</a>}
                </div>
              </div>
              {r.review_status === 'changes_requested' && r.review_note && (
                <div className="mt-3 rounded-xl bg-rose-50 border border-rose-100 px-4 py-3 text-sm text-rose-800">
                  <p className="font-semibold flex items-center gap-1.5"><IconMessageExclamation size={16} /> Admin feedback</p>
                  <p className="mt-1 whitespace-pre-wrap">{r.review_note}</p>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {editor && <Editor initial={editor.resource_id ? editor : null} onClose={() => setEditor(null)} onSaved={(msg) => { setEditor(null); showToast(msg); load(); }} />}
      {preview && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-start sm:items-center justify-center p-4 overflow-y-auto" onClick={() => setPreview(null)}>
          <div className="bg-brand-surface rounded-2xl shadow-xl w-full max-w-2xl my-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 pt-5 pb-3 border-b border-brand-ink/[0.06]">
              <p className="text-xs font-semibold uppercase tracking-wide text-brand-ink/50">Preview · how residents will see it</p>
              <button type="button" onClick={() => setPreview(null)} aria-label="Close" className="p-1 rounded-full text-brand-ink/40 hover:text-brand-ink/70 hover:bg-brand-ink/5"><IconX size={18} /></button>
            </div>
            <div className="px-6 py-5 max-h-[75vh] overflow-y-auto">
              <h2 className="font-display text-2xl font-semibold">{preview.title}</h2>
              {preview.description && <p className="text-brand-ink/65 mt-1.5">{preview.description}</p>}
              <div className="mt-5"><RichText text={preview.body} accent={categoryByName(preview.category)?.accent} /></div>
            </div>
          </div>
        </div>
      )}
    </PsychologistLayout>
  );
}

export default PsychologistResources;
