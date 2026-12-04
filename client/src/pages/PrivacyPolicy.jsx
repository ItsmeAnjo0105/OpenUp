import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { IconArrowLeft } from '@tabler/icons-react';
import { API_URL } from '../config';
import PolicyContent from '../components/PolicyContent';
import {
  POLICY_VERSION, POLICY_EFFECTIVE_DATE, SECTIONS, ROLE_SECTION, FULL_POLICY_EXTRA, CONTACT_TEXT,
} from '../utils/privacyPolicy';

function Block({ title, intro, points, paragraphs }) {
  return (
    <section className="mt-8">
      <h2 className="font-display text-xl font-semibold text-brand-ink">{title}</h2>
      {intro && <p className="text-sm text-brand-ink/75 mt-2">{intro}</p>}
      {paragraphs?.map((p) => <p key={p} className="text-sm text-brand-ink/75 mt-2 leading-relaxed">{p}</p>)}
      {points && (
        <ul className="list-disc pl-5 mt-2 space-y-1.5 text-sm text-brand-ink/75 leading-relaxed">
          {points.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}
    </section>
  );
}

// The original built-in policy (version 1.0), shown until the administrator
// publishes versions from Admin > Privacy.
function LegacyPolicy() {
  return (
    <>
      {FULL_POLICY_EXTRA.slice(0, 1).map((b) => <Block key={b.title} {...b} />)}
      {SECTIONS.map((s) => <Block key={s.key} {...s} />)}
      {FULL_POLICY_EXTRA.slice(1, 2).map((b) => <Block key={b.title} {...b} />)}
      {FULL_POLICY_EXTRA.slice(2).map((b) => <Block key={b.title} {...b} />)}
      <Block title="Contact Us" paragraphs={[CONTACT_TEXT]} />
    </>
  );
}

const fmtDate = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-PH', { dateStyle: 'long' }) : '');

// Public page: the complete Privacy Policy, linked from the consent screen.
// ?for=lgu shows the Barangay Administrator Privacy & Confidentiality Agreement.
function PrivacyPolicy() {
  const [params] = useSearchParams();
  const forLgu = params.get('for') === 'lgu';
  const [loaded, setLoaded] = useState({ key: null, policy: null, history: [] });
  const key = forLgu ? 'lgu' : 'general';

  useEffect(() => {
    const q = forLgu ? '?for=lgu' : '';
    let cancelled = false;
    Promise.all([
      fetch(`${API_URL}/privacy/policy/current${q}`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
      fetch(`${API_URL}/privacy/policy/history${q}`).then((r) => (r.ok ? r.json() : [])).catch(() => []),
    ]).then(([p, h]) => { if (!cancelled) setLoaded({ key: forLgu ? 'lgu' : 'general', policy: p, history: h }); });
    return () => { cancelled = true; };
  }, [forLgu]);

  const policy = loaded.key === key ? loaded.policy : null;
  const history = loaded.key === key ? loaded.history : [];
  const isLguAgreement = forLgu && policy?.audience === 'lgu';

  const version = policy?.version || POLICY_VERSION;
  const effective = policy?.effective_date ? fmtDate(policy.effective_date) : POLICY_EFFECTIVE_DATE;

  return (
    <div className="min-h-screen bg-brand-bg px-4 py-8 sm:py-12">
      <article className="max-w-3xl mx-auto bg-white rounded-3xl shadow-sm p-6 sm:p-10">
        <Link to="/" className="inline-flex items-center gap-1 text-xs font-medium text-brand-ink/50 hover:text-brand-ink/70">
          <IconArrowLeft size={13} /> OpenUp
        </Link>
        <div className="flex flex-wrap gap-1.5 mt-4" role="tablist" aria-label="Choose a policy">
          <Link to="/privacy-policy" role="tab" aria-selected={!forLgu} className={`text-xs font-medium px-3 py-1.5 rounded-full ${!forLgu ? 'bg-brand-primary text-white' : 'border border-brand-ink/15 text-brand-ink/60'}`}>Residents &amp; Psychologists</Link>
          <Link to="/privacy-policy?for=lgu" role="tab" aria-selected={forLgu} className={`text-xs font-medium px-3 py-1.5 rounded-full ${forLgu ? 'bg-brand-primary text-white' : 'border border-brand-ink/15 text-brand-ink/60'}`}>Barangay Administrators</Link>
        </div>
        <h1 className="font-display text-3xl font-semibold mt-3">{isLguAgreement ? 'Barangay Administrator Privacy & Confidentiality Agreement' : 'Privacy Policy'}</h1>
        <p className="text-xs text-brand-ink/50 mt-1">Version {version} · Effective {effective}</p>

        {policy === null ? (
          <p className="text-sm text-brand-ink/50 mt-8">Loading…</p>
        ) : policy.content ? (
          <div className="mt-8"><PolicyContent content={policy.content} size="lg" /></div>
        ) : (
          <LegacyPolicy />
        )}

        {!isLguAgreement && (
        <section className="mt-8">
          <h2 className="font-display text-xl font-semibold text-brand-ink">Role-Specific Responsibilities</h2>
          {Object.entries(ROLE_SECTION).map(([key, r]) => (
            <div key={key} className="mt-4">
              <h3 className="font-semibold text-brand-ink">{r.title}</h3>
              <ul className="list-disc pl-5 mt-1.5 space-y-1.5 text-sm text-brand-ink/75 leading-relaxed">
                {r.points.map((p) => <li key={p}>{p}</li>)}
              </ul>
            </div>
          ))}
        </section>
        )}

        {history.length > 1 && (
          <section className="mt-8">
            <h2 className="font-display text-xl font-semibold text-brand-ink">Version History</h2>
            <ul className="mt-3 divide-y divide-brand-ink/10 text-sm">
              {history.map((h) => (
                <li key={h.version} className="py-2.5">
                  <p className="font-medium text-brand-ink">Version {h.version} <span className="font-normal text-brand-ink/50">· effective {fmtDate(h.effective_date || h.published_at)}</span></p>
                  {h.summary_of_changes && <p className="text-brand-ink/65 mt-0.5">{h.summary_of_changes}</p>}
                </li>
              ))}
            </ul>
          </section>
        )}
      </article>
    </div>
  );
}

export default PrivacyPolicy;
