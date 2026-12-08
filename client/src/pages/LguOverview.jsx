import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { IconLayoutDashboard, IconShieldCheck, IconLock, IconChartBar, IconUsers, IconCalendarHeart, IconArrowRight, IconInfoCircle } from '@tabler/icons-react';
import LguLayout from '../components/LguLayout';
import LguTopBar from '../components/LguTopBar';
import AgeRiskAnalytics from '../components/AgeRiskAnalytics';
import { API_URL, authHeader } from '../config';

// GAD / SK personnel home: their role, what they can and cannot see, and
// aggregated numbers only (no names, journals, conversations or session notes).
const FOCUS_LABEL = { gender: 'Gender-focused', youth: 'Youth-focused', general: 'General' };

function Stat({ icon: Icon, label, value, sub }) {
  return (
    <div className="bg-brand-surface rounded-2xl shadow-sm p-5">
      <p className="flex items-center gap-2 text-xs font-medium text-brand-ink/55"><Icon size={15} className="text-brand-primary" /> {label}</p>
      <p className="text-2xl font-semibold mt-2">{value}</p>
      {sub && <p className="text-xs text-brand-ink/50 mt-1">{sub}</p>}
    </div>
  );
}

function LguOverview() {
  const location = useLocation();
  const [access, setAccess] = useState(null);
  const [wellness, setWellness] = useState(null);
  const [programs, setPrograms] = useState(null);

  useEffect(() => {
    const get = (p) => fetch(`${API_URL}${p}`, { headers: authHeader() }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    get('/lgu/me/access').then(setAccess);
    get('/lgu/me/wellness-index').then(setWellness);
    get('/lgu/me/programs').then(setPrograms);
  }, []);

  const role = access?.lgu_role;
  const mine = (programs?.programs || []).filter((p) => (access?.program_focus || []).includes(p.focus));
  const active = mine.filter((p) => p.status === 'planned' || p.status === 'ongoing');
  const reached = mine.reduce((a, p) => a + (Number(p.actual_participants) || 0), 0);

  return (
    <LguLayout>
      <div className="flex items-start justify-between gap-4 mb-1">
        <div>
          <h1 className="font-display text-2xl font-semibold flex items-center gap-2"><IconLayoutDashboard size={22} className="text-brand-primary" /> Overview</h1>
          <p className="text-brand-ink/60 text-sm">
            {access ? `${access.role_label}${access.barangay?.name ? ` · Barangay ${access.barangay.name}` : ''}` : 'Loading…'}
          </p>
        </div>
        <LguTopBar />
      </div>

      {location.state?.notice && (
        <p className="mt-4 text-sm rounded-xl bg-amber-50 text-amber-900 px-4 py-2.5 flex items-center gap-2"><IconInfoCircle size={16} /> {location.state.notice}</p>
      )}

      <div className="grid gap-4 md:grid-cols-2 mt-6">
        <section className="bg-brand-surface rounded-2xl shadow-sm p-5">
          <h2 className="font-display text-base font-semibold flex items-center gap-2"><IconShieldCheck size={18} className="text-emerald-600" /> What you can do</h2>
          <ul className="mt-3 space-y-1.5 text-sm text-brand-ink/75 list-disc pl-5">{(access?.permissions || []).map((p) => <li key={p}>{p}</li>)}</ul>
        </section>
        <section className="bg-brand-surface rounded-2xl shadow-sm p-5">
          <h2 className="font-display text-base font-semibold flex items-center gap-2"><IconLock size={18} className="text-brand-ink/50" /> Not available to your role</h2>
          <ul className="mt-3 space-y-1.5 text-sm text-brand-ink/60 list-disc pl-5">{(access?.not_allowed || []).map((p) => <li key={p}>{p}</li>)}</ul>
          <p className="text-xs text-brand-ink/45 mt-3">This protects residents' privacy. Ask your LGU Administrator if you need something else.</p>
        </section>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 mt-4">
        <Stat icon={IconChartBar} label="Community Wellness Index" value={wellness?.index != null ? `${wellness.index}%` : '—'} sub={wellness ? `${wellness.checked_in_count} residents checked in recently` : null} />
        <Stat icon={IconUsers} label="Registered residents" value={wellness?.resident_count ?? '—'} sub={wellness?.participation_rate != null ? `${wellness.participation_rate}% took part` : null} />
        <Stat icon={IconCalendarHeart} label={`${FOCUS_LABEL[role === 'gad' ? 'gender' : 'youth']} programs`} value={active.length} sub="planned or ongoing" />
        <Stat icon={IconUsers} label="Program participants" value={reached.toLocaleString()} sub="recorded across your programs" />
      </div>

      <div className="flex flex-wrap gap-2 mt-4">
        <Link to="/lgu/programs" className="inline-flex items-center gap-1.5 text-sm font-semibold px-4 py-2 rounded-full bg-brand-primary text-white">Manage {role === 'gad' ? 'gender' : 'youth'}-focused programs <IconArrowRight size={15} /></Link>
        <Link to="/lgu/risk-summary" className="inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-full border border-brand-ink/20">Risk alerts summary</Link>
        <Link to="/lgu/report" className="inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-full border border-brand-ink/20">Accomplishment report</Link>
        <Link to="/lgu/heatmap" className="inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-full border border-brand-ink/20">Heatmap</Link>
      </div>

      {role === 'sk' && (
        <div className="mt-8">
          <p className="text-sm text-brand-ink/60 mb-2">Youth focus: the Minors (15–17) group below. Small groups are hidden to protect privacy.</p>
          <AgeRiskAnalytics endpoint="/lgu/me/age-analytics" scope="barangay" title="Youth & Age Group Wellness (totals only)" />
        </div>
      )}
      {role === 'gad' && (
        <p className="mt-8 text-xs text-brand-ink/50 flex items-start gap-1.5"><IconInfoCircle size={14} className="shrink-0 mt-px" /> OpenUp does not collect residents' sex or gender, so statistics are not split by gender. Gender-focused work is tracked through your programs and their recorded participation.</p>
      )}
    </LguLayout>
  );
}

export default LguOverview;
