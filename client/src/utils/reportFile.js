// Turns one report object into a CSV download or a print-ready page (saved as
// PDF from the browser's print dialog). PDF and CSV always come from the SAME
// object, so they contain the same records.
//
// report = {
//   title, org?           heading and the organisation it belongs to (e.g. barangay)
//   meta: [[label, value]]  e.g. Reporting period, Generated
//   summary: [[label, value]]
//   sections?: [{ heading, body }]   narrative paragraphs (PDF and CSV)
//   columns?: [..], rows?: [[..]], numeric?: [colIndex]
//   tables?: [{ heading, columns, rows, numeric? }]  further tables after the main one
//   footer?
// }

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function downloadCsv(report, fileBase) {
  const q = (c) => `"${String(c ?? '').replace(/"/g, '""')}"`;
  const lines = [
    [report.title],
    ...(report.org ? [['Organisation', report.org]] : []),
    ...(report.meta || []),
    [],
    ...(report.summary || []),
  ];
  for (const s of report.sections || []) lines.push([], [s.heading], [s.body]);
  if (report.columns) lines.push([], report.columns, ...(report.rows || []));
  for (const t of report.tables || []) lines.push([], [t.heading], t.columns, ...(t.rows || []));
  // BOM so Excel reads the peso sign correctly.
  const blob = new Blob(['﻿' + lines.map((row) => row.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `${fileBase}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

// Returns false when a pop-up blocker stopped it. Pass `win` when the window
// had to be opened earlier (inside the click, before waiting on the server),
// because browsers block pop-ups opened after an await.
export function openPdf(report, fileBase, win = null) {
  const w = win || window.open('', '_blank');
  if (!w) return false;
  const num = new Set(report.numeric || []);
  const summary = report.summary || [];
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(fileBase)}</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; }
  body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1f2a26; margin: 0; padding: 24px; font-size: 12px; }
  header { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; border-bottom: 2px solid #2F5D50; padding-bottom: 10px; margin-bottom: 14px; }
  h1 { font-size: 20px; margin: 2px 0 0; color: #2F5D50; }
  .brand { font-weight: 700; color: #2F5D50; letter-spacing: .02em; }
  .org { text-align: right; font-weight: 600; }
  .meta { display: grid; grid-template-columns: max-content 1fr; gap: 2px 12px; margin-bottom: 14px; color: #4a5a54; }
  .meta b { color: #1f2a26; font-weight: 600; }
  .summary { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 16px; }
  .card { border: 1px solid #dfe7e3; border-radius: 8px; padding: 8px 10px; }
  .card span { display: block; font-size: 10px; color: #6b7a74; text-transform: uppercase; letter-spacing: .04em; }
  .card strong { font-size: 14px; }
  h2 { font-size: 13px; color: #2F5D50; margin: 14px 0 4px; }
  p.body { margin: 0 0 6px; line-height: 1.55; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th { text-align: left; font-size: 10px; text-transform: uppercase; letter-spacing: .04em; color: #6b7a74; border-bottom: 1px solid #cfd9d4; padding: 6px; }
  td { border-bottom: 1px solid #eef2f0; padding: 6px; vertical-align: top; }
  .r { text-align: right; font-variant-numeric: tabular-nums; }
  tr { page-break-inside: avoid; }
  footer { margin-top: 18px; font-size: 10px; color: #6b7a74; }
</style></head><body>
<header><div><div class="brand">OpenUp</div><h1>${esc(report.title)}</h1></div>${report.org ? `<div class="org">${esc(report.org)}</div>` : ''}</header>
<div class="meta">${(report.meta || []).map(([k, v]) => `<b>${esc(k)}</b><span>${esc(v)}</span>`).join('')}</div>
${summary.length ? `<div class="summary">${summary.map(([k, v]) => `<div class="card"><span>${esc(k)}</span><strong>${esc(v)}</strong></div>`).join('')}</div>` : ''}
${(report.sections || []).map((s) => `<h2>${esc(s.heading)}</h2><p class="body">${esc(s.body)}</p>`).join('')}
${report.columns ? `<table><thead><tr>${report.columns.map((c, i) => `<th class="${num.has(i) ? 'r' : ''}">${esc(c)}</th>`).join('')}</tr></thead>
<tbody>${(report.rows || []).map((r) => `<tr>${r.map((c, i) => `<td class="${num.has(i) ? 'r' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : ''}
${(report.tables || []).map((t) => { const n2 = new Set(t.numeric || []); return `<h2>${esc(t.heading)}</h2>${t.rows && t.rows.length ? `<table class="extra"><thead><tr>${t.columns.map((c, i) => `<th class="${n2.has(i) ? 'r' : ''}">${esc(c)}</th>`).join('')}</tr></thead><tbody>${t.rows.map((r) => `<tr>${r.map((c, i) => `<td class="${n2.has(i) ? 'r' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '<p class="body">No records in this period.</p>'}`; }).join('')}
<footer>${esc(report.footer || 'Generated from OpenUp records. Confidential — for official use only.')}</footer>
<script>window.onload = function () { setTimeout(function () { window.print(); }, 250); };</script>
</body></html>`;
  w.document.open(); w.document.write(html); w.document.close();
  return true;
}

export const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
