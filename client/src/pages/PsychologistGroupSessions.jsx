import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  IconCalendarEvent, IconUsers, IconVideo, IconMapPin, IconPencil, IconX, IconEye, IconPlayerPlay, IconCircleCheck, IconUsersGroup,
} from '@tabler/icons-react';
import PsychologistLayout from '../components/PsychologistLayout';
import PsychologistTopBar from '../components/PsychologistTopBar';
import { getJson } from '../utils/resourceApi';
import { confirmAction } from '../utils/confirm';
import { showToast } from '../utils/toast';
import { getSchedulingConfig, loadSchedulingConfig } from '../utils/schedulingConfig';

const send = (path, method, body) => getJson(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const fmtWhen = (d) => new Date(d).toLocaleString('en-PH', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
// datetime-local value in the viewer's own time zone
const toLocalInput = (iso) => { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const inputCls = 'w-full border border-brand-ink/15 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-primary/30';
const PHASE = {
  upcoming: ['Upcoming', 'bg-sky-100 text-sky-800'],
  live: ['Live now', 'bg-emerald-100 text-emerald-800'],
  ended: ['Ended · wrap up', 'bg-amber-100 text-amber-800'],
  completed: ['Completed', 'bg-green-100 text-green-700'],
  cancelled: ['Cancelled', 'bg-red-50 text-red-700'],
};
const EMPTY = { topic: '', schedule: '', max_participants: 8, session_type: 'online', location: '', description: '' };

function validate(f) {
  if (!f.topic.trim()) return 'Add a session topic.';
  if (!f.schedule) return 'Choose a date and time.';
  const lead = getSchedulingConfig().booking_lead_minutes;
  if (new Date(f.schedule).getTime() < Date.now() + lead * 60000) return `Schedule the session at least ${lead} minutes from now.`;
  const n = Number(f.max_participants);
  if (!Number.isInteger(n) || n < 2 || n > 8) return 'Max participants must be between 2 and 8.';
  if (f.session_type === 'face_to_face' && !f.location.trim()) return 'Add where the face-to-face session will be held.';
  return '';
}

function SessionForm({ value, onChange, minParticipants = 2 }) {
  const set = (k) => (e) => onChange({ ...value, [k]: e.target.value });
  return (
    <div className="grid gap-3 sm:grid-cols-6">
      <label className="sm:col-span-3 text-xs font-medium text-brand-ink/60">Topic
        <input value={value.topic} onChange={set('topic')} maxLength={120} placeholder="e.g. Managing exam stress" className={`${inputCls} mt-1`} />
      </label>
      <label className="sm:col-span-2 text-xs font-medium text-brand-ink/60">Date & time
        <input type="datetime-local" value={value.schedule} onChange={set('schedule')} className={`${inputCls} mt-1`} />
      </label>
      <label className="text-xs font-medium text-brand-ink/60">Max participants
        <input type="number" min={minParticipants} max={8} value={value.max_participants} onChange={set('max_participants')} className={`${inputCls} mt-1`} />
      </label>
      <div className="sm:col-span-2 text-xs font-medium text-brand-ink/60">Session type
        <div className="flex gap-2 mt-1">
          {[['online', 'Online', IconVideo], ['face_to_face', 'Face-to-face', IconMapPin]].map(([k, l, Icon]) => (
            <button key={k} type="button" onClick={() => onChange({ ...value, session_type: k })} aria-pressed={value.session_type === k}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 text-sm px-3 py-2 rounded-xl border transition-colors ${value.session_type === k ? 'bg-brand-primary text-white border-brand-primary' : 'border-brand-ink/15 text-brand-ink/70 hover:bg-brand-primary/5'}`}>
              <Icon size={15} /> {l}
            </button>
          ))}
        </div>
      </div>
      {value.session_type === 'face_to_face' ? (
        <label className="sm:col-span-4 text-xs font-medium text-brand-ink/60">Location
          <input value={value.location} onChange={set('location')} maxLength={200} placeholder="e.g. Barangay Hall, 2nd floor" className={`${inputCls} mt-1`} />
        </label>
      ) : <div className="hidden sm:block sm:col-span-4" />}
      <label className="sm:col-span-6 text-xs font-medium text-brand-ink/60">Short description <span className="font-normal text-brand-ink/40">(optional)</span>
        <textarea rows={2} value={value.description} onChange={set('description')} maxLength={600} placeholder="What will you cover, and who is it for?" className={`${inputCls} mt-1 resize-none`} />
      </label>
    </div>
  );
}

function Modal({ title, onClose, children }) {
  useEffect(() => { const k = (e) => { if (e.key === 'Escape') onClose(); }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-start sm:items-center justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="bg-brand-surface rounded-2xl shadow-xl w-full max-w-2xl my-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 pt-5 pb-3 border-b border-brand-ink/[0.06]">
          <p className="font-display text-lg font-semibold">{title}</p>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 rounded-full text-brand-ink/40 hover:text-brand-ink/70 hover:bg-brand-ink/5"><IconX size={18} /></button>
        </div>
        <div className="px-6 py-5 max-h-[75vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

function Details({ id, onClose, onChanged }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [present, setPresent] = useState(new Set());
  const [now] = useState(() => Date.now());
  useEffect(() => {
    send(`/psychologists/me/group-sessions/${id}`, 'GET').then((r) => {
      if (r.error) { setError(r.error); return; }
      setD(r.data); setPresent(new Set(r.data.participants.filter((p) => p.attended).map((p) => p.resident_id)));
    });
  }, [id]);
  const started = d && new Date(d.schedule).getTime() <= now;
  const canAttend = d && started && d.status !== 'cancelled' && d.participants.length > 0;
  const saveAttendance = () => confirmAction({
    title: 'Save Attendance', message: `${present.size} of ${d.participants.length} registered residents will be marked as attended.`,
    question: 'Save this attendance record?', cancelLabel: 'Go Back', confirmLabel: 'Yes, Save', tone: 'neutral',
    onConfirm: async () => { const r = await send(`/group-sessions/${id}/attendance`, 'POST', { attended: [...present] }); if (r.error) return { error: r.error }; showToast('Attendance saved.'); onChanged(); return undefined; },
  });
  const complete = () => confirmAction({
    title: 'Mark Session Completed', details: [{ label: 'Topic', value: d.topic }], question: 'Mark this group session as completed?',
    cancelLabel: 'Go Back', confirmLabel: 'Yes, Mark Completed', tone: 'neutral',
    onConfirm: async () => { const r = await send(`/group-sessions/${id}/complete`, 'POST'); if (r.error) return { error: r.error }; showToast('Session marked completed.'); onChanged(); onClose(); return undefined; },
  });
  return (
    <Modal title="Session details" onClose={onClose}>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {!d && !error && <p className="text-sm text-brand-ink/50">Loading…</p>}
      {d && (
        <>
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold text-lg">{d.topic}</p>
              <p className="text-sm text-brand-ink/60">{fmtWhen(d.schedule)}</p>
            </div>
            <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${PHASE[d.phase][1]}`}>{PHASE[d.phase][0]}</span>
          </div>
          <dl className="text-sm divide-y divide-brand-ink/[0.06] mt-3">
            {[
              ['Type', d.session_type === 'face_to_face' ? `Face-to-face${d.location ? ` · ${d.location}` : ''}` : 'Online'],
              ['Registered', `${d.participant_count} of ${d.max_participants}`],
              ...(d.description ? [['Description', d.description]] : []),
              ...(d.cancel_reason ? [['Cancellation reason', d.cancel_reason]] : []),
              ...(d.completed_at ? [['Completed', fmtWhen(d.completed_at)]] : []),
            ].map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-2"><dt className="text-brand-ink/55 shrink-0">{k}</dt><dd className="font-medium text-right">{v}</dd></div>)}
          </dl>
          <div className="mt-4">
            <p className="text-sm font-semibold mb-2">Participants {canAttend && <span className="font-normal text-brand-ink/50">· tick who attended</span>}</p>
            {d.participants.length === 0 ? <p className="text-sm text-brand-ink/50">No residents have registered yet.</p> : (
              <ul className="divide-y divide-brand-ink/[0.06] rounded-xl border border-brand-ink/[0.08]">
                {d.participants.map((p) => (
                  <li key={p.resident_id} className="flex items-center gap-3 px-3 py-2 text-sm">
                    {canAttend ? (
                      <input type="checkbox" checked={present.has(p.resident_id)} onChange={(e) => { const n = new Set(present); if (e.target.checked) n.add(p.resident_id); else n.delete(p.resident_id); setPresent(n); }} className="accent-[#2F5D50] w-4 h-4" aria-label={`${p.name} attended`} />
                    ) : null}
                    <span className="flex-1">{p.name}</span>
                    <span className="text-[11px] text-brand-ink/45">{p.attended === true ? 'Attended' : p.attended === false ? 'Did not attend' : `Registered ${new Date(p.joined_at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}`}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex flex-wrap gap-2 mt-5">
            {canAttend && <button type="button" onClick={saveAttendance} className="text-sm font-medium px-4 py-2 rounded-full border border-brand-primary/40 text-brand-primary hover:bg-brand-primary/5">Save attendance</button>}
            {d.status === 'scheduled' && started && <button type="button" onClick={complete} className="inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark"><IconCircleCheck size={16} /> Mark completed</button>}
          </div>
        </>
      )}
    </Modal>
  );
}

function SessionCard({ s, onView, onEdit, onCancel }) {
  const [label, cls] = PHASE[s.phase] || PHASE.upcoming;
  const pct = Math.round((s.participant_count / s.max_participants) * 100);
  const canStart = s.phase === 'live' && s.session_type !== 'face_to_face';
  return (
    <article className="bg-white rounded-2xl border border-brand-ink/[0.08] p-5 flex flex-col transition-shadow hover:shadow-md">
      <div className="flex items-start justify-between gap-3">
        <p className="font-semibold leading-snug">{s.topic}</p>
        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${cls}`}>{label}</span>
      </div>
      <p className="text-sm text-brand-ink/60 mt-1 flex items-center gap-1.5"><IconCalendarEvent size={15} /> {fmtWhen(s.schedule)}</p>
      <p className="text-sm text-brand-ink/60 mt-0.5 flex items-center gap-1.5">
        {s.session_type === 'face_to_face' ? <><IconMapPin size={15} /> Face-to-face{s.location ? ` · ${s.location}` : ''}</> : <><IconVideo size={15} /> Online</>}
      </p>
      <div className="mt-3">
        <div className="flex justify-between text-xs text-brand-ink/55"><span className="flex items-center gap-1"><IconUsers size={13} /> Registered</span><span className="font-semibold text-brand-ink/75">{s.participant_count}/{s.max_participants}</span></div>
        <div className="h-1.5 rounded-full bg-brand-ink/[0.06] mt-1 overflow-hidden"><div className="h-full rounded-full bg-brand-primary" style={{ width: `${pct}%` }} /></div>
      </div>
      <div className="flex flex-wrap gap-2 mt-4 pt-3 border-t border-brand-ink/[0.06]">
        {canStart && <Link to={`/group-session/${s.group_session_id}`} className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark"><IconPlayerPlay size={13} /> Start session</Link>}
        <button type="button" onClick={() => onView(s)} className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/15 hover:bg-brand-primary/5 hover:border-brand-primary/40"><IconEye size={13} /> {s.phase === 'ended' ? 'Attendance & wrap-up' : 'View details'}</button>
        {s.phase === 'upcoming' && <button type="button" onClick={() => onEdit(s)} className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/15 hover:bg-brand-primary/5 hover:border-brand-primary/40"><IconPencil size={13} /> Edit</button>}
        {s.status === 'scheduled' && s.phase !== 'ended' && <button type="button" onClick={() => onCancel(s)} className="inline-flex items-center gap-1 text-xs font-medium px-3 py-1.5 rounded-full border border-red-200 text-red-600 hover:bg-red-50"><IconX size={13} /> Cancel</button>}
      </div>
    </article>
  );
}

function PsychologistGroupSessions() {
  useEffect(() => { loadSchedulingConfig(); }, []);
  const [sessions, setSessions] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState(EMPTY);
  const [formError, setFormError] = useState('');
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [reason, setReason] = useState('');

  const load = useCallback(() => send('/psychologists/me/group-sessions', 'GET').then((r) => (r.error ? setError(r.error) : (setError(''), setSessions(r.data)))), []);
  useEffect(() => { load(); }, [load]);

  const schedule = (e) => {
    e.preventDefault();
    const v = validate(form);
    setFormError(v);
    if (v) return;
    confirmAction({
      title: 'Schedule Group Session',
      message: 'The session will be listed for residents to register.',
      details: [{ label: 'Topic', value: form.topic }, { label: 'When', value: fmtWhen(form.schedule) }, { label: 'Type', value: form.session_type === 'online' ? 'Online' : `Face-to-face · ${form.location}` }, { label: 'Max participants', value: String(form.max_participants) }],
      question: 'Are you sure you want to schedule this group session?', cancelLabel: 'Go Back', confirmLabel: 'Yes, Schedule', tone: 'neutral',
      onConfirm: async () => {
        const r = await send('/group-sessions', 'POST', { ...form, schedule: new Date(form.schedule).toISOString(), max_participants: Number(form.max_participants) });
        if (r.error) { setFormError(r.error); return { error: r.error }; }
        setForm(EMPTY); showToast('Group session scheduled.'); load();
        return undefined;
      },
    });
  };
  const saveEdit = () => {
    const v = validate(editing);
    if (v) { showToast(v, 'error'); return; }
    confirmAction({
      title: 'Save Changes', message: editing.participant_count ? `${editing.participant_count} registered resident${editing.participant_count === 1 ? '' : 's'} will be notified if the time, type or place changes.` : 'The session will be updated.',
      question: 'Save these changes?', cancelLabel: 'Go Back', confirmLabel: 'Yes, Save', tone: 'neutral',
      onConfirm: async () => {
        const r = await send(`/group-sessions/${editing.group_session_id}`, 'PATCH', { topic: editing.topic, schedule: new Date(editing.schedule).toISOString(), max_participants: Number(editing.max_participants), session_type: editing.session_type, location: editing.location, description: editing.description });
        if (r.error) return { error: r.error };
        setEditing(null); showToast('Session updated.'); load();
        return undefined;
      },
    });
  };
  const doCancel = () => confirmAction({
    title: 'Cancel Group Session', message: cancelling.participant_count ? `${cancelling.participant_count} registered resident${cancelling.participant_count === 1 ? '' : 's'} will be notified.` : 'No one has registered yet.',
    details: [{ label: 'Topic', value: cancelling.topic }], question: 'Are you sure you want to cancel this session?', cancelLabel: 'Keep Session', confirmLabel: 'Yes, Cancel Session', tone: 'warning',
    onConfirm: async () => { const r = await send(`/group-sessions/${cancelling.group_session_id}/cancel`, 'POST', { reason }); if (r.error) return { error: r.error }; setCancelling(null); setReason(''); showToast('Session cancelled.'); load(); return undefined; },
  });

  const upcoming = (sessions || []).filter((s) => s.status === 'scheduled' && s.phase !== 'ended').sort((a, b) => a.schedule.localeCompare(b.schedule));
  const past = (sessions || []).filter((s) => !upcoming.includes(s)).sort((a, b) => b.schedule.localeCompare(a.schedule));

  return (
    <PsychologistLayout>
      <div className="flex items-start justify-between gap-4 flex-wrap mb-6">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2"><IconUsersGroup size={23} className="text-brand-primary" /> Group Sessions</h1>
          <p className="text-brand-ink/60 text-sm">Schedule and host group discussions with residents.</p>
        </div>
        <PsychologistTopBar />
      </div>

      <section className="bg-brand-surface rounded-2xl shadow-sm p-6 mb-6">
        <h2 className="font-display text-base font-semibold mb-4">Schedule a session</h2>
        <form onSubmit={schedule} noValidate>
          <SessionForm value={form} onChange={(v) => { setForm(v); setFormError(''); }} />
          <div className="flex items-center justify-between gap-3 mt-4 flex-wrap">
            <p className="text-sm text-red-600" role="alert">{formError}</p>
            <button type="submit" className="text-sm font-semibold px-6 py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark transition-colors">Schedule</button>
          </div>
        </form>
      </section>

      {error && <p className="text-sm text-red-600 mb-4">{error}</p>}

      <section className="bg-brand-surface rounded-2xl shadow-sm p-6 mb-6">
        <h2 className="font-display text-base font-semibold mb-4">Upcoming <span className="text-brand-ink/40 font-normal text-sm">{upcoming.length || ''}</span></h2>
        {!sessions && !error && <p className="text-sm text-brand-ink/50">Loading…</p>}
        {sessions && upcoming.length === 0 && <p className="text-sm text-brand-ink/50">Nothing scheduled yet. Use the form above to plan your next group session.</p>}
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {upcoming.map((s) => (
            <SessionCard key={s.group_session_id} s={s} onView={(x) => setViewing(x.group_session_id)} onCancel={(x) => { setCancelling(x); setReason(''); }}
              onEdit={(x) => setEditing({ ...x, schedule: toLocalInput(x.schedule), location: x.location || '', description: x.description || '' })} />
          ))}
        </div>
      </section>

      <section className="bg-brand-surface rounded-2xl shadow-sm p-6">
        <h2 className="font-display text-base font-semibold mb-4">Past</h2>
        {sessions && past.length === 0 && <p className="text-sm text-brand-ink/50">No past sessions yet.</p>}
        <ul className="divide-y divide-brand-ink/[0.06]">
          {past.map((s) => {
            const [label, cls] = PHASE[s.phase] || PHASE.completed;
            return (
              <li key={s.group_session_id} className="py-3 flex items-center gap-3 flex-wrap">
                <span className="font-medium flex-1 min-w-[10rem]">{s.topic}</span>
                <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${cls}`}>{label}</span>
                <span className="text-xs text-brand-ink/55">{s.session_type === 'face_to_face' ? 'Face-to-face' : 'Online'}</span>
                <span className="text-xs text-brand-ink/55">{s.status === 'cancelled' ? `${s.participant_count} registered` : s.attendance_recorded ? `${s.attended_count}/${s.participant_count} attended` : `${s.participant_count} registered`}</span>
                <span className="text-xs text-brand-ink/50 w-48 text-right">{fmtWhen(s.schedule)}</span>
                <button type="button" onClick={() => setViewing(s.group_session_id)} className="text-xs font-medium px-3 py-1.5 rounded-full border border-brand-ink/15 hover:bg-brand-primary/5 hover:border-brand-primary/40">{s.phase === 'ended' ? 'Wrap up' : 'Details'}</button>
              </li>
            );
          })}
        </ul>
      </section>

      {editing && (
        <Modal title="Edit group session" onClose={() => setEditing(null)}>
          <SessionForm value={editing} onChange={setEditing} minParticipants={Math.max(2, editing.participant_count)} />
          <div className="flex gap-2 mt-5">
            <button type="button" onClick={() => setEditing(null)} className="flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5">Cancel</button>
            <button type="button" onClick={saveEdit} className="flex-1 text-sm font-medium py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">Save changes</button>
          </div>
        </Modal>
      )}
      {cancelling && (
        <Modal title="Cancel group session" onClose={() => setCancelling(null)}>
          <p className="text-sm text-brand-ink/70">“{cancelling.topic}” · {fmtWhen(cancelling.schedule)}</p>
          <label className="block text-xs font-medium text-brand-ink/60 mt-4">Reason for registered residents <span className="font-normal text-brand-ink/40">(optional)</span>
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="e.g. I'm unwell; a new date will follow." className={`${inputCls} mt-1`} />
          </label>
          <div className="flex gap-2 mt-5">
            <button type="button" onClick={() => setCancelling(null)} className="flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/20 hover:bg-brand-ink/5">Keep session</button>
            <button type="button" onClick={doCancel} className="flex-1 text-sm font-medium py-2.5 rounded-full bg-red-600 text-white hover:bg-red-700">Cancel session</button>
          </div>
        </Modal>
      )}
      {viewing && <Details id={viewing} onClose={() => setViewing(null)} onChanged={load} />}
    </PsychologistLayout>
  );
}

export default PsychologistGroupSessions;
