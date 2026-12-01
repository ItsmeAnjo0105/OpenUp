import { Link } from 'react-router-dom';
import { IconArrowLeft } from '@tabler/icons-react';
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

// Public page: the complete Privacy Policy, linked from the consent screen.
function PrivacyPolicy() {
  return (
    <div className="min-h-screen bg-brand-bg px-4 py-8 sm:py-12">
      <article className="max-w-3xl mx-auto bg-white rounded-3xl shadow-sm p-6 sm:p-10">
        <Link to="/" className="inline-flex items-center gap-1 text-xs font-medium text-brand-ink/50 hover:text-brand-ink/70">
          <IconArrowLeft size={13} /> OpenUp
        </Link>
        <h1 className="font-display text-3xl font-semibold mt-3">Privacy Policy</h1>
        <p className="text-xs text-brand-ink/50 mt-1">Version {POLICY_VERSION} · Effective {POLICY_EFFECTIVE_DATE}</p>
        <p className="text-sm text-brand-ink/75 mt-4 leading-relaxed">
          OpenUp is a mental wellness platform for residents, psychologists and barangay administrators. This policy
          explains what information we collect, why we collect it, how it is protected, and the rights you have over it,
          in line with the Data Privacy Act of 2012 (Republic Act No. 10173) and the Philippine Mental Health Act
          (Republic Act No. 11036).
        </p>

        {FULL_POLICY_EXTRA.slice(0, 1).map((b) => <Block key={b.title} {...b} />)}
        {SECTIONS.map((s) => <Block key={s.key} {...s} />)}
        {FULL_POLICY_EXTRA.slice(1, 2).map((b) => <Block key={b.title} {...b} />)}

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

        {FULL_POLICY_EXTRA.slice(2).map((b) => <Block key={b.title} {...b} />)}
        <Block title="Contact Us" paragraphs={[CONTACT_TEXT]} />
      </article>
    </div>
  );
}

export default PrivacyPolicy;
