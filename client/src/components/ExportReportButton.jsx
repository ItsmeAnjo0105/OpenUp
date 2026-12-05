import { useEffect, useState } from 'react';
import { IconDownload, IconX, IconFileTypePdf, IconFileTypeCsv, IconLock, IconLoader2 } from '@tabler/icons-react';
import { API_URL, authHeader } from '../config';
import { RANGE_PRESETS, computeRange, phToday } from '../utils/reportRange';
import { downloadCsv, openPdf, slug } from '../utils/reportFile';
import { playClick, playHover } from '../utils/sound';

// One Export Report button for every barangay module: pick a reporting period
// and a format, then the page's build(range) returns the report object. PDF and
// CSV are written from that same object, and every export is audit-logged.
//
//   <ExportReportButton reportName="Care Credits Report" auditKey="lgu-care-credits"
//     periods={['week', 'month', 'year']} personal build={async (range) => ({ report })} />
//   periods: which of week | month | quarter | year | custom | all to offer (in that order).
//   build returns { report } or { error }. An empty report.rows (with no
//   narrative sections) is treated as "nothing to export".

const FORMATS = [
  { key: 'pdf', icon: IconFileTypePdf, label: 'PDF', hint: 'Formatted for printing and official documents' },
  { key: 'csv', icon: IconFileTypeCsv, label: 'CSV', hint: 'Data for Excel and spreadsheets' },
];

