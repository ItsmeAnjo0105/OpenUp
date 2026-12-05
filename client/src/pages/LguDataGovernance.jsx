import { useEffect, useState } from 'react';
import {
  IconLock, IconUserCheck, IconShieldCheck, IconFileText, IconHeartbeat, IconRobot, IconClipboardCheck,
  IconBuildingCommunity, IconHistory, IconRefresh, IconAlertTriangle,
} from '@tabler/icons-react';
import LguLayout from '../components/LguLayout';
import LguTopBar from '../components/LguTopBar';
import ExportReportButton from '../components/ExportReportButton';
import { buildGovernance } from '../utils/lguReports';
import { API_URL, authHeader } from '../config';

// Read-only overview of how this barangay's residents' data is consented to,
// who can see it, and what this office has done with it (from the audit log).
const fmtDate = (d) => new Date(d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
const fmtWhen = (d) => new Date(d).toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function Meter({ icon, label, value, total, pct, hint, tone = 'bg-brand-primary' }) {
  return (
    <div className="rounded-xl border border-brand-ink/10 p-4">
      <p className="text-xs text-brand-ink/55 flex items-center gap-1.5">{icon}{label}</p>
      <p className="text-2xl font-semibold mt-1 tabular-nums">{pct != null ? `${pct}%` : '—'}</p>
      <p className="text-[11px] text-brand-ink/50">{value} of {total} residents</p>
      <div className="h-1.5 rounded-full bg-brand-ink/10 overflow-hidden mt-2" aria-hidden="true">
        <div className={`h-full ${tone}`} style={{ width: `${pct || 0}%` }} />
      </div>
      {hint && <p className="text-[11px] text-brand-ink/45 mt-2 leading-snug">{hint}</p>}
    </div>
  );
}

function Section({ icon, title, subtitle, children, className = '' }) {
  return (
    <section className={`bg-brand-surface rounded-2xl shadow-sm p-6 ${className}`}>
      <h2 className="font-display text-base font-semibold flex items-center gap-1.5">{icon}{title}</h2>
      {subtitle && <p className="text-xs text-brand-ink/50 mt-0.5 mb-4">{subtitle}</p>}
      {children}
    </section>
  );
}

function LguDataGovernance() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    fetch(`${API_URL}/lgu/me/data-governance`, { headers: authHeader() })
      .then((res) => res.json().then((body) => ({ ok: res.ok, body })))
      .then(({ ok, body }) => { if (alive) { if (ok) { setData(body); setError(''); } else setError(body?.error || 'Could not load data governance info.'); } })
      .catch(() => { if (alive) setError('Could not reach the server.'); });
    return () => { alive = false; };
  }, [tick]);

  const n = data?.resident_count || 0;

  return (
    <LguLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2">
            <IconLock size={22} className="text-brand-primary" /> Data Governance & Consent
          </h1>
          <p className="text-brand-ink/60 text-sm">How your residents' data is protected, and who can see it.</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 shrink-0">
          <ExportReportButton reportName="Data Governance & Consent Report" auditKey="lgu-data-governance" periods={['month', 'quarter', 'year', 'custom']} personal build={buildGovernance} />
          <LguTopBar />
        </div>
      </div>

      {error && (
        <div className="mt-5 bg-red-50 text-red-700 rounded-2xl p-4 flex items-center justify-between gap-3 text-sm">
          <span>{error}</span>
          <button type="button" onClick={() => setTick((x) => x + 1)} className="flex items-center gap-1.5 font-medium px-3 py-1.5 rounded-full bg-white ring-1 ring-red-200"><IconRefresh size={14} /> Try again</button>
        </div>
      )}
      {!data && !error && <div className="space-y-4 mt-6">{[0, 1, 2].map((i) => <div key={i} className="h-40 rounded-2xl bg-brand-surface shadow-sm animate-pulse" />)}</div>}

      {data && (
        <div className="space-y-5 mt-6">
          <Section icon={<IconFileText size={16} className="text-brand-primary" />} title="Consent"
            subtitle={`What your ${n} registered resident${n === 1 ? ' has' : 's have'} agreed to. Residents choose these themselves; your office can't change them.`}>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <Meter icon={<IconShieldCheck size={13} />} label="Accepted the Privacy Policy" value={data.privacy.accepted} total={n} pct={data.privacy.accepted_pct}
                hint={[data.privacy.outdated ? `${data.privacy.outdated} on an older version` : null, data.privacy.declined ? `${data.privacy.declined} declined or withdrew` : null, data.privacy.none ? `${data.privacy.none} not answered yet` : null].filter(Boolean).join(' · ') || `Current version ${data.policy_version || ''}`.trim()} />
              <Meter icon={<IconHeartbeat size={13} />} label="Share wellness with psychologist" value={data.sharing.share_wellness} total={n} pct={data.sharing.share_wellness_pct} tone="bg-emerald-500"
                hint="Lets their psychologist see mood and check-in history." />
              <Meter icon={<IconRobot size={13} />} label="Use the AI companion" value={data.sharing.ai_companion} total={n} pct={data.sharing.ai_companion_pct} tone="bg-violet-500"
                hint="Agreed to AI support features." />
              <Meter icon={<IconClipboardCheck size={13} />} label="Mental health assessment" value={data.assessment.residents} total={n} pct={n ? Math.round((data.assessment.residents / n) * 100) : null} tone="bg-sky-500"
                hint={data.assessment.latest ? `${data.assessment.records} consent record${data.assessment.records === 1 ? '' : 's'} · latest ${fmtDate(data.assessment.latest)}` : 'No assessment taken yet.'} />
            </div>
          </Section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Section icon={<IconUserCheck size={16} className="text-brand-primary" />} title="Who can see residents' data"
              subtitle="Access comes from a confirmed appointment, not manual permission.">
              {data.access.psychologists.length === 0 ? (
                <p className="text-sm text-brand-ink/50">No psychologist has a confirmed session with a resident here yet.</p>
              ) : (
                <ul className="space-y-2">
                  {data.access.psychologists.map((p) => (
                    <li key={p.name} className="flex items-center justify-between gap-3 rounded-xl border border-brand-ink/10 px-4 py-2.5">
                      <span className="text-sm font-medium truncate">{p.name}</span>
                      <span className="text-right shrink-0">
                        <span className="block text-xs text-brand-ink/70">{p.resident_count} resident{p.resident_count === 1 ? '' : 's'}</span>
                        <span className="block text-[11px] text-brand-ink/45">{p.wellness_shared_count} share{p.wellness_shared_count === 1 ? 's' : ''} wellness data</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="grid grid-cols-2 gap-3 mt-3">
                <div className="rounded-xl bg-brand-bg/70 px-3 py-2.5">
                  <p className="text-[11px] text-brand-ink/50 flex items-center gap-1"><IconBuildingCommunity size={12} /> Your office accounts</p>
                  <p className="text-sm font-semibold">{data.access.office_accounts}</p>
                  <p className="text-[11px] text-brand-ink/45">see your residents only</p>
                </div>
                <div className="rounded-xl bg-brand-bg/70 px-3 py-2.5">
                  <p className="text-[11px] text-brand-ink/50 flex items-center gap-1"><IconShieldCheck size={12} /> OpenUp admins</p>
                  <p className="text-sm font-semibold">{data.access.admin_accounts}</p>
                  <p className="text-[11px] text-brand-ink/45">platform-wide, audited</p>
                </div>
              </div>
            </Section>

            <Section icon={<IconHistory size={16} className="text-brand-primary" />} title="Your office's recent activity"
              subtitle="From the audit log: what your accounts opened, changed or exported.">
              {data.activity.length === 0 ? (
                <p className="text-sm text-brand-ink/50">No recorded activity yet.</p>
              ) : (
                <ol className="space-y-0.5">
                  {data.activity.map((a) => (
                    <li key={a.id} className="flex items-start gap-2.5 py-1.5">
                      <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${a.refused ? 'bg-red-400' : 'bg-brand-primary/50'}`} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm">{a.label}{a.count > 1 && <span className="ml-1.5 text-[11px] text-brand-ink/45">×{a.count}</span>}{a.refused && <span className="ml-1.5 inline-flex items-center gap-0.5 text-[11px] font-medium text-red-600"><IconAlertTriangle size={11} /> refused</span>}</span>
                        <span className="block text-[11px] text-brand-ink/45">{a.by} · {fmtWhen(a.at)}</span>
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </Section>
          </div>

          <Section icon={<IconShieldCheck size={16} className="text-brand-primary" />} title="How residents' data is protected"
            subtitle="How OpenUp is built. These are platform rules, not a certification.">
            <ul className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2.5">
              {data.protections.map((fact) => (
                <li key={fact} className="flex items-start gap-2 text-sm text-brand-ink/75">
                  <IconShieldCheck size={15} className="text-emerald-600 shrink-0 mt-0.5" />{fact}
                </li>
              ))}
            </ul>
          </Section>
        </div>
      )}
    </LguLayout>
  );
}

export default LguDataGovernance;
