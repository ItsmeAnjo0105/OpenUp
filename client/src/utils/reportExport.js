import { API_URL, authHeader } from '../config';
import { confirmAction } from './confirm';

// Every report download or print is confirmed first and recorded in the audit
// log (who, which report, when). The file itself is made in the browser.
//   exportReport({ report: 'lgu-monthly-csv', label: 'Monthly report (CSV)', run: () => downloadCsv(data) })
export function exportReport({ report, label, run, personal = false }) {
  return confirmAction({
    title: `Export ${label}?`,
    message: personal
      ? 'This file contains information about individual people. Use it only for authorized work, store it securely, and do not share it.'
      : 'This file contains summary data for official use. Store it securely and share it only with authorized people.',
    details: [{ label: 'Report', value: label }, { label: 'Recorded', value: 'Your name and the time of this export are logged.' }],
    confirmLabel: 'Export',
    tone: 'important',
    onConfirm: () => {
      fetch(`${API_URL}/privacy/me/report-export`, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ report }),
      }).catch(() => {});
      run();
    },
  });
}
