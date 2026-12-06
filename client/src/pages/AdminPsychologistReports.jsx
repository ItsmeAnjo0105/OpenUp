import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { IconFlag, IconX, IconLock, IconPaperclip, IconExternalLink, IconHistory, IconNote, IconLoader2 } from '@tabler/icons-react';
import AdminLayout from '../components/AdminLayout';
import AdminTopBar from '../components/AdminTopBar';
import { getJson } from '../utils/resourceApi';
import { confirmAction } from '../utils/confirm';
import { showToast } from '../utils/toast';

// Super Admin only: reports residents filed about psychologists. Review the
// details and evidence (short-lived private links), move the report through
// Pending -> Under Review -> Resolved / Dismissed, record the action taken and
// keep private notes. Nothing here penalises a psychologist automatically.
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
const STATUS = {
  pending: { label: 'Pending', cls: 'bg-amber-100 text-amber-800' },
  under_review: { label: 'Under Review', cls: 'bg-sky-100 text-sky-800' },
  resolved: { label: 'Resolved', cls: 'bg-emerald-100 text-emerald-800' },
  dismissed: { label: 'Dismissed', cls: 'bg-brand-ink/10 text-brand-ink/70' },
};
const TABS = [['', 'All'], ['pending', 'Pending'], ['under_review', 'Under Review'], ['resolved', 'Resolved'], ['dismissed', 'Dismissed']];
const inputCls = 'w-full border border-brand-ink/15 rounded-xl px-3 py-2 text-sm bg-brand-surface focus:outline-none focus:ring-2 focus:ring-brand-primary/30';
const Badge = ({ status }) => <span className={`text-[11px] font-semibold px-2.5 py-1 rounded-full whitespace-nowrap ${STATUS[status]?.cls}`}>{STATUS[status]?.label}</span>;
const HISTORY_TEXT = {
  submitted: () => 'Report submitted',
  viewed: () => 'Viewed the report',
  evidence_opened: () => 'Opened evidence',
  note: () => 'Added a private note',
  status_changed: (h) => `Changed status ${h.from_label ? `from ${h.from_label} ` : ''}to ${h.to_label}`,
};

