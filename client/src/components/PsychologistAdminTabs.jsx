import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconUsers, IconClipboardCheck } from '@tabler/icons-react';
import { API_URL, authHeader } from '../config';

// Tabs on the admin Psychologists page: the account list and license
// Verification live together. The badge counts applications awaiting review.
function PsychologistAdminTabs({ active }) {
  const [pending, setPending] = useState(null);
  useEffect(() => {
    let alive = true;
    fetch(`${API_URL}/admin/psychologists?status=all`, { headers: authHeader() })
      .then((r) => (r.ok ? r.json() : []))
      .then((list) => { if (alive && Array.isArray(list)) setPending(list.filter((p) => (p.verification_status || (p.is_verified ? 'approved' : 'pending')) === 'pending').length); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  const tab = (key, to, Icon, label, badge) => (
    <Link
      to={to} role="tab" aria-selected={active === key}
      className={`inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${active === key ? 'border-brand-primary text-brand-primary' : 'border-transparent text-brand-ink/55 hover:text-brand-ink'}`}
    >
      <Icon size={16} /> {label}
      {badge ? <span className="ml-1 min-w-5 h-5 px-1.5 rounded-full bg-amber-500 text-white text-[11px] font-semibold flex items-center justify-center">{badge}</span> : null}
    </Link>
  );

  return (
    <div role="tablist" aria-label="Psychologists" className="flex gap-1 border-b border-brand-ink/10 mt-5 mb-1 overflow-x-auto overflow-y-hidden">
      {tab('all', '/admin/psychologists', IconUsers, 'All psychologists')}
      {tab('verification', '/admin/psychologists?tab=verification', IconClipboardCheck, 'Verification', pending)}
    </div>
  );
}

export default PsychologistAdminTabs;
