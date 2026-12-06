import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  IconHeart, IconHeartFilled, IconMessageCircle, IconDots, IconPencil, IconTrash, IconFlag, IconX, IconShieldLock,
  IconUser, IconSparkles, IconEyeOff, IconClock, IconChevronDown, IconPhoneCall, IconHeartHandshake, IconCheck,
} from '@tabler/icons-react';
import Layout from '../components/Layout';
import { getJson } from '../utils/resourceApi';
import { confirmAction } from '../utils/confirm';
import { showToast } from '../utils/toast';

// Testimonials: residents share anonymously. The API never sends author names,
// emails or photos, so nothing identifying can leak through the browser.
const CATEGORY_STYLE = {
  personal_journey: 'bg-emerald-50 text-emerald-800',
  mental_health_experience: 'bg-indigo-50 text-indigo-800',
  small_victories: 'bg-amber-50 text-amber-800',
  lessons_learned: 'bg-sky-50 text-sky-800',
  words_of_encouragement: 'bg-rose-50 text-rose-800',
  supporting_others: 'bg-teal-50 text-teal-800',
};
const GUIDELINES = [
  "Respect everyone's experiences.",
  'Do not judge or shame others.',
  "Do not share another person's private information.",
  'Avoid harmful, threatening, or discriminatory comments.',
  "Remember that everyone's healing journey is different.",
  'Testimonials are personal experiences, not professional medical advice.',
];
const PRIVACY_NOTE = 'Your testimonial will appear anonymously to other residents. Your account identity will remain protected in the public Testimonials section.';
const send = (path, method, body) => getJson(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const when = (d) => new Date(d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
const inputCls = 'w-full border border-brand-ink/15 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-primary/40';

function Avatar({ size = 40 }) {
  return (
    <span className="rounded-full bg-gradient-to-br from-[#DDEFE6] to-[#C9E3D6] text-brand-primary flex items-center justify-center shrink-0" style={{ width: size, height: size }} aria-hidden="true">
      <IconUser size={size * 0.5} stroke={1.8} />
    </span>
  );
}

function Modal({ title, onClose, children, wide }) {
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-start sm:items-center justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`bg-brand-surface rounded-3xl shadow-xl w-full ${wide ? 'max-w-2xl' : 'max-w-md'} my-6`} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 pt-5 pb-3">
          <p className="font-display text-lg font-semibold">{title}</p>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-full text-brand-ink/40 hover:text-brand-ink/70 hover:bg-brand-ink/5"><IconX size={18} /></button>
        </div>
        <div className="px-6 pb-6">{children}</div>
      </div>
    </div>
  );
}

