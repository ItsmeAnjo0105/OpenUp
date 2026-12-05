import { downloadCsv as writeCsv, openPdf as writePdf } from './reportFile';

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
  writeCsv(report, fileBase(kind, range));
}

// Opens a clean, print-ready page; the browser's print dialog saves it as PDF.
// Returns false when a pop-up blocker stopped it.
export function openPdf(kind, report, range, psychologistName) {
  return writePdf({
    ...report,
    org: psychologistName || '',
    footer: 'Amounts in Philippine Peso. Earnings count only sessions that were paid and marked completed. Residents are shown by anonymous code. Confidential — for the psychologist’s own records.',
  }, fileBase(kind, range));
}
