import { Link } from 'react-router-dom';
import { IconArrowLeft } from '@tabler/icons-react';
import { TERMS_VERSION, TERMS_EFFECTIVE, TERMS_SECTIONS as SECTIONS } from '../utils/termsContent';

// Public page: OpenUp's Terms and Conditions, linked from the sign-up form's
// agreement checkbox and the landing-page footer. How personal data is handled
// is covered by the Privacy Policy (/privacy-policy), which this page points to
// rather than repeating.
function TermsAndConditions() {
  return (
    <div className="min-h-screen bg-brand-bg px-4 py-8 sm:py-12">
      <article className="max-w-3xl mx-auto bg-white rounded-3xl shadow-sm p-6 sm:p-10">
        <Link to="/" className="inline-flex items-center gap-1 text-xs font-medium text-brand-ink/50 hover:text-brand-ink/70">
          <IconArrowLeft size={13} /> OpenUp
        </Link>
        <h1 className="font-display text-3xl font-semibold mt-4">Terms and Conditions</h1>
        <p className="text-xs text-brand-ink/50 mt-1">Version {TERMS_VERSION} · Effective {TERMS_EFFECTIVE}</p>

        {SECTIONS.map((s) => (
          <section key={s.title} className="mt-8">
            <h2 className="font-display text-xl font-semibold text-brand-ink">{s.title}</h2>
            {s.intro && <p className="text-sm text-brand-ink/75 mt-2">{s.intro}</p>}
            {s.paragraphs?.map((p) => <p key={p} className="text-sm text-brand-ink/75 mt-2 leading-relaxed">{p}</p>)}
            {s.points && (
              <ul className="list-disc pl-5 mt-2 space-y-1.5 text-sm text-brand-ink/75 leading-relaxed">
                {s.points.map((p) => <li key={p}>{p}</li>)}
              </ul>
            )}
          </section>
        ))}

        <p className="mt-10 text-sm text-brand-ink/60">
          See also our <Link to="/privacy-policy" className="font-medium text-brand-primary hover:underline">Privacy Policy</Link>.
        </p>
      </article>
    </div>
  );
}

export default TermsAndConditions;