// Small "⋯" menu that closes on outside click.
function Menu({ items }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  if (!items.length) return null;
  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen(!open)} aria-label="More options" aria-expanded={open} className="p-1.5 rounded-full text-brand-ink/40 hover:text-brand-ink/70 hover:bg-brand-ink/5"><IconDots size={18} /></button>
      {open && (
        <div className="absolute right-0 mt-1 w-44 bg-white rounded-xl shadow-lg border border-brand-ink/10 py-1 z-20">
          {items.map((it) => (
            <button key={it.label} type="button" disabled={it.disabled} onClick={() => { setOpen(false); it.onClick(); }}
              className={`w-full flex items-center gap-2 px-3 py-2 text-sm text-left disabled:opacity-50 disabled:cursor-default ${it.danger ? 'text-red-600 hover:bg-red-50' : 'text-brand-ink/80 hover:bg-brand-ink/5'}`}>
              <it.Icon size={16} /> {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function StatusNote({ status, kind = 'story' }) {
  if (status === 'held') {
    return (
      <p className="flex gap-2 rounded-xl bg-amber-50 border border-amber-100 px-3 py-2 text-xs text-amber-900 leading-relaxed">
        <IconClock size={15} className="shrink-0 mt-0.5" />
        Only you can see this {kind} for now. Our team is reviewing it to make sure you're okay. If you need support right away, call 1553 or open the AI Crisis Companion.
      </p>
    );
  }
  if (status === 'hidden') {
    return (
      <p className="flex gap-2 rounded-xl bg-brand-ink/5 px-3 py-2 text-xs text-brand-ink/65 leading-relaxed">
        <IconEyeOff size={15} className="shrink-0 mt-0.5" />
        A moderator hid this {kind} because it may not follow the guidelines. Only you can see it.
      </p>
    );
  }
  return null;
}

function SafetyModal({ onClose }) {
  return (
    <Modal title="We're here for you" onClose={onClose}>
      <p className="text-sm text-brand-ink/70 leading-relaxed">
        Thank you for sharing. It sounds like you may be going through something very heavy. Your post is saved, and only you can see it for now while our team checks in.
      </p>
      <div className="mt-4 space-y-2">
        <a href="tel:1553" className="flex items-center gap-3 rounded-2xl bg-rose-50 border border-rose-100 px-4 py-3 text-sm text-rose-900 hover:bg-rose-100 transition-colors">
          <IconPhoneCall size={20} /> <span><b>NCMH Crisis Hotline 1553</b> · free, 24/7</span>
        </a>
        <a href="tel:911" className="flex items-center gap-3 rounded-2xl bg-rose-50 border border-rose-100 px-4 py-3 text-sm text-rose-900 hover:bg-rose-100 transition-colors">
          <IconPhoneCall size={20} /> <span>In immediate danger? Call <b>911</b></span>
        </a>
        <Link to="/crisis-companion" className="flex items-center gap-3 rounded-2xl bg-brand-primary/10 px-4 py-3 text-sm text-brand-primary font-medium hover:bg-brand-primary/15 transition-colors">
          <IconHeartHandshake size={20} /> Talk to the AI Crisis Companion now
        </Link>
        <Link to="/booking" className="flex items-center gap-3 rounded-2xl border border-brand-ink/10 px-4 py-3 text-sm font-medium hover:bg-brand-ink/5 transition-colors">
          <IconUser size={20} /> Book a session with a psychologist
        </Link>
      </div>
      <button type="button" onClick={onClose} className="mt-5 w-full text-sm font-medium py-2.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5">Close</button>
    </Modal>
  );
}

function ReportModal({ target, reasons, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [error, setError] = useState('');
  const submit = () => {
    setError('');
    if (!reason) { setError('Choose a reason.'); return; }
    if (reason === 'other' && !details.trim()) { setError('Tell us briefly what is wrong.'); return; }
    confirmAction({
      title: 'Submit Report',
      message: "A moderator will review it. Your report is private: the person you're reporting and other residents won't know it was you.",
      details: [{ label: 'Reason', value: reasons[reason] }],
      question: `Are you sure you want to report this ${target.kind}?`,
      cancelLabel: 'Go Back', confirmLabel: 'Yes, Submit Report', tone: 'neutral',
      onConfirm: async () => {
        const r = await send(target.path, 'POST', { reason, details });
        if (r.error) { setError(r.error); return { error: r.error }; }
        onDone();
        return undefined;
      },
    });
  };
  return (
    <Modal title={`Report this ${target.kind}`} onClose={onClose}>
      <p className="text-sm text-brand-ink/60 mb-3">What's wrong with it?</p>
      <div className="space-y-1.5" role="radiogroup">
        {Object.entries(reasons).map(([k, label]) => (
          <label key={k} className={`flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-sm cursor-pointer transition-colors ${reason === k ? 'border-brand-primary bg-brand-primary/5' : 'border-brand-ink/10 hover:bg-brand-ink/[0.03]'}`}>
            <input type="radio" name="reason" value={k} checked={reason === k} onChange={() => setReason(k)} className="accent-[#2F5D50]" /> {label}
          </label>
        ))}
      </div>
      <textarea value={details} onChange={(e) => setDetails(e.target.value)} rows={2} maxLength={500} placeholder={reason === 'other' ? 'Tell us what is wrong (required)' : 'Anything else we should know? (optional)'} className={`${inputCls} mt-3 resize-none`} />
      {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
      <div className="flex gap-2 mt-4">
        <button type="button" onClick={onClose} className="flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5">Cancel</button>
        <button type="button" onClick={submit} className="flex-1 text-sm font-medium py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">Continue</button>
      </div>
    </Modal>
  );
}

// Write -> Review -> Post. Also used for editing.
function ShareModal({ categories, initial, onClose, onSaved }) {
  const editing = !!initial;
  const [step, setStep] = useState('write');
  const [f, setF] = useState({ title: initial?.title || '', category: initial?.category || '', body: initial?.body || '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showRules, setShowRules] = useState(!editing);

  const toReview = (e) => {
    e.preventDefault();
    if (f.body.trim().length < 10) { setError('Please write at least a sentence or two.'); return; }
    setError(''); setStep('review');
  };
  const publish = async () => {
    setBusy(true); setError('');
    const r = editing ? await send(`/testimonials/${initial.testimonial_id}`, 'PATCH', f) : await send('/testimonials', 'POST', f);
    setBusy(false);
    if (r.error) { setError(r.error); return; }
    onSaved(r.data);
  };

  return (
    <Modal title={editing ? 'Edit your story' : step === 'write' ? 'Share your story' : 'Review before posting'} onClose={onClose} wide>
      <p className="flex gap-2 rounded-2xl bg-emerald-50 border border-emerald-100 px-4 py-3 text-sm text-emerald-900 leading-relaxed">
        <IconShieldLock size={18} className="shrink-0 mt-0.5" /> {PRIVACY_NOTE}
      </p>

      {step === 'write' ? (
        <form onSubmit={toReview} className="mt-4 space-y-4">
          <div>
            <p className="text-xs font-medium text-brand-ink/60 mb-2">Category (optional)</p>
            <div className="flex flex-wrap gap-2">
              {Object.entries(categories).map(([k, label]) => (
                <button key={k} type="button" onClick={() => setF({ ...f, category: f.category === k ? '' : k })} aria-pressed={f.category === k}
                  className={`text-xs font-medium px-3 py-1.5 rounded-full border transition-colors ${f.category === k ? 'bg-brand-primary text-white border-brand-primary' : 'border-brand-ink/15 text-brand-ink/70 hover:bg-brand-primary/5 hover:border-brand-primary/40'}`}>{label}</button>
              ))}
            </div>
          </div>
          <label className="block">
            <span className="text-xs font-medium text-brand-ink/60 block mb-1">Title (optional)</span>
            <input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={120} placeholder="e.g. The day I asked for help" className={inputCls} />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-brand-ink/60 block mb-1">Your story</span>
            <textarea value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} rows={8} maxLength={5000} autoFocus
              placeholder="Share what you've been through, what helped, or a few words for someone who might need them..." className={`${inputCls} leading-relaxed`} />
            <span className="text-[11px] text-brand-ink/40 block text-right mt-1">{f.body.length}/5000</span>
          </label>

          <div className="rounded-2xl border border-brand-ink/10">
            <button type="button" onClick={() => setShowRules(!showRules)} aria-expanded={showRules} className="w-full flex items-center justify-between px-4 py-3 text-sm font-medium">
              Testimonials guidelines <IconChevronDown size={16} className={`transition-transform ${showRules ? 'rotate-180' : ''}`} />
            </button>
            {showRules && (
              <ul className="px-4 pb-3 space-y-1.5 text-sm text-brand-ink/70">
                {GUIDELINES.map((g) => <li key={g} className="flex gap-2"><IconCheck size={15} className="text-emerald-600 shrink-0 mt-0.5" /> {g}</li>)}
              </ul>
            )}
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5">Cancel</button>
            <button type="submit" className="flex-1 text-sm font-medium py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">Review</button>
          </div>
        </form>
      ) : (
        <div className="mt-4">
          <p className="text-xs font-medium text-brand-ink/50 mb-2">This is how other residents will see it:</p>
          <div className="rounded-2xl border border-brand-ink/10 bg-brand-bg/50 p-5">
            <div className="flex items-center gap-3">
              <Avatar size={36} />
              <div>
                <p className="text-sm font-semibold">Anonymous Resident</p>
                <p className="text-xs text-brand-ink/45">Just now</p>
              </div>
              {f.category && <span className={`ml-auto text-[11px] font-medium px-2.5 py-1 rounded-full ${CATEGORY_STYLE[f.category]}`}>{categories[f.category]}</span>}
            </div>
            {f.title.trim() && <p className="font-display text-lg font-semibold mt-3">{f.title.trim()}</p>}
            <p className="text-[15px] text-brand-ink/80 leading-relaxed mt-2 whitespace-pre-wrap break-words">{f.body.trim()}</p>
          </div>
          <p className="text-xs text-brand-ink/50 mt-3">Please check that you haven't included your name or anyone else's private information.</p>
          {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
          <div className="flex gap-2 mt-4">
            <button type="button" onClick={() => setStep('write')} className="flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5">Back to edit</button>
            <button type="button" disabled={busy} onClick={publish} className="flex-1 text-sm font-medium py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark disabled:opacity-60">{busy ? 'Posting…' : editing ? 'Save changes' : 'Post anonymously'}</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function Comments({ post, reasons, onCount, onSafety }) {
  const [rows, setRows] = useState(null);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(null);
  const [editText, setEditText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState(null);
  const base = `/testimonials/${post.testimonial_id}/comments`;

  const load = useCallback(() => send(base, 'GET').then(({ data, error: e }) => (e ? setError(e) : setRows(data))), [base]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (rows) onCount(rows.length); }, [rows, onCount]);

  const add = async (e) => {
    e.preventDefault();
    if (!draft.trim()) return;
    setBusy(true); setError('');
    const r = await send(base, 'POST', { body: draft });
    setBusy(false);
    if (r.error) { setError(r.error); return; }
    setRows((x) => [...(x || []), r.data.comment]); setDraft('');
    if (r.data.safety_prompt) onSafety();
  };
  const save = async (c) => {
    const r = await send(`${base}/${c.comment_id}`, 'PATCH', { body: editText });
    if (r.error) { setError(r.error); return; }
    setRows((x) => x.map((y) => (y.comment_id === c.comment_id ? { ...y, ...r.data.comment } : y))); setEditing(null);
    if (r.data.safety_prompt) onSafety();
  };
  const remove = (c) => confirmAction({
    title: 'Delete Comment', message: 'Your comment will be permanently removed.', question: 'Are you sure you want to delete your comment?',
    cancelLabel: 'Cancel', confirmLabel: 'Yes, Delete', tone: 'destructive',
    onConfirm: async () => {
      const r = await send(`${base}/${c.comment_id}`, 'DELETE');
      if (r.error) return { error: r.error };
      setRows((x) => x.filter((y) => y.comment_id !== c.comment_id)); showToast('Comment deleted.');
      return undefined;
    },
  });

  return (
    <div className="mt-4 pt-4 border-t border-brand-ink/[0.06]">
      {!rows && !error && <p className="text-sm text-brand-ink/45">Loading comments…</p>}
      {rows && rows.length === 0 && <p className="text-sm text-brand-ink/50">No comments yet. Be the first to share some encouragement.</p>}
      <ul className="space-y-3">
        {(rows || []).map((c) => (
          <li key={c.comment_id} className="flex gap-3">
            <Avatar size={30} />
            <div className="flex-1 min-w-0">
              <div className="rounded-2xl bg-brand-bg px-3.5 py-2.5">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[13px] font-semibold">{c.author_label}</span>
                  {c.is_story_author && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-brand-primary/10 text-brand-primary">Story author</span>}
                  {c.is_mine && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-brand-ink/10 text-brand-ink/70">You</span>}
                  <span className="text-[11px] text-brand-ink/40">· {when(c.created_at)}{c.edited ? ' · edited' : ''}</span>
                  <span className="ml-auto -my-1">
                    <Menu items={c.is_mine ? [
                      ...(c.status !== 'hidden' ? [{ label: 'Edit', Icon: IconPencil, onClick: () => { setEditing(c.comment_id); setEditText(c.body); } }] : []),
                      { label: 'Delete', Icon: IconTrash, danger: true, onClick: () => remove(c) },
                    ] : [{ label: c.reported_by_me ? 'Reported' : 'Report', Icon: IconFlag, disabled: c.reported_by_me, onClick: () => setReport(c) }]} />
                  </span>
                </div>
                {editing === c.comment_id ? (
                  <div className="mt-1.5">
                    <textarea value={editText} onChange={(e) => setEditText(e.target.value)} rows={2} maxLength={1500} className={`${inputCls} bg-white`} />
                    <div className="flex gap-2 mt-1.5 justify-end">
                      <button type="button" onClick={() => setEditing(null)} className="text-xs font-medium px-3 py-1 rounded-full hover:bg-brand-ink/5">Cancel</button>
                      <button type="button" onClick={() => save(c)} className="text-xs font-medium px-3 py-1 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">Save</button>
                    </div>
                  </div>
                ) : <p className="text-sm text-brand-ink/80 mt-0.5 whitespace-pre-wrap break-words leading-relaxed">{c.body}</p>}
              </div>
              {c.is_mine && c.status !== 'visible' && <div className="mt-1.5"><StatusNote status={c.status} kind="comment" /></div>}
            </div>
          </li>
        ))}
      </ul>
      {error && <p className="text-sm text-red-600 mt-2">{error}</p>}
      {post.status === 'visible' && (
        <form onSubmit={add} className="mt-3 flex gap-2 items-end">
          <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={1} maxLength={1500} placeholder="Write a kind comment…" aria-label="Write a comment"
            className={`${inputCls} resize-none min-h-[42px]`} />
          <button type="submit" disabled={busy || !draft.trim()} className="shrink-0 text-sm font-medium px-4 py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark disabled:opacity-50">{busy ? '…' : 'Comment'}</button>
        </form>
      )}
      <p className="text-[11px] text-brand-ink/40 mt-1.5">Comments appear as "Anonymous Member". Please keep them kind and supportive.</p>
      {report && <ReportModal target={{ kind: 'comment', path: `${base}/${report.comment_id}/report` }} reasons={reasons} onClose={() => setReport(null)}
        onDone={() => { setReport(null); setRows((x) => x.map((y) => (y.comment_id === report.comment_id ? { ...y, reported_by_me: true } : y))); showToast('Thank you. A moderator will review it.'); }} />}
    </div>
  );
}

function StoryCard({ post, categories, reasons, onChange, onCountFor, onEdit, onDelete, onSafety, focused }) {
  // Opened from a "New comment on your testimonial" notification: show its comments.
  const [open, setOpen] = useState(Boolean(focused));
  const [expanded, setExpanded] = useState(false);
  const [report, setReport] = useState(false);
  const long = post.body.length > 420;
  const id = post.testimonial_id;
  const setCount = useCallback((n) => onCountFor(id, n), [id, onCountFor]);

  const helpful = async () => {
    const r = await send(`/testimonials/${post.testimonial_id}/helpful`, 'POST');
    if (r.error) { showToast(r.error, 'error'); return; }
    onChange({ ...post, ...r.data });
  };

  return (
    <article id={`story-${post.testimonial_id}`} className={`bg-brand-surface rounded-3xl border shadow-sm p-5 sm:p-6 transition-shadow hover:shadow-md scroll-mt-6 ${focused ? 'border-brand-primary' : 'border-brand-ink/[0.06]'}`}>
      <div className="flex items-start gap-3">
        <Avatar />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <p className="text-sm font-semibold">{post.author_label}</p>
            {post.is_mine && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-brand-ink/10 text-brand-ink/70">You</span>}
          </div>
          <p className="text-xs text-brand-ink/45">{when(post.created_at)}{post.edited ? ' · edited' : ''}</p>
        </div>
        {post.category && <span className={`hidden sm:inline text-[11px] font-medium px-2.5 py-1 rounded-full ${CATEGORY_STYLE[post.category] || 'bg-brand-ink/5'}`}>{categories[post.category]}</span>}
        <Menu items={post.is_mine ? [
          ...(post.status !== 'hidden' ? [{ label: 'Edit', Icon: IconPencil, onClick: () => onEdit(post) }] : []),
          { label: 'Delete', Icon: IconTrash, danger: true, onClick: () => onDelete(post) },
        ] : [{ label: post.reported_by_me ? 'Reported' : 'Report', Icon: IconFlag, disabled: post.reported_by_me, onClick: () => setReport(true) }]} />
      </div>
      {post.category && <span className={`sm:hidden inline-block mt-3 text-[11px] font-medium px-2.5 py-1 rounded-full ${CATEGORY_STYLE[post.category] || 'bg-brand-ink/5'}`}>{categories[post.category]}</span>}
      {post.is_mine && post.status !== 'visible' && <div className="mt-3"><StatusNote status={post.status} /></div>}
      {post.title && <h2 className="font-display text-lg font-semibold mt-3 leading-snug">{post.title}</h2>}
      <p className={`text-[15px] text-brand-ink/80 leading-relaxed whitespace-pre-wrap break-words ${post.title ? 'mt-1.5' : 'mt-3'}`}>
        {long && !expanded ? `${post.body.slice(0, 420).trimEnd()}…` : post.body}
      </p>
      {long && <button type="button" onClick={() => setExpanded(!expanded)} className="text-sm font-medium text-brand-primary hover:underline mt-1">{expanded ? 'Show less' : 'Read more'}</button>}

      <div className="flex items-center gap-2 mt-4 flex-wrap">
        <button type="button" onClick={helpful} disabled={post.is_mine || post.status !== 'visible'} aria-pressed={post.helped_by_me}
          title={post.is_mine ? 'You can see how many people this helped' : 'Let the author know this helped you'}
          className={`inline-flex items-center gap-1.5 text-sm font-medium px-3.5 py-1.5 rounded-full border transition-colors disabled:cursor-default ${post.helped_by_me ? 'bg-rose-50 border-rose-200 text-rose-700' : 'border-brand-ink/12 text-brand-ink/65 enabled:hover:bg-rose-50 enabled:hover:border-rose-200 enabled:hover:text-rose-700'}`}>
          {post.helped_by_me ? <IconHeartFilled size={16} /> : <IconHeart size={16} />} This helped me{post.helpful_count ? ` · ${post.helpful_count}` : ''}
        </button>
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}
          className={`inline-flex items-center gap-1.5 text-sm font-medium px-3.5 py-1.5 rounded-full border transition-colors ${open ? 'bg-brand-primary/10 border-brand-primary/30 text-brand-primary' : 'border-brand-ink/12 text-brand-ink/65 hover:bg-brand-primary/5 hover:border-brand-primary/30 hover:text-brand-primary'}`}>
          <IconMessageCircle size={16} /> {open ? 'Hide comments' : 'View comments'}{post.comment_count ? ` · ${post.comment_count}` : ''}
        </button>
      </div>
      {open && <Comments post={post} reasons={reasons} onCount={setCount} onSafety={onSafety} />}
      {report && <ReportModal target={{ kind: 'testimonial', path: `/testimonials/${post.testimonial_id}/report` }} reasons={reasons} onClose={() => setReport(false)}
        onDone={() => { setReport(false); onChange({ ...post, reported_by_me: true }); showToast('Thank you. A moderator will review it.'); }} />}
    </article>
  );
}

function Community() {
  const [searchParams] = useSearchParams();
  const focusId = Number(searchParams.get('story')) || null;
  const [posts, setPosts] = useState(null);
  useEffect(() => {
    if (!focusId || !posts) return;
    document.getElementById(`story-${focusId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [focusId, posts]);
  const [categories, setCategories] = useState({});
  const [reasons, setReasons] = useState({});
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [mine, setMine] = useState(false);
  const [sort, setSort] = useState('newest');
  const [compose, setCompose] = useState(null); // {} new, or a post to edit
  const [safety, setSafety] = useState(false);

  const load = useCallback(() => {
    const q = new URLSearchParams({ sort, ...(filter ? { category: filter } : {}), ...(mine ? { mine: 'true' } : {}) });
    send(`/testimonials?${q}`, 'GET').then(({ data, error: e }) => {
      if (e) { setError(e); return; }
      setError(''); setPosts(data.testimonials); setCategories(data.categories); setReasons(data.report_reasons);
    });
  }, [sort, filter, mine]);
  useEffect(() => { load(); }, [load]);

  const update = useCallback((p) => setPosts((xs) => xs.map((x) => (x.testimonial_id === p.testimonial_id ? p : x))), []);
  const countFor = useCallback((id, n) => setPosts((xs) => (xs.some((x) => x.testimonial_id === id && x.comment_count !== n)
    ? xs.map((x) => (x.testimonial_id === id ? { ...x, comment_count: n } : x)) : xs)), []);
  const remove = (p) => confirmAction({
    title: 'Delete Testimonial', message: 'Your story and its comments will be permanently removed.', question: 'Are you sure you want to delete your testimonial? This cannot be undone.',
    cancelLabel: 'Cancel', confirmLabel: 'Yes, Delete', tone: 'destructive',
    onConfirm: async () => {
      const r = await send(`/testimonials/${p.testimonial_id}`, 'DELETE');
      if (r.error) return { error: r.error };
      setPosts((xs) => xs.filter((x) => x.testimonial_id !== p.testimonial_id)); showToast('Your testimonial was deleted.');
      return undefined;
    },
  });
  const saved = (data) => {
    const wasEdit = !!compose?.testimonial_id;
    setCompose(null);
    if (wasEdit) update({ ...compose, ...data.testimonial, comment_count: compose.comment_count, helpful_count: compose.helpful_count, helped_by_me: compose.helped_by_me });
    else setPosts((xs) => [data.testimonial, ...(xs || [])]);
    if (data.safety_prompt) setSafety(true);
    else showToast(wasEdit ? 'Your changes were saved.' : 'Thank you for sharing your story.');
  };

  return (
    <Layout>
      <div className="max-w-3xl mx-auto pb-12">
        <header className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#2F5D50] via-[#3A7A62] to-[#5E9E7E] text-white px-6 py-8 sm:px-9">
          <div className="absolute -right-10 -top-12 w-52 h-52 rounded-full bg-white/10" aria-hidden="true" />
          <div className="absolute right-20 -bottom-16 w-40 h-40 rounded-full bg-white/5" aria-hidden="true" />
          <div className="relative">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium bg-white/15 rounded-full px-3 py-1"><IconSparkles size={14} /> Every story matters</span>
            <h1 className="font-display text-3xl font-semibold mt-3">Testimonials</h1>
            <p className="text-white/85 mt-2 max-w-xl leading-relaxed">Every story matters. Share your journey, encourage someone, and remind others that they are not alone.</p>
            <p className="flex items-center gap-1.5 text-sm text-white/75 mt-3"><IconShieldLock size={16} /> Share your experiences, stories, and words of encouragement. Your identity will remain anonymous to other residents.</p>
            <button type="button" onClick={() => setCompose({})} className="mt-5 inline-flex items-center gap-2 text-sm font-semibold px-5 py-2.5 rounded-full bg-white text-brand-primary shadow hover:bg-emerald-50 transition-colors">
              <IconPencil size={17} /> Share Your Story
            </button>
          </div>
        </header>

        <div className="mt-6 flex flex-wrap items-center gap-2">
          {[['', 'All stories'], ...Object.entries(categories)].map(([k, l]) => (
            <button key={k || 'all'} type="button" onClick={() => setFilter(k)} aria-pressed={filter === k}
              className={`text-xs font-medium px-3.5 py-1.5 rounded-full transition-colors ${filter === k ? 'bg-brand-primary text-white' : 'bg-brand-surface border border-brand-ink/10 text-brand-ink/70 hover:border-brand-primary/40 hover:bg-brand-primary/5'}`}>{l}</button>
          ))}
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 flex-wrap">
          <label className="inline-flex items-center gap-2 text-sm text-brand-ink/70 cursor-pointer">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} className="accent-[#2F5D50]" /> Only my stories
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-brand-ink/55">Sort
            <select value={sort} onChange={(e) => setSort(e.target.value)} className="rounded-full border border-brand-ink/15 bg-white px-3 py-1.5 text-sm text-brand-ink">
              <option value="newest">Newest</option>
              <option value="helpful">Most helpful</option>
            </select>
          </label>
        </div>

        {error && <p className="text-sm text-red-600 mt-5">{error}</p>}
        {!posts && !error && <p className="text-sm text-brand-ink/50 mt-6">Loading stories…</p>}
        {posts && posts.length === 0 && (
          <div className="mt-6 rounded-3xl border border-dashed border-brand-ink/15 px-6 py-12 text-center">
            <span className="inline-flex w-12 h-12 rounded-full bg-brand-primary/10 text-brand-primary items-center justify-center"><IconHeartHandshake size={24} /></span>
            <p className="font-display text-lg font-semibold mt-3">{mine ? "You haven't shared a story yet" : filter ? 'No stories in this category yet' : 'No stories yet'}</p>
            <p className="text-sm text-brand-ink/55 mt-1">Your experience could be exactly what someone needs to hear today.</p>
            <button type="button" onClick={() => setCompose({})} className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark"><IconPencil size={16} /> Share Your Story</button>
          </div>
        )}
        <div className="space-y-4 mt-5">
          {(posts || []).map((p) => (
            <StoryCard key={p.testimonial_id} focused={p.testimonial_id === focusId} post={p} categories={categories} reasons={reasons} onChange={update} onCountFor={countFor}
              onEdit={(x) => setCompose(x)} onDelete={remove} onSafety={() => setSafety(true)} />
          ))}
        </div>

        <p className="text-xs text-brand-ink/45 text-center mt-8 max-w-lg mx-auto leading-relaxed">
          Testimonials are personal experiences, not professional medical advice. If you're in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline 1553, or open the <Link to="/crisis-companion" className="underline hover:text-brand-primary">AI Crisis Companion</Link>.
        </p>
      </div>

      {compose && <ShareModal categories={categories} initial={compose.testimonial_id ? compose : null} onClose={() => setCompose(null)} onSaved={saved} />}
      {safety && <SafetyModal onClose={() => setSafety(false)} />}
    </Layout>
  );
}

export default Community;
