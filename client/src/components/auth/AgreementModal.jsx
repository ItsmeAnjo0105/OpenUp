import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { IconX, IconFileText, IconShieldLock, IconCheck } from '@tabler/icons-react';
import { API_URL } from '../../config';
import PolicyContent from '../PolicyContent';
import { TERMS_VERSION, TERMS_EFFECTIVE, TERMS_SECTIONS } from '../../utils/termsContent';
import { POLICY_VERSION, POLICY_EFFECTIVE_DATE, SECTIONS as LEGACY_POLICY } from '../../utils/privacyPolicy';

// Sign-up agreement pop-up. Shows the Terms and Conditions and the Privacy
// Policy (the same text as /terms and /privacy-policy). "I Agree" unlocks once
// the person has scrolled to the end of both documents.
//   onAgree()  -> the sign-up checkbox becomes checked
//   onClose()  -> closed without agreeing (checkbox stays unchecked)

function Sections({ sections }) {
  return sections.map((s) => (
    <section key={s.title} className="mt-5 first:mt-0">
      <h3 className="font-semibold text-slate-800">{s.title}</h3>
      {s.intro && <p className="text-sm text-slate-600 mt-1.5">{s.intro}</p>}
      {s.paragraphs?.map((p) => <p key={p} className="text-sm text-slate-600 mt-1.5 leading-relaxed">{p}</p>)}
      {s.points && (
        <ul className="list-disc pl-5 mt-1.5 space-y-1 text-sm text-slate-600 leading-relaxed">
          {s.points.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}
    </section>
  ));
}

const fmtDate = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-PH', { dateStyle: 'long' }) : '');

function AgreementModal({ onAgree, onClose }) {
  const [tab, setTab] = useState('terms');
  const [read, setRead] = useState({ terms: false, privacy: false });
  const [policy, setPolicy] = useState(null); // null = loading
  const scroller = useRef(null);

  useEffect(() => {
    let alive = true;
    fetch(`${API_URL}/privacy/policy/current`)
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}))
      .then((p) => { if (alive) setPolicy(p || {}); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  // Reached the end of the visible document? Short documents count as read at once.
  const check = () => {
    const el = scroller.current;
    if (!el) return;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 24) setRead((r) => (r[tab] ? r : { ...r, [tab]: true }));
  };
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = 0;
    const id = requestAnimationFrame(check);
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, policy]);

  const allRead = read.terms && read.privacy;
  const tabs = [
    { key: 'terms', label: 'Terms and Conditions', icon: IconFileText },
    { key: 'privacy', label: 'Privacy Policy', icon: IconShieldLock },
  ];

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/50 p-3 sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="agreement-title" className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-3xl bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 px-5 sm:px-7 pt-5 sm:pt-6">
          <div>
            <h2 id="agreement-title" className="font-extrabold text-xl text-slate-900">Before you sign up</h2>
            <p className="text-sm text-slate-500 mt-0.5">Please read both documents. Scroll to the end of each to continue.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"><IconX size={20} /></button>
        </div>

        <div role="tablist" aria-label="Agreements" className="mx-5 sm:mx-7 mt-4 grid grid-cols-2 gap-1 rounded-2xl bg-slate-100 p-1">
          {tabs.map(({ key, label, icon: Icon }) => (
            <button
              key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
              className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs sm:text-sm font-semibold transition ${tab === key ? 'bg-white text-teal-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
            >
              {read[key] ? <IconCheck size={15} className="text-teal-600" /> : <Icon size={15} />} {label}
            </button>
          ))}
        </div>

        <div ref={scroller} onScroll={check} tabIndex={0} className="mx-5 sm:mx-7 mt-3 flex-1 min-h-0 overflow-y-auto rounded-2xl border border-slate-100 bg-slate-50/60 px-4 sm:px-5 py-4 focus:outline-none focus:ring-2 focus:ring-teal-600">
          {tab === 'terms' ? (
            <>
              <p className="text-xs text-slate-400 mb-4">Version {TERMS_VERSION} · Effective {TERMS_EFFECTIVE}</p>
              <Sections sections={TERMS_SECTIONS} />
            </>
          ) : policy === null ? (
            <p className="text-sm text-slate-400">Loading…</p>
          ) : (
            <>
              <p className="text-xs text-slate-400 mb-4">
                Version {policy.version || POLICY_VERSION} · Effective {policy.effective_date ? fmtDate(policy.effective_date) : POLICY_EFFECTIVE_DATE}
              </p>
              {policy.content ? <PolicyContent content={policy.content} /> : <Sections sections={LEGACY_POLICY} />}
            </>
          )}
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 px-5 sm:px-7 py-4 sm:py-5">
          <p className="text-xs text-slate-500">
            {allRead ? 'Thank you for reading.' : `Still to read: ${[!read.terms && 'Terms and Conditions', !read.privacy && 'Privacy Policy'].filter(Boolean).join(' and ')}`}
          </p>
          <div className="flex gap-2 sm:shrink-0">
            <button type="button" onClick={onClose} className="flex-1 sm:flex-none px-5 py-2.5 rounded-full text-sm font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200">Cancel</button>
            {!allRead && tab === 'terms' && read.terms ? (
              <button type="button" onClick={() => setTab('privacy')} className="flex-1 sm:flex-none px-5 py-2.5 rounded-full text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800">Next: Privacy Policy</button>
            ) : (
              <button
                type="button" disabled={!allRead} onClick={onAgree}
                title={allRead ? undefined : 'Scroll to the end of both documents first'}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-6 py-2.5 rounded-full text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 shadow-lg shadow-teal-700/25 disabled:opacity-50 disabled:shadow-none disabled:cursor-not-allowed"
              >
                <IconCheck size={16} /> I Agree
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default AgreementModal;