function ReportDetail({ id, onClose, onChanged }) {
  const [r, setR] = useState(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [actionTaken, setActionTaken] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [showViews, setShowViews] = useState(false);

  const load = useCallback(() => getJson(`/admin/psychologist-reports/${id}`).then(({ data, error: e }) => {
    if (e) setError(e); else { setR(data); setStatus(data.status); }
  }), [id]);
  useEffect(() => { load(); }, [load]);

  const openEvidence = async (ev) => {
    setBusy(`ev-${ev.evidence_id}`);
    const tab = window.open('', '_blank'); // opened now so pop-up blockers allow it
    const { data, error: e } = await getJson(`/admin/psychologist-reports/${id}/evidence/${ev.evidence_id}`);
    setBusy('');
    if (e || !data?.url) { tab?.close(); showToast(e || 'Could not open the file.', 'error'); return; }
    if (tab) tab.location.href = data.url; else window.location.assign(data.url);
  };

  const saveStatus = async () => {
    if (status === r.status) return;
    const needs = ['resolved', 'dismissed'].includes(status);
    if (needs && actionTaken.trim().length < 5) { showToast(status === 'resolved' ? 'Describe the action taken before resolving.' : 'Give the reason for dismissing.', 'error'); return; }
    await confirmAction({
      title: `Mark report as ${STATUS[status].label}?`,
      message: status === 'resolved' || status === 'dismissed'
        ? 'The resident is told the report was closed, without any investigation details. The psychologist is not notified.'
        : 'The resident is told their report is being reviewed.',
      details: [{ label: 'Report', value: r.reference_no }, { label: 'New status', value: STATUS[status].label }, ...(actionTaken.trim() ? [{ label: 'Action taken', value: actionTaken.trim() }] : [])],
      confirmLabel: 'Update status', tone: status === 'dismissed' ? 'warning' : 'important',
      onConfirm: async () => {
        const { error: e } = await getJson(`/admin/psychologist-reports/${id}`, { method: 'PATCH', body: JSON.stringify({ status, action_taken: actionTaken.trim() || undefined, note: note.trim() || undefined }) });
        if (e) return { error: e };
        setActionTaken(''); setNote('');
        showToast(`Report marked as ${STATUS[status].label}.`);
        await load(); onChanged();
        return undefined;
      },
    });
  };

  const addNote = async () => {
    if (note.trim().length < 2) return;
    setBusy('note');
    const { error: e } = await getJson(`/admin/psychologist-reports/${id}/notes`, { method: 'POST', body: JSON.stringify({ note: note.trim() }) });
    setBusy('');
    if (e) { showToast(e, 'error'); return; }
    setNote(''); showToast('Note added.'); load(); onChanged();
  };

  const history = (r?.history || []).filter((h) => showViews || h.action !== 'viewed');
  const views = (r?.history || []).filter((h) => h.action === 'viewed').length;

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex justify-end" onClick={onClose}>
      <aside role="dialog" aria-modal="true" aria-label="Report details" className="bg-brand-bg w-full max-w-2xl h-full overflow-y-auto shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 bg-brand-bg/95 backdrop-blur px-5 py-4 border-b border-brand-ink/10 flex items-start justify-between gap-3 z-10">
          <div className="min-w-0">
            <p className="text-xs text-brand-ink/55">Psychologist report</p>
            <p className="font-display text-xl font-semibold truncate">{r?.reference_no || 'Loading…'}</p>
          </div>
          <div className="flex items-center gap-2">
            {r && <Badge status={r.status} />}
            <button onClick={onClose} aria-label="Close" className="text-brand-ink/50 hover:text-brand-ink p-1"><IconX size={20} /></button>
          </div>
        </div>
        {error && <p className="m-5 text-sm text-red-600 bg-red-50 rounded-xl px-4 py-2.5">{error}</p>}
        {!r && !error && <p className="m-5 text-sm text-brand-ink/50">Loading…</p>}
        {r && (
          <div className="p-5 space-y-4">
            <section className="bg-brand-surface rounded-2xl shadow-sm p-4 grid sm:grid-cols-2 gap-3 text-sm">
              <div><p className="text-xs text-brand-ink/55">Reported psychologist</p><p className="font-medium">{r.psychologist.name}</p><p className="text-xs text-brand-ink/55 break-all">{r.psychologist.email}</p></div>
              <div><p className="text-xs text-brand-ink/55">Reported by (resident)</p><p className="font-medium">{r.resident.name}</p><p className="text-xs text-brand-ink/55 break-all">{r.resident.email}</p></div>
              <div><p className="text-xs text-brand-ink/55">Session</p><p className="font-medium">{r.session.ref}</p><p className="text-xs text-brand-ink/55">{fmtDate(r.session.schedule)} · {r.session.status === 'completed' ? 'Completed' : 'Not marked completed'}</p></div>
              <div><p className="text-xs text-brand-ink/55">Submitted</p><p className="font-medium">{fmtDate(r.created_at)}</p><p className="text-xs text-brand-ink/55">Last update {fmtDate(r.updated_at)}</p></div>
            </section>

            <section className="bg-brand-surface rounded-2xl shadow-sm p-4">
              <p className="text-xs text-brand-ink/55">Reason</p>
              <p className="font-semibold text-red-700">{r.reason_label}</p>
              <p className="text-xs text-brand-ink/55 mt-3">What happened (resident's account)</p>
              <p className="text-sm whitespace-pre-line wrap-break-word mt-1 bg-brand-bg rounded-xl px-3 py-2.5">{r.description}</p>
              {r.action_taken && (<><p className="text-xs text-brand-ink/55 mt-3">Action taken</p><p className="text-sm whitespace-pre-line mt-1">{r.action_taken}</p></>)}
            </section>

            <section className="bg-brand-surface rounded-2xl shadow-sm p-4">
              <h3 className="font-semibold text-sm flex items-center gap-1.5"><IconPaperclip size={15} /> Evidence ({r.evidence.length})</h3>
              {r.evidence.length === 0 ? <p className="text-xs text-brand-ink/50 mt-1">No files were attached.</p> : (
                <ul className="mt-2 space-y-1.5">
                  {r.evidence.map((ev) => (
                    <li key={ev.evidence_id}>
                      <button onClick={() => openEvidence(ev)} disabled={Boolean(busy)} className="w-full flex items-center gap-2 text-left text-sm bg-brand-bg rounded-xl px-3 py-2 hover:bg-brand-primary/5 disabled:opacity-60">
                        <span className="flex-1 min-w-0 truncate">{ev.file_name}</span>
                        <span className="text-xs text-brand-ink/45 shrink-0">{(ev.size_bytes / 1024 / 1024).toFixed(1)} MB</span>
                        {busy === `ev-${ev.evidence_id}` ? <IconLoader2 size={15} className="animate-spin shrink-0" /> : <IconExternalLink size={15} className="text-brand-primary shrink-0" />}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[11px] text-brand-ink/45 mt-2 flex items-center gap-1"><IconLock size={12} /> Files open through private links that expire after 5 minutes. Each opening is logged.</p>
            </section>

            <section className="bg-brand-surface rounded-2xl shadow-sm p-4 space-y-3">
              <h3 className="font-semibold text-sm">Review</h3>
              <label className="block text-xs text-brand-ink/60">Status
                <select value={status} onChange={(e) => setStatus(e.target.value)} className={`${inputCls} mt-1`}>
                  {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
                </select>
              </label>
              {['resolved', 'dismissed'].includes(status) && status !== r.status && (
                <label className="block text-xs text-brand-ink/60">{status === 'resolved' ? 'Action taken (required)' : 'Reason for dismissing (required)'}
                  <textarea value={actionTaken} onChange={(e) => setActionTaken(e.target.value.slice(0, 2000))} rows={3} className={`${inputCls} mt-1`} placeholder={status === 'resolved' ? 'e.g. Spoke with the psychologist, issued a formal warning, refunded the session…' : 'e.g. Not supported by the evidence after review…'} />
                </label>
              )}
              <label className="block text-xs text-brand-ink/60">Private investigation note <span className="text-brand-ink/40">(only Super Admins see this)</span>
                <textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, 2000))} rows={3} className={`${inputCls} mt-1`} placeholder="What you checked, who you contacted, next steps…" />
              </label>
              <div className="flex flex-wrap gap-2">
                <button onClick={saveStatus} disabled={status === r.status} className="text-sm font-semibold px-4 py-2 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark disabled:opacity-50">Update status</button>
                <button onClick={addNote} disabled={note.trim().length < 2 || Boolean(busy)} className="text-sm font-medium px-4 py-2 rounded-full border border-brand-ink/20 text-brand-ink/80 hover:bg-brand-ink/5 disabled:opacity-50 inline-flex items-center gap-1.5">
                  <IconNote size={15} /> {busy === 'note' ? 'Saving…' : 'Add note only'}
                </button>
              </div>
              <p className="text-[11px] text-brand-ink/45">Reports never suspend or penalise a psychologist automatically. Take action only after a proper review.</p>
            </section>

            <section className="bg-brand-surface rounded-2xl shadow-sm p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold text-sm flex items-center gap-1.5"><IconHistory size={15} /> History</h3>
                {views > 0 && (
                  <button onClick={() => setShowViews((v) => !v)} className="text-xs text-brand-primary hover:underline">{showViews ? 'Hide views' : `Show views (${views})`}</button>
                )}
              </div>
              <ol className="mt-3 space-y-3 border-l-2 border-brand-ink/10 pl-4">
                {history.map((h) => (
                  <li key={h.action_id} className="relative">
                    <span className="absolute -left-[21px] top-1.5 w-2 h-2 rounded-full bg-brand-primary" />
                    <p className="text-sm"><span className="font-medium">{h.by}</span> · {HISTORY_TEXT[h.action]?.(h) || h.action}</p>
                    <p className="text-[11px] text-brand-ink/45">{fmtDate(h.created_at)}</p>
                    {h.note && <p className="text-sm text-brand-ink/80 whitespace-pre-line wrap-break-word bg-brand-bg rounded-lg px-2.5 py-1.5 mt-1">{h.note}</p>}
                  </li>
                ))}
              </ol>
            </section>
          </div>
        )}
      </aside>
    </div>
  );
}

function AdminPsychologistReports() {
  const [params, setParams] = useSearchParams();
  const openId = Number(params.get('id')) || null;
  const [status, setStatus] = useState('');
  const [reason, setReason] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const q = new URLSearchParams(Object.entries({ status, reason }).filter(([, v]) => v)).toString();
    let on = true;
    getJson(`/admin/psychologist-reports${q ? `?${q}` : ''}`).then(({ data: d, error: e }) => {
      if (!on) return;
      if (e) setError(e); else { setError(''); setData(d); }
    });
    return () => { on = false; };
  }, [status, reason, reloadKey]);

  const open = (id) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set('id', id); else n.delete('id'); return n; });
  const total = data ? Object.values(data.counts).reduce((a, b) => a + b, 0) : 0;

  return (
    <AdminLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2"><IconFlag size={22} className="text-red-600" /> Psychologist Reports</h1>
          <p className="text-brand-ink/60 text-sm">Concerns residents reported about a psychologist after a session.</p>
        </div>
        <AdminTopBar />
      </div>
      <p className="text-xs text-brand-ink/55 bg-brand-surface rounded-xl px-3 py-2 mt-3 mb-5 inline-flex items-center gap-1.5">
        <IconLock size={13} className="text-brand-primary" /> Confidential. Only Super Admins can open reports and evidence; every view and change is logged.
      </p>

      <div className="flex flex-wrap items-center gap-2 mb-4">
        {TABS.map(([k, label]) => (
          <button key={k || 'all'} onClick={() => setStatus(k)} className={`text-sm px-3.5 py-1.5 rounded-full border transition-colors ${status === k ? 'bg-brand-primary text-white border-brand-primary' : 'border-brand-ink/15 text-brand-ink/70 hover:bg-brand-ink/5'}`}>
            {label} <span className="opacity-70">{data ? (k ? data.counts[k] : total) : ''}</span>
          </button>
        ))}
        <select value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Filter by reason" className="sm:ml-auto border border-brand-ink/15 rounded-xl px-3 py-2 text-sm bg-brand-surface">
          <option value="">All reasons</option>
          {data?.reasons.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
      </div>

      {error && <p className="text-sm text-red-600 bg-red-50 rounded-xl px-4 py-2.5 mb-4">{error}</p>}
      {!data && !error && <p className="text-sm text-brand-ink/50">Loading…</p>}
      {data && data.items.length === 0 && <p className="text-sm text-brand-ink/55 bg-brand-surface rounded-2xl p-6 text-center">No reports {status || reason ? 'match these filters' : 'yet'}.</p>}

      <div className="space-y-2.5">
        {data?.items.map((r) => (
          <button key={r.report_id} onClick={() => open(r.report_id)} className="w-full text-left bg-brand-surface rounded-2xl shadow-sm p-4 hover:ring-2 hover:ring-brand-primary/20 transition">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="min-w-0">
                <p className="text-xs text-brand-ink/50">{r.reference_no} · {r.session_ref}</p>
                <p className="font-semibold text-sm mt-0.5">{r.psychologist_name}</p>
                <p className="text-sm text-red-700">{r.reason_label}</p>
              </div>
              <Badge status={r.status} />
            </div>
            <p className="text-xs text-brand-ink/55 mt-2">
              Reported by {r.resident_name} · {fmtDate(r.created_at)}{r.evidence_count ? ` · ${r.evidence_count} file${r.evidence_count > 1 ? 's' : ''}` : ''}
            </p>
          </button>
        ))}
      </div>

      {openId && <ReportDetail id={openId} onClose={() => open(null)} onChanged={() => setReloadKey((k) => k + 1)} />}
    </AdminLayout>
  );
}

export default AdminPsychologistReports;
