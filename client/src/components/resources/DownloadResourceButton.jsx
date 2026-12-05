import { useState } from 'react';
import { IconDownload, IconLoader2, IconEye, IconCheck } from '@tabler/icons-react';
import { API_URL, authHeader } from '../../config';

// Downloads this resource's own file (or the PDF the server builds from its
// text) via GET /resources/:id/download, named after the title. Resources with
// nothing to download show "View only" instead of a dead button.
function DownloadResourceButton({ resource: r, compact = false, className = '' }) {
  const [state, setState] = useState('idle'); // idle | loading | done | error
  const [error, setError] = useState('');
  const d = r?.download;

  if (!r?.has_download || !d) {
    return (
      <span className={`inline-flex items-center gap-1 text-xs text-brand-ink/45 ${className}`} title="No downloadable file has been added yet">
        <IconEye size={14} /> View only
      </span>
    );
  }

  const download = async (e) => {
    e.preventDefault(); e.stopPropagation();
    if (state === 'loading') return;
    setState('loading'); setError('');
    try {
      const res = await fetch(`${API_URL}${d.url}`, { headers: authHeader() });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'The download failed. Please try again.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = d.filename; a.rel = 'noopener';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setState('done');
      setTimeout(() => setState('idle'), 2500);
    } catch (err) {
      setError(err.message === 'Failed to fetch' ? 'Could not reach the server. Check your connection and try again.' : err.message);
      setState('error');
    }
  };

  const label = state === 'loading' ? 'Preparing…' : state === 'done' ? 'Downloaded' : compact ? d.format : `Download ${d.format}`;
  return (
    <span className={`relative z-10 inline-flex flex-col ${className}`}>
      <button
        type="button" onClick={download} disabled={state === 'loading'}
        aria-label={`Download "${r.title}" (${d.format})`} title={`Download ${d.filename}`}
        className={compact
          ? 'inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full border border-brand-ink/15 bg-brand-surface hover:border-brand-primary/50 hover:bg-brand-primary/5 disabled:opacity-60'
          : 'inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-full border border-brand-ink/15 hover:border-brand-primary/50 hover:bg-brand-primary/5 transition-colors disabled:opacity-60'}
      >
        {state === 'loading' ? <IconLoader2 size={compact ? 13 : 16} className="animate-spin" /> : state === 'done' ? <IconCheck size={compact ? 13 : 16} /> : <IconDownload size={compact ? 13 : 16} />}
        {label}
      </button>
      {state === 'error' && <span role="alert" className="text-[11px] text-red-600 mt-1 max-w-56">{error}</span>}
    </span>
  );
}

export default DownloadResourceButton;
