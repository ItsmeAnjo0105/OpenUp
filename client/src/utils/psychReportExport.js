// Builds the psychologist's report exports (CSV or a print-ready page saved as
// PDF) from exactly the rows and totals the Reports page is showing.
// Residents appear only by their anonymous code in every export.

export const FIN_LABEL = {
  pending_payment: 'Pending payment',
  paid: 'Paid',
  pending_payout: 'Pending payout',
  released: 'Released',
  refunded: 'Refunded',
  cancelled: 'Cancelled',
  none: 'No payment',
};

export const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plain = (n) => Number(n || 0).toFixed(2);
const fmtDate = (d) => new Date(d).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: 'numeric' });
const fmtTime = (d) => new Date(d).toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });
const typeLabel = (t) => (t === 'face_to_face' ? 'Face-to-face' : 'Online');
const ymdLong = (s) => new Date(`${s}T12:00:00+08:00`).toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric' });

export const EXPORT_KINDS = {
  earnings: 'Earnings Report',
  sessions: 'Session History',
  payments: 'Payment History',
};

// Returns { title, meta: [[label, value]], summary: [[label, value]], columns, rows }
export function buildReport(kind, { range, totals, series, rows, filterNote }) {
  const meta = [
    ['Date range', `${ymdLong(range.from)} – ${ymdLong(range.to)}`],
    ['Generated', new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' })],
  ];
  if (filterNote && kind !== 'earnings') meta.push(['Filters', filterNote]);

  if (kind === 'earnings') {
    return {
      title: EXPORT_KINDS.earnings, meta,
      summary: [
        ['Completed sessions', String(totals.completed_sessions)],
        ['Gross earnings', peso(totals.gross_earned)],
        ['Platform fees', peso(totals.platform_fees)],
        ['Net earnings', peso(totals.net_earned)],
        ['Paid, session not yet completed', peso(totals.paid_awaiting)],
        ['Pending payment', peso(totals.pending_payment)],
      ],
      columns: ['Period', 'Earned (net, PHP)', 'Paid – awaiting session (PHP)', 'Pending payment (PHP)'],
      rows: series.map((s) => [s.label, plain(s.earned), plain(s.paid_awaiting), plain(s.pending_payment)]),
      numeric: [1, 2, 3],
    };
  }
  if (kind === 'sessions') {
    return {
      title: EXPORT_KINDS.sessions, meta,
      summary: [['Sessions', String(rows.length)], ['Completed', String(rows.filter((r) => r.status === 'completed').length)], ['Earned (net)', peso(rows.reduce((a, r) => a + r.earned, 0))]],
      columns: ['Date', 'Time', 'Client', 'Type', 'Appointment status', 'Rescheduled', 'Payment status', 'Payout (net, PHP)'],
      rows: rows.map((r) => [fmtDate(r.schedule), fmtTime(r.schedule), r.client_code, typeLabel(r.session_type), r.status_label, r.rescheduled ? 'Yes' : 'No', FIN_LABEL[r.financial_status], r.payment ? plain(r.payment.net) : '']),
      numeric: [7],
    };
  }
  const paid = rows.filter((r) => r.payment);
  return {
    title: EXPORT_KINDS.payments, meta,
    summary: [
      ['Payment records', String(paid.length)],
      ['Gross (paid)', peso(paid.filter((r) => r.payment.status === 'paid').reduce((a, r) => a + r.payment.gross, 0))],
      ['Net earned', peso(paid.reduce((a, r) => a + r.earned, 0))],
    ],
    columns: ['Session date', 'Client', 'Receipt no.', 'Method', 'Paid on', 'Gross (PHP)', 'Platform fee (PHP)', 'Net (PHP)', 'Status'],
    rows: paid.map((r) => [fmtDate(r.schedule), r.client_code, r.payment.receipt_no || '', r.payment.method ? r.payment.method.replace('_', ' ') : '', r.payment.paid_at ? fmtDate(r.payment.paid_at) : '', plain(r.payment.gross), plain(r.payment.platform_fee), plain(r.payment.net), FIN_LABEL[r.financial_status]]),
    numeric: [5, 6, 7],
  };
}

const fileBase = (kind, range) => `openup-${kind}-${range.from}_to_${range.to}`;

export function downloadCsv(kind, report, range) {
  const q = (c) => `"${String(c).replace(/"/g, '""')}"`;
  const lines = [
    [report.title],
    ...report.meta,
    [],
    ...report.summary,
    [],
    report.columns,
    ...report.rows,
  ].map((row) => row.map(q).join(','));
  // BOM so Excel reads the peso sign correctly.
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `${fileBase(kind, range)}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Opens a clean, print-ready page; the browser's print dialog saves it as PDF.
// Returns false when a pop-up blocker stopped it.
export function openPdf(kind, report, range, psychologistName) {
  const w = window.open('', '_blank');
  if (!w) return false;
  const num = new Set(report.numeric || []);
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(fileBase(kind, range))}</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1f2a26; margin: 0; padding: 24px; font-size: 12px; }
  header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #2F5D50; padding-bottom: 10px; margin-bottom: 14px; }
  h1 { font-size: 20px; margin: 0; color: #2F5D50; }
  .brand { font-weight: 700; color: #2F5D50; letter-spacing: .02em; }
  .meta { display: grid; grid-template-columns: max-content 1fr; gap: 2px 12px; margin-bottom: 14px; color: #4a5a54; }
  .meta b { color: #1f2a26; font-weight: 600; }
  .summary { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 16px; }
  .card { border: 1px solid #dfe7e3; border-radius: 8px; padding: 8px 10px; }
  .card span { display: block; font-size: 10px; color: #6b7a74; text-transform: uppercase; letter-spacing: .04em; }
  .card strong { font-size: 14px; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: .04em; color: #6b7a74; border-bottom: 1px solid #cfd9d4; padding: 6px 6px; }
  td { border-bottom: 1px solid #eef2f0; padding: 6px 6px; vertical-align: top; }
  .r { text-align: right; font-variant-numeric: tabular-nums; }
  tr { page-break-inside: avoid; }
  footer { margin-top: 16px; font-size: 10px; color: #6b7a74; }
  .empty { padding: 16px; text-align: center; color: #6b7a74; }
</style></head><body>
<header><div><div class="brand">OpenUp</div><h1>${esc(report.title)}</h1></div><div>${esc(psychologistName || '')}</div></header>
<div class="meta">${report.meta.map(([k, v]) => `<b>${esc(k)}</b><span>${esc(v)}</span>`).join('')}</div>
<div class="summary">${report.summary.map(([k, v]) => `<div class="card"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`).join('')}</div>
<table><thead><tr>${report.columns.map((c, i) => `<th class="${num.has(i) ? 'r' : ''}">${esc(c)}</th>`).join('')}</tr></thead>
<tbody>${report.rows.length ? report.rows.map((r) => `<tr>${r.map((c, i) => `<td class="${num.has(i) ? 'r' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('') : `<tr><td class="empty" colspan="${report.columns.length}">No records for these filters.</td></tr>`}</tbody></table>
<footer>Amounts in Philippine Peso. Earnings count only sessions that were paid and marked completed. Residents are shown by anonymous code. Confidential — for the psychologist's own records.</footer>
<script>window.onload = function () { setTimeout(function () { window.print(); }, 250); };</script>
</body></html>`;
  w.document.open(); w.document.write(html); w.document.close();
  return true;
}
