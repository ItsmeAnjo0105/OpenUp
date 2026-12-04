import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import {
  IconShieldCheck, IconExternalLink, IconDownload, IconHistory, IconSend, IconChartLine, IconRobot, IconFileText,
} from '@tabler/icons-react';
import Layout from '../components/Layout';
import PsychologistLayout from '../components/PsychologistLayout';
import LguLayout from '../components/LguLayout';
import { API_URL, authHeader, getStoredUser } from '../config';
import { confirmAction } from '../utils/confirm';
import { CONSENT_EVENT } from '../utils/consentEvents';

const LAYOUT = { resident: Layout, psychologist: PsychologistLayout, lgu: LguLayout };
const fmt = (iso) => (iso ? new Date(iso).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

const REQUEST_TYPES = {
  access: { label: 'Access my data', hint: 'Ask for a copy of the personal information OpenUp holds about you.' },
  correction: { label: 'Correct my data', hint: 'Tell us what is inaccurate or outdated.' },
  deletion: { label: 'Delete my account and data', hint: 'An administrator reviews this. Records the law requires us to keep are retained for the required period.' },
  assistance: { label: 'Other privacy concern', hint: 'Ask a question or raise a concern about your privacy.' },
};
const STATUS_STYLE = {
  pending: 'bg-amber-50 text-amber-800',
  in_review: 'bg-sky-50 text-sky-800',
  completed: 'bg-emerald-50 text-emerald-800',
  rejected: 'bg-red-50 text-red-700',
  cancelled: 'bg-brand-ink/5 text-brand-ink/60',
};
const STATUS_LABEL = { pending: 'Pending', in_review: 'In review', completed: 'Completed', rejected: 'Not completed', cancelled: 'Cancelled' };
const ACTION_LABEL = { accepted: 'Agreed to the policy', declined: 'Declined the policy', withdrawn: 'Withdrew consent', optional_updated: 'Changed an optional permission' };
const OPTION_NAME = { share_wellness: 'Share my wellness data with my psychologists', ai_companion: 'AI Crisis Companion' };

function Card({ title, icon: Icon, children, action }) {
  return (
    <section className="bg-brand-surface rounded-2xl shadow-sm p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <h2 className="font-display text-lg font-semibold flex items-center gap-2">
          <Icon size={19} className="text-brand-primary shrink-0" /> {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

async function send(path, method, body) {
  try {
    const res = await fetch(`${API_URL}${path}`, {
      method,
      headers: { ...authHeader(), 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { error: data.error || 'Something went wrong. Please try again.' };
    return { data };
  } catch {
    return { error: 'Could not reach the server. Check your connection and try again.' };
  }
}

function Toggle({ checked, onChange, label, disabled }) {
  return (
    <button
      type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={onChange}
      className={`relative w-11 h-6 rounded-full shrink-0 transition-colors disabled:opacity-50 ${checked ? 'bg-brand-primary' : 'bg-brand-ink/20'}`}
    >
      <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${checked ? 'left-5.5' : 'left-0.5'}`} />
    </button>
  );
}

function PrivacySettings() {
  const user = getStoredUser();
  const [consent, setConsent] = useState(null);
  const [history, setHistory] = useState([]);
  const [requests, setRequests] = useState([]);
  const [form, setForm] = useState({ request_type: 'access', details: '' });
  const [loadError, setLoadError] = useState('');

  const load = useCallback(() => {
    Promise.all([
      fetch(`${API_URL}/consent/me`, { headers: authHeader() }).then((r) => r.json()),
      fetch(`${API_URL}/consent/me/history`, { headers: authHeader() }).then((r) => (r.ok ? r.json() : [])),
      fetch(`${API_URL}/privacy/me/requests`, { headers: authHeader() }).then((r) => (r.ok ? r.json() : [])),
    ])
      .then(([c, h, rq]) => { setConsent(c); setHistory(h); setRequests(rq); setLoadError(''); })
      .catch(() => setLoadError('Could not load your privacy settings. Please refresh the page.'));
  }, []);

  useEffect(() => { load(); }, [load]);

  if (!user) return <Navigate to="/login" replace />;
  const Shell = LAYOUT[user.role];
  if (!Shell) return <Navigate to="/admin/privacy" replace />;

  const accepted = consent && !consent.required && consent.status === 'accepted';
  const optional = consent?.optional_consents;

  const toggleOptional = (key) => {
    const turningOn = !optional[key];
    const copy = {
      share_wellness: turningOn
        ? 'Psychologists you have booked will be able to see your mood check-ins and assessment results. Your voice journals and AI conversations are never shared.'
        : 'Your psychologists will no longer see your mood check-ins and assessment results. Your appointments are not affected.',
      ai_companion: turningOn
        ? 'Your messages to the AI Crisis Companion will be sent to an AI service to generate replies, and saved to your account so you can return to them. The companion is not a psychologist and does not replace professional care.'
        : 'You will not be able to chat with the AI Crisis Companion until you turn this on again. Crisis hotlines and connecting to a psychologist still work.',
    }[key];
    confirmAction({
      title: `${turningOn ? 'Turn on' : 'Turn off'}: ${OPTION_NAME[key]}?`,
      message: copy,
      confirmLabel: turningOn ? 'Turn on' : 'Turn off',
      tone: turningOn ? 'important' : 'warning',
      successMessage: 'Your privacy preference was saved.',
      onConfirm: async () => {
        const r = await send('/consent/me/optional', 'PATCH', { key, value: turningOn });
        if (!r.error) load();
        return r;
      },
    });
  };

  const withdraw = () => confirmAction({
    title: 'Withdraw your consent?',
    message: 'Features that use your personal information (mood check-ins, journals, counseling and messages) will be locked until you agree again. Your optional permissions will also be turned off.',
    details: [{ label: 'Note', value: 'Withdrawing does not delete your data. To have it deleted, send a deletion request below.' }],
    confirmLabel: 'Withdraw consent',
    tone: 'destructive',
    successMessage: 'Your consent was withdrawn.',
    onConfirm: async () => {
      const r = await send('/consent/me/withdraw', 'POST', { confirm: true });
      if (!r.error) { load(); window.dispatchEvent(new Event(CONSENT_EVENT)); }
      return r;
    },
  });

  const download = () => confirmAction({
    title: 'Download a copy of your data?',
    message: 'A file with your personal information will be saved to this device. It may include sensitive details, so keep it private and avoid shared computers.',
    confirmLabel: 'Download',
    tone: 'important',
    successMessage: 'Your data was downloaded.',
    onConfirm: async () => {
      try {
        const res = await fetch(`${API_URL}/privacy/me/export`, { headers: authHeader() });
        if (!res.ok) return { error: 'Could not prepare your data. Please try again.' };
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `openup-my-data-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        return undefined;
      } catch {
        return { error: 'Could not reach the server.' };
      }
    },
  });

  const submitRequest = (e) => {
    e.preventDefault();
    const type = REQUEST_TYPES[form.request_type];
    const deletion = form.request_type === 'deletion';
    confirmAction({
      title: deletion ? 'Request deletion of your account?' : 'Send this privacy request?',
      message: deletion
        ? 'An administrator will review your request. Once completed, your account and personal data are deleted or anonymized and cannot be recovered. Records the law requires us to keep are retained for the required period.'
        : 'An administrator will review your request. You will get a notification when its status changes.',
      details: [{ label: 'Request', value: type.label }, ...(form.details.trim() ? [{ label: 'Details', value: form.details.trim() }] : [])],
      confirmLabel: deletion ? 'Request deletion' : 'Send request',
      tone: deletion ? 'destructive' : 'important',
      successMessage: 'Your request was sent.',
      onConfirm: async () => {
        const r = await send('/privacy/me/requests', 'POST', form);
        if (!r.error) { setForm({ request_type: 'access', details: '' }); load(); }
        return r;
      },
    });
  };

  const cancelRequest = (r) => confirmAction({
    title: 'Cancel this request?',
    message: `Your "${REQUEST_TYPES[r.request_type]?.label}" request will be closed. You can send a new one later.`,
    confirmLabel: 'Cancel request',
    cancelLabel: 'Keep request',
    tone: 'warning',
    successMessage: 'Your request was cancelled.',
    onConfirm: async () => {
      const res = await send(`/privacy/me/requests/${r.request_id}/cancel`, 'POST');
      if (!res.error) load();
      return res;
    },
  });

  const optionRows = optional ? [
    ...(user.role === 'resident' ? [{
      key: 'share_wellness', icon: IconChartLine,
      text: 'Psychologists you book can see your mood check-ins and assessment results.',
    }] : []),
    ...(user.role === 'resident' ? [{
      key: 'ai_companion', icon: IconRobot,
      text: 'Allow your AI Crisis Companion messages to be processed by an AI service.',
    }] : []),
  ] : [];

  return (
    <Shell>
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold">Privacy Settings</h1>
          <p className="text-sm text-brand-ink/60 mt-1">See and manage how OpenUp uses your personal information.</p>
        </div>
        {loadError && <p className="text-sm text-red-600">{loadError}</p>}

        <Card
          title="Privacy & Consent" icon={IconShieldCheck}
          action={(
            <a href="/privacy-policy" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-brand-primary hover:underline shrink-0">
              Policy <IconExternalLink size={14} />
            </a>
          )}
        >
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 text-sm">
            <div><dt className="text-xs text-brand-ink/50">Status</dt><dd className="font-medium">{consent ? (accepted ? 'Agreed' : consent.status === 'withdrawn' ? 'Withdrawn' : consent.status === 'declined' ? 'Declined' : 'Not yet agreed') : '—'}</dd></div>
            <div><dt className="text-xs text-brand-ink/50">Version you agreed to</dt><dd className="font-medium">{consent?.policy_version || '—'}</dd></div>
            <div><dt className="text-xs text-brand-ink/50">Current version</dt><dd className="font-medium">{consent?.current_version || '—'}</dd></div>
            <div><dt className="text-xs text-brand-ink/50">Agreed on</dt><dd className="font-medium">{fmt(consent?.consented_at)}</dd></div>
          </dl>
          {consent?.required && (
            <p className="text-sm text-amber-900 bg-amber-50 rounded-xl p-3 mt-4">
              You have not agreed to the current Privacy Policy, so most features are locked. Open any page in OpenUp to review and agree.
            </p>
          )}
          {accepted && (
            <button onClick={withdraw} className="mt-5 text-sm font-medium px-4 py-2 rounded-full border border-red-300 text-red-600 hover:bg-red-50">
              Withdraw consent
            </button>
          )}
        </Card>

        {optionRows.length > 0 && (
          <Card title="Optional permissions" icon={IconShieldCheck}>
            <p className="text-sm text-brand-ink/60 mt-1">These are off unless you turn them on. Turning one off only stops that feature.</p>
            <ul className="mt-4 divide-y divide-brand-ink/10">
              {optionRows.map(({ key, icon: Icon, text }) => (
                <li key={key} className="flex items-start gap-3 py-3">
                  <Icon size={20} className="text-brand-primary shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium">{OPTION_NAME[key]}</p>
                    <p className="text-xs text-brand-ink/60 mt-0.5">{text}</p>
                  </div>
                  <Toggle checked={Boolean(optional[key])} onChange={() => toggleOptional(key)} label={OPTION_NAME[key]} disabled={!accepted} />
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card title="Your data" icon={IconDownload}>
          <p className="text-sm text-brand-ink/60 mt-1">Download a copy of the personal information OpenUp holds about you.</p>
          <button onClick={download} className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold px-4 py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">
            <IconDownload size={16} /> Download my data
          </button>
        </Card>

        <Card title="Privacy requests" icon={IconSend}>
          <p className="text-sm text-brand-ink/60 mt-1">Ask to access, correct or delete your data, or raise a privacy concern. An administrator reviews each request.</p>
          <form onSubmit={submitRequest} className="mt-4 space-y-3">
            <label className="block">
              <span className="text-xs font-medium text-brand-ink/60">Request type</span>
              <select
                value={form.request_type} onChange={(e) => setForm({ ...form, request_type: e.target.value })}
                className="mt-1 w-full rounded-xl border border-brand-ink/15 bg-white px-3 py-2.5 text-sm"
              >
                {Object.entries(REQUEST_TYPES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
              </select>
              <span className="block text-xs text-brand-ink/50 mt-1">{REQUEST_TYPES[form.request_type].hint}</span>
            </label>
            <label className="block">
              <span className="text-xs font-medium text-brand-ink/60">Details {form.request_type === 'correction' ? '(required)' : '(optional)'}</span>
              <textarea
                value={form.details} onChange={(e) => setForm({ ...form, details: e.target.value })} rows={3} maxLength={2000}
                className="mt-1 w-full rounded-xl border border-brand-ink/15 bg-white px-3 py-2.5 text-sm"
                placeholder="Do not include passwords or private health details here."
              />
            </label>
            <button type="submit" className="inline-flex items-center gap-1.5 text-sm font-semibold px-4 py-2.5 rounded-full bg-brand-primary text-white hover:bg-brand-primary-dark">
              <IconSend size={16} /> Send request
            </button>
          </form>
          {requests.length > 0 && (
            <ul className="mt-5 divide-y divide-brand-ink/10 border-t border-brand-ink/10">
              {requests.map((r) => (
                <li key={r.request_id} className="py-3 flex flex-wrap items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium">{REQUEST_TYPES[r.request_type]?.label}</p>
                    <p className="text-xs text-brand-ink/50">Sent {fmt(r.created_at)}</p>
                    {r.admin_note && <p className="text-xs text-brand-ink/70 mt-1">Administrator: {r.admin_note}</p>}
                  </div>
                  <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${STATUS_STYLE[r.status]}`}>{STATUS_LABEL[r.status]}</span>
                  {r.status === 'pending' && (
                    <button onClick={() => cancelRequest(r)} className="text-xs font-medium text-brand-ink/60 hover:text-brand-ink underline">Cancel</button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Consent history" icon={IconHistory}>
          {history.length === 0 ? (
            <p className="text-sm text-brand-ink/50 mt-3">No consent decisions recorded yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-brand-ink/10">
              {history.map((h, i) => (
                <li key={`${h.created_at}-${i}`} className="py-2.5 flex flex-wrap justify-between gap-2 text-sm">
                  <span>
                    {ACTION_LABEL[h.action] || h.action}
                    {h.action === 'optional_updated' && h.details?.key && (
                      <span className="text-brand-ink/60"> · {OPTION_NAME[h.details.key]} {h.details.value ? 'on' : 'off'}</span>
                    )}
                    <span className="text-brand-ink/50"> · version {h.policy_version}</span>
                  </span>
                  <span className="text-xs text-brand-ink/50">{fmt(h.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <p className="flex items-start gap-2 text-xs text-brand-ink/50">
          <IconFileText size={14} className="shrink-0 mt-0.5" />
          Changes you make here are recorded with the date and time. You can also file a complaint with the National Privacy Commission.
        </p>
      </div>
    </Shell>
  );
}

export default PrivacySettings;
