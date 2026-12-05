import { Link } from 'react-router-dom';
import { IconInfoCircle } from '@tabler/icons-react';

// Renders the small Markdown subset used by resource articles (## headings,
// paragraphs, - bullets, 1. steps, > notes, **bold**, *italic*, [links](...))
// as React elements. No raw HTML is ever injected.
function inline(text, keyBase = 'i') {
  const out = [];
  const re = /\*\*(.+?)\*\*|\*(.+?)\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0; let m; let n = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${keyBase}-${n++}`;
    if (m[1]) out.push(<strong key={k} className="font-semibold text-brand-ink">{m[1]}</strong>);
    else if (m[2]) out.push(<em key={k}>{m[2]}</em>);
    else {
      const [label, href] = [m[3], m[4]];
      if (href.startsWith('/')) out.push(<Link key={k} to={href} className="text-brand-primary font-medium underline underline-offset-2 hover:text-brand-primary-dark">{label}</Link>);
      else if (/^https?:\/\//.test(href)) out.push(<a key={k} href={href} target="_blank" rel="noopener noreferrer" className="text-brand-primary font-medium underline underline-offset-2 hover:text-brand-primary-dark">{label}</a>);
      else out.push(label);
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function parse(src) {
  const blocks = [];
  const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
  let para = [];
  const flush = () => { if (para.length) { blocks.push({ t: 'p', text: para.join(' ') }); para = []; } };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    let m;
    if ((m = line.match(/^#{2,3}\s+(.*)/))) { flush(); blocks.push({ t: 'h', text: m[1] }); continue; }
    if ((m = line.match(/^[-*•]\s+(.*)/))) {
      flush();
      const prev = blocks[blocks.length - 1];
      if (prev?.t === 'ul') prev.items.push(m[1]); else blocks.push({ t: 'ul', items: [m[1]] });
      continue;
    }
    if ((m = line.match(/^\d+[.)]\s+(.*)/))) {
      flush();
      const prev = blocks[blocks.length - 1];
      if (prev?.t === 'ol') prev.items.push(m[1]); else blocks.push({ t: 'ol', items: [m[1]] });
      continue;
    }
    if ((m = line.match(/^>\s?(.*)/))) {
      flush();
      const prev = blocks[blocks.length - 1];
      if (prev?.t === 'note') prev.text += ` ${m[1]}`; else blocks.push({ t: 'note', text: m[1] });
      continue;
    }
    para.push(line);
  }
  flush();
  return blocks;
}

function RichText({ text, accent = '#2F5D50' }) {
  const blocks = parse(text);
  return (
    <div className="text-[15px] leading-7 text-brand-ink/80 space-y-4">
      {blocks.map((b, i) => {
        if (b.t === 'h') return <h2 key={i} className="font-display text-xl font-semibold text-brand-ink pt-3">{inline(b.text, `h${i}`)}</h2>;
        if (b.t === 'ul') {
          return (
            <ul key={i} className="space-y-2">
              {b.items.map((it, j) => (
                <li key={j} className="flex gap-3">
                  <span className="mt-[11px] w-1.5 h-1.5 rounded-full shrink-0" style={{ background: accent }} />
                  <span>{inline(it, `u${i}-${j}`)}</span>
                </li>
              ))}
            </ul>
          );
        }
        if (b.t === 'ol') {
          return (
            <ol key={i} className="space-y-2.5">
              {b.items.map((it, j) => (
                <li key={j} className="flex gap-3">
                  <span className="mt-0.5 w-6 h-6 rounded-full text-xs font-semibold flex items-center justify-center shrink-0 text-white" style={{ background: accent }}>{j + 1}</span>
                  <span>{inline(it, `o${i}-${j}`)}</span>
                </li>
              ))}
            </ol>
          );
        }
        if (b.t === 'note') {
          return (
            <div key={i} className="flex gap-3 rounded-2xl bg-brand-bg border border-brand-ink/10 px-4 py-3 text-sm leading-6 text-brand-ink/70">
              <IconInfoCircle size={18} className="shrink-0 mt-0.5 text-brand-primary" />
              <p>{inline(b.text, `n${i}`)}</p>
            </div>
          );
        }
        return <p key={i}>{inline(b.text, `p${i}`)}</p>;
      })}
    </div>
  );
}

export default RichText;