function ExportDialog({ reportName, auditKey, periods, personal, build, onClose }) {
  const presets = RANGE_PRESETS.filter((p) => !periods || periods.includes(p.key));
  const [period, setPeriod] = useState(() => (presets.some((p) => p.key === 'month') ? 'month' : (presets.find((p) => p.key !== 'custom') || presets[0]).key));
  const [custom, setCustom] = useState(() => ({ from: '', to: phToday() }));
  const hasRecords = (r) => (Array.isArray(r.rows) && r.rows.length > 0) || (r.sections && r.sections.length) || (r.tables || []).some((t) => t.rows && t.rows.length);
  const [format, setFormat] = useState('pdf');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const preview = period === 'custom' ? null : computeRange(period).range;
  const customError = period === 'custom' && custom.from && custom.to && custom.to < custom.from ? 'The end date cannot be earlier than the start date.' : '';

  const run = async () => {
    setMessage('');
    const { range, error } = computeRange(period, custom);
    if (error) { setMessage(error); return; }
    // Open the PDF window now, while still inside the click; filled in below.
    let win = null;
    if (format === 'pdf') {
      win = window.open('', '_blank');
      if (!win) { setMessage('Your browser blocked the PDF window. Allow pop-ups for this site and try again.'); return; }
      win.document.write('<p style="font-family:system-ui;padding:24px;color:#555">Preparing report…</p>');
    }
    const abandon = (msg) => { if (win) win.close(); setMessage(msg); };
    setBusy(true);
    try {
      const out = await build(range);
      if (out?.error) { abandon(out.error); return; }
      const report = out?.report;
      if (!report) { abandon('Could not prepare the report.'); return; }
      if (!hasRecords(report)) {
        abandon(`There are no records for ${range.label}. Choose another period.`);
        return;
      }
      const generated = new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' });
      const full = { ...report, meta: [['Reporting period', range.label], ['Generated', generated], ...(report.meta || [])] };
      const fileBase = `openup-${slug(report.org || 'barangay')}-${slug(reportName)}-${range.from ? `${range.from}_to_${range.to}` : 'all-records'}`;
      fetch(`${API_URL}/privacy/me/report-export`, {
        method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' }, body: JSON.stringify({ report: `${auditKey}-${format}` }),
      }).catch(() => {});
      if (format === 'csv') downloadCsv(full, fileBase);
      else openPdf(full, fileBase, win);
      onClose();
    } catch {
      abandon('Could not reach the server. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center px-4 py-6" onClick={() => !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="export-title" className="bg-brand-surface rounded-2xl shadow-xl w-full max-w-md max-h-[92dvh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between p-5 pb-2">
          <div>
            <h2 id="export-title" className="font-display text-lg font-semibold">Export {reportName}</h2>
            <p className="text-xs text-brand-ink/55">Choose the reporting period and file type.</p>
          </div>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="p-1.5 rounded-full hover:bg-brand-ink/5"><IconX size={18} /></button>
        </div>

        <div className="px-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-ink/45 mt-3 mb-2">Reporting period</p>
          <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Reporting period">
            {presets.map((p) => (
              <button key={p.key} type="button" role="radio" aria-checked={period === p.key} onClick={() => { setPeriod(p.key); setMessage(''); }}
                className={`text-sm text-left px-3 py-2 rounded-xl border transition-colors ${period === p.key ? 'border-brand-primary bg-brand-primary/5 ring-1 ring-brand-primary font-medium' : 'border-brand-ink/15 hover:bg-brand-ink/[0.03]'}`}>
                {p.label}
              </button>
            ))}
          </div>
          {period === 'custom' ? (
            <div className="grid grid-cols-2 gap-2 mt-2.5">
              <label className="text-xs text-brand-ink/55">Start date
                <input type="date" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} className="mt-1 w-full px-2.5 py-2 rounded-lg border border-brand-ink/15 bg-white text-sm text-brand-ink" />
              </label>
              <label className="text-xs text-brand-ink/55">End date
                <input type="date" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} className="mt-1 w-full px-2.5 py-2 rounded-lg border border-brand-ink/15 bg-white text-sm text-brand-ink" />
              </label>
              {customError && <p className="col-span-2 text-xs text-red-600">{customError}</p>}
            </div>
          ) : (
            <p className="text-xs text-brand-ink/55 mt-2">Period: <b className="font-medium text-brand-ink/80">{preview?.label}</b></p>
          )}

          <p className="text-xs font-semibold uppercase tracking-wide text-brand-ink/45 mt-5 mb-2">Format</p>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Format">
            {FORMATS.map((f) => {
              const I = f.icon;
              return (
                <button key={f.key} type="button" role="radio" aria-checked={format === f.key} onClick={() => setFormat(f.key)}
                  className={`text-left px-3 py-2.5 rounded-xl border transition-colors ${format === f.key ? 'border-brand-primary bg-brand-primary/5 ring-1 ring-brand-primary' : 'border-brand-ink/15 hover:bg-brand-ink/[0.03]'}`}>
                  <span className="flex items-center gap-1.5 text-sm font-medium"><I size={17} className="text-brand-primary" /> {f.label}</span>
                  <span className="block text-[11px] text-brand-ink/50 mt-0.5 leading-snug">{f.hint}</span>
                </button>
              );
            })}
          </div>

          <p className="flex items-start gap-1.5 text-[11px] text-brand-ink/50 mt-4">
            <IconLock size={13} className="shrink-0 mt-px" />
            {personal ? 'This file includes resident names. Store it securely and share it only with authorized people. ' : 'For official use. '}
            Your name and the time of this export are recorded.
          </p>
          {message && <p className="text-sm text-red-600 mt-3" role="alert">{message}</p>}
        </div>

        <div className="flex gap-2 p-5">
          <button type="button" onClick={onClose} disabled={busy} className="flex-1 text-sm font-medium py-2.5 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5">Cancel</button>
          <button type="button" onClick={run} disabled={busy || Boolean(customError)}
            className="flex-1 flex items-center justify-center gap-1.5 text-sm font-semibold py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark disabled:opacity-50">
            {busy ? <><IconLoader2 size={16} className="animate-spin" /> Preparing…</> : <><IconDownload size={16} /> Export {format.toUpperCase()}</>}
          </button>
        </div>
      </div>
    </div>
  );
}

function ExportReportButton({ disabled = false, className = '', ...props }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" disabled={disabled} onMouseEnter={playHover} onClick={() => { playClick(); setOpen(true); }}
        className={`inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2.5 rounded-full border border-brand-ink/15 bg-brand-surface hover:bg-brand-ink/5 disabled:opacity-40 ${className}`}>
        <IconDownload size={16} /> Export Report
      </button>
      {open && <ExportDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

export default ExportReportButton;
