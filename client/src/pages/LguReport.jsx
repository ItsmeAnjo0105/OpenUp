import { useEffect, useMemo, useState } from 'react';
import { IconFileText } from '@tabler/icons-react';
import LguLayout from '../components/LguLayout';
import LguTopBar from '../components/LguTopBar';
import { API_URL, authHeader } from '../config';
import ExportReportButton from '../components/ExportReportButton';
import AgeRiskAnalytics from '../components/AgeRiskAnalytics';
import { accomplishmentSections, buildAccomplishment } from '../utils/lguReports';

function currentMonthValue() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function LguReport() {
  const [month, setMonth] = useState(currentMonthValue());
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`${API_URL}/lgu/me/monthly-report?month=${month}`, { headers: authHeader() })
      .then((res) => res.json().then((body) => ({ ok: res.ok, body })))
      .then(({ ok, body }) => (ok ? setData(body) : setError(body?.error || 'Could not load your report.')))
      .catch(() => setError('Could not reach the server.'));
  }, [month]);

  const sections = useMemo(() => (data ? accomplishmentSections(data) : []), [data]);

  return (
    <LguLayout>
      <div className="flex items-start justify-between gap-4 mb-1 print:hidden">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
            <IconFileText size={22} className="text-brand-primary" /> Auto-Generated Accomplishment Report
          </h1>
          <p className="text-brand-ink/60 text-sm">Ready for DOH / higher government submission.</p>
        </div>
        <LguTopBar />
      </div>

      {error && <p className="text-sm text-red-600 mb-4 mt-4 print:hidden">{error}</p>}

      {data && (
        <>
          <div className="flex items-center justify-between mt-6 mb-4 print:hidden">
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="border border-brand-ink/15 rounded-lg px-3 py-1.5 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 bg-brand-surface rounded-2xl shadow-sm p-6">
              <h2 className="font-display text-lg font-semibold text-center">
                Barangay {data.barangay.name} Mental Wellness Program
              </h2>
              <p className="text-xs text-brand-ink/50 text-center mb-6">
                Monthly Accomplishment Report -- Barangay {data.barangay.name} -- {data.period_label}
              </p>

              <div className="space-y-5">
                {sections.map((s) => (
                  <div key={s.title}>
                    <p className="text-sm font-semibold text-brand-primary mb-1">{s.title}</p>
                    <p className="text-sm text-brand-ink/80 leading-relaxed">{s.body}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="print:hidden">
              <div className="bg-brand-surface rounded-2xl shadow-sm p-6">
                <h2 className="font-display text-base font-semibold mb-1">Export report</h2>
                <p className="text-xs text-brand-ink/55 mb-4">Choose any reporting period (week, month, quarter, year or custom dates) and download it as PDF or CSV.</p>
                <ExportReportButton reportName="Accomplishment Report" auditKey="lgu-accomplishment" periods={['week', 'month', 'quarter', 'year']} build={buildAccomplishment} className="w-full justify-center" />
                <p className="text-xs text-brand-ink/40 mt-4">
                  Reports compile from live platform data for the period you choose -- no manual encoding needed.
                </p>
              </div>
            </div>
          </div>
        </>
      )}

      <div className="mt-8 print:hidden">
        <AgeRiskAnalytics endpoint="/lgu/me/age-analytics" scope="barangay" exportable orgOf={(d) => (d.barangay?.name ? `Barangay ${d.barangay.name}${d.barangay.city ? `, ${d.barangay.city}` : ''}` : '')} />
      </div>
    </LguLayout>
  );
}

export default LguReport;
