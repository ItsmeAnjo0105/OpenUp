import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IconHandStop, IconLoader2, IconX } from '@tabler/icons-react';
import { API_URL, authHeader } from '../config';
import { useMessageEvents } from '../utils/messageStream';

// Psychologists: residents asking for help from the AI Companion, live on any
// page. Accept opens the conversation in Resident Inquiries; Decline tells the
// resident to choose someone else. Requests already answered disappear.
function AssistanceRequestAlerts() {
  const navigate = useNavigate();
  const [requests, setRequests] = useState([]);
  const [busy, setBusy] = useState(null);
  const [hidden, setHidden] = useState(() => new Set());

  const load = useCallback(() => {
    fetch(`${API_URL}/psychologists/me/assistance-requests`, { headers: authHeader() })
      .then((r) => (r.ok ? r.json() : { requests: [] }))
      .then((d) => setRequests(d.requests || []))
      .catch(() => {});
  }, []);
  useEffect(() => { const id = setTimeout(load, 0); const poll = setInterval(load, 60000); return () => { clearTimeout(id); clearInterval(poll); }; }, [load]);
  useMessageEvents((e) => {
    if (e.type === 'assist-new' || e.type === 'assist-updated' || e.type === 'resync') load();
  });

  const respond = async (r, accept) => {
    setBusy(r.request_id);
    try {
      const res = await fetch(`${API_URL}/assistance-requests/${r.request_id}/respond`, {
        method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ accept }),
      });
      const d = await res.json().catch(() => ({}));
      setRequests((list) => list.filter((x) => x.request_id !== r.request_id));
      if (res.ok && accept) navigate(d.conversation_link || `/psychologist/inquiries?resident=${r.resident_id}`);
    } finally { setBusy(null); }
  };

  const visible = requests.filter((r) => !hidden.has(r.request_id));
  if (!visible.length) return null;
  return (
    <div className="fixed bottom-4 left-4 z-[65] w-[calc(100%-2rem)] max-w-sm space-y-2" aria-live="assertive">
      {visible.slice(0, 3).map((r) => (
        <div key={r.request_id} role="alert" className={`rounded-2xl shadow-xl p-4 text-white ${r.urgency === 'critical' ? 'bg-red-700' : 'bg-[#1c2420]'}`}>
          <div className="flex items-start gap-3">
            <span className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center shrink-0 animate-pulse"><IconHandStop size={19} /></span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-sm">{r.urgency === 'critical' ? 'Urgent: a resident needs help now' : 'A resident is asking for help'}</p>
              <p className="text-xs text-white/75 mt-0.5">From the AI Companion · {new Date(r.created_at).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}. Their message is in Resident Inquiries.</p>
              <div className="flex gap-2 mt-3">
                <button type="button" onClick={() => respond(r, true)} disabled={busy === r.request_id} className="inline-flex items-center gap-1 text-xs font-semibold px-4 py-1.5 rounded-full bg-white text-[#1c2420] disabled:opacity-60">
                  {busy === r.request_id && <IconLoader2 size={13} className="animate-spin" />} Accept
                </button>
                <button type="button" onClick={() => respond(r, false)} disabled={busy === r.request_id} className="text-xs font-medium px-3 py-1.5 rounded-full border border-white/30">Decline</button>
              </div>
            </div>
            <button type="button" onClick={() => setHidden((s) => new Set(s).add(r.request_id))} aria-label="Hide for now" className="text-white/60 hover:text-white"><IconX size={16} /></button>
          </div>
        </div>
      ))}
    </div>
  );
}

export default AssistanceRequestAlerts;
