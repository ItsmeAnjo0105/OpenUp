import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconX, IconLoader2, IconRefresh, IconMessageCircle2, IconClock, IconCircleCheck, IconAlertTriangle } from '@tabler/icons-react';
import { API_URL, authHeader } from '../../config';
import { useMessageEvents } from '../../utils/messageStream';
import SupportOptions from './SupportOptions';

// "Connect to Psychologist" from the AI Companion. Lists ONLY psychologists who
// are online right now (live presence), free ones first. Picking one shows a
// confirmation with their photo and status; Start Conversation sends the
// request, opens (or reuses) the private conversation, and the psychologist is
// notified at once. The status updates live: Pending -> Accepted / Declined.
const drName = (n) => (/^dr\.?\s/i.test(n || '') ? n : `Dr. ${n}`);
const initials = (n) => (n || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

function Avatar({ p, size = 48 }) {
  return p.photo
    ? <img src={p.photo} alt="" className="rounded-full object-cover shrink-0" style={{ width: size, height: size }} />
    : <span className="rounded-full bg-brand-primary/10 text-brand-primary flex items-center justify-center font-semibold shrink-0" style={{ width: size, height: size, fontSize: size * 0.35 }}>{initials(p.name)}</span>;
}

function ConnectPsychologistModal({ urgent = false, incidentId = null, onClose }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [chosen, setChosen] = useState(null);
  const [sending, setSending] = useState(false);
  const [request, setRequest] = useState(null); // { request_id, status, psychologist_name, ... }
  const [link, setLink] = useState('');

  const load = useCallback(() => {
    setError('');
    fetch(`${API_URL}/crisis-companion/online-psychologists`, { headers: authHeader() })
      .then((r) => r.json().then((d) => ({ ok: r.ok, d })))
      .then(({ ok, d }) => { if (ok) setList(d.psychologists || []); else setError(d.error || 'Could not check who is online.'); })
      .catch(() => setError('Could not reach the server.'));
  }, []);
  useEffect(() => { const id = setTimeout(load, 0); return () => clearTimeout(id); }, [load]);

  // Live: psychologists going online/offline, and the answer to my request.
  useMessageEvents((e) => {
    if (e.type === 'presence' && !request) load();
    if (e.type === 'assist-updated' && request && e.payload?.request_id === request.request_id) setRequest((r) => ({ ...r, status: e.payload.status }));
  });

  const start = async () => {
    setSending(true); setError('');
    try {
      const r = await fetch(`${API_URL}/assistance-requests`, {
        method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ psychologist_id: chosen.psychologist_id, urgency: urgent ? 'critical' : 'normal' }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setError(d.error || 'Could not send your request.'); if (d.code === 'OFFLINE') { setChosen(null); load(); } return; }
      setRequest({ ...d.request, psychologist_name: d.request.psychologist_name || chosen.name });
      setLink(d.conversation_link);
    } catch { setError('Could not reach the server.'); } finally { setSending(false); }
  };
  const cancelRequest = async () => {
    await fetch(`${API_URL}/assistance-requests/${request.request_id}/cancel`, { method: 'POST', headers: authHeader() }).catch(() => {});
    setRequest(null); setChosen(null); load();
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/45 flex items-center justify-center p-3 sm:p-6" onClick={() => !sending && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="connect-title" className="bg-brand-surface rounded-3xl shadow-2xl w-full max-w-lg max-h-[94vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 p-5 pb-2">
          <div>
            <h2 id="connect-title" className="font-display text-xl font-semibold">Connect to a psychologist</h2>
            <p className="text-xs text-brand-ink/55 mt-0.5">Only psychologists who are online right now are shown.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-brand-ink/40 p-1"><IconX size={19} /></button>
        </div>

        <div className="p-5 pt-3 space-y-3">
          {error && <p role="alert" className="text-sm text-red-600 bg-red-50 rounded-xl px-3 py-2">{error}</p>}

          {request ? (
            <div className="rounded-2xl border border-brand-ink/10 p-4 text-center">
              {request.status === 'pending' && <>
                <span className="mx-auto w-12 h-12 rounded-full bg-amber-50 text-amber-700 flex items-center justify-center"><IconClock size={24} /></span>
                <p className="font-semibold mt-2">Request sent · Pending</p>
                <p className="text-sm text-brand-ink/65 mt-1">{drName(request.psychologist_name)} has been notified. You&apos;ll see here when they accept. Your message is already in your private conversation.</p>
              </>}
              {request.status === 'accepted' && <>
                <span className="mx-auto w-12 h-12 rounded-full bg-emerald-50 text-emerald-700 flex items-center justify-center"><IconCircleCheck size={24} /></span>
                <p className="font-semibold mt-2">Accepted</p>
                <p className="text-sm text-brand-ink/65 mt-1">{drName(request.psychologist_name)} accepted. Open the conversation to talk with them.</p>
              </>}
              {request.status === 'declined' && <>
                <span className="mx-auto w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center"><IconAlertTriangle size={24} /></span>
                <p className="font-semibold mt-2">Declined</p>
                <p className="text-sm text-brand-ink/65 mt-1">{drName(request.psychologist_name)} can&apos;t take this right now. You can ask someone else who is online.</p>
              </>}
              <div className="flex flex-col sm:flex-row gap-2 justify-center mt-4">
                {link && request.status !== 'declined' && <Link to={link} onClick={onClose} className="inline-flex items-center justify-center gap-1.5 text-sm font-semibold px-5 py-2.5 rounded-full bg-brand-primary text-white"><IconMessageCircle2 size={16} /> Open conversation</Link>}
                {request.status === 'pending' && <button type="button" onClick={cancelRequest} className="text-sm font-medium px-5 py-2.5 rounded-full border border-brand-ink/20">Cancel request</button>}
                {request.status === 'declined' && <button type="button" onClick={() => { setRequest(null); setChosen(null); load(); }} className="text-sm font-semibold px-5 py-2.5 rounded-full bg-brand-primary text-white">Choose someone else</button>}
              </div>
            </div>
          ) : chosen ? (
            <div className="rounded-2xl border border-brand-ink/10 p-5 text-center">
              <div className="flex justify-center"><Avatar p={chosen} size={72} /></div>
              <p className="font-semibold text-lg mt-2">{drName(chosen.name)}</p>
              {chosen.title && <p className="text-xs text-brand-ink/55">{chosen.title}</p>}
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 rounded-full px-2.5 py-0.5 mt-2"><span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" /> Online now{chosen.in_session ? ' · in a session' : ''}</p>
              <p className="text-sm text-brand-ink/65 mt-3">A private conversation with {drName(chosen.name)} will open in Messages, and they will be notified right away. You stay anonymous there unless you choose to share your identity.</p>
              <div className="flex flex-col-reverse sm:flex-row gap-2 justify-center mt-4">
                <button type="button" onClick={() => setChosen(null)} disabled={sending} className="text-sm font-medium px-5 py-2.5 rounded-full border border-brand-ink/20">Cancel</button>
                <button type="button" onClick={start} disabled={sending} className="inline-flex items-center justify-center gap-1.5 text-sm font-semibold px-5 py-2.5 rounded-full bg-brand-primary text-white disabled:opacity-60">
                  {sending ? <IconLoader2 size={16} className="animate-spin" /> : <IconMessageCircle2 size={16} />} Start Conversation
                </button>
              </div>
            </div>
          ) : !list ? (
            <p className="text-sm text-brand-ink/55 flex items-center gap-2 py-4"><IconLoader2 size={16} className="animate-spin" /> Checking who is online…</p>
          ) : list.length === 0 ? (
            <>
              <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4">
                <p className="font-semibold text-amber-900">No psychologist is online right now</p>
                <p className="text-sm text-amber-900/80 mt-1">There isn&apos;t anyone available for a live conversation at the moment. Please use the support below — you don&apos;t have to wait.</p>
                <button type="button" onClick={load} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-amber-900 underline"><IconRefresh size={13} /> Check again</button>
              </div>
              <SupportOptions incidentId={incidentId} />
            </>
          ) : (
            <ul className="space-y-2">
              {list.map((p) => (
                <li key={p.psychologist_id}>
                  <button type="button" onClick={() => setChosen(p)} className="w-full flex items-center gap-3 text-left rounded-2xl border border-brand-ink/10 p-3 hover:border-brand-primary/50 hover:bg-brand-primary/5">
                    <span className="relative"><Avatar p={p} /><span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-white" aria-label="Online" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium truncate">{drName(p.name)}</span>
                      <span className="block text-xs text-brand-ink/55 truncate">{p.specialties.length ? p.specialties.join(' · ') : (p.title || 'Licensed psychologist')}</span>
                    </span>
                    <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${p.in_session ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-700'}`}>{p.in_session ? 'In a session' : 'Online'}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {list && list.length > 0 && !request && !chosen && <p className="text-[11px] text-brand-ink/45">If you are in immediate danger, call 911 or the NCMH Crisis Hotline 1553 now.</p>}
        </div>
      </div>
    </div>
  );
}

export default ConnectPsychologistModal;
