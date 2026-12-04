// Renders the Privacy Policy text the administrator publishes. The text uses a
// tiny, safe subset of Markdown: "## " starts a section, "- " a bullet, and
// anything else is a paragraph. It is rendered as plain text, never as HTML.
function parse(content) {
  const sections = [];
  let current = null;
  let list = null;
  const ensure = () => {
    if (!current) { current = { title: null, blocks: [] }; sections.push(current); }
  };
  for (const raw of String(content || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) { list = null; continue; }
    if (line.startsWith('## ')) {
      current = { title: line.slice(3).trim(), blocks: [] };
      sections.push(current);
      list = null;
    } else if (line.startsWith('- ')) {
      ensure();
      if (!list) { list = { type: 'list', items: [] }; current.blocks.push(list); }
      list.items.push(line.slice(2).trim());
    } else {
      ensure();
      list = null;
      current.blocks.push({ type: 'p', text: line });
    }
  }
  return sections;
}

function PolicyContent({ content, size = 'md' }) {
  const heading = size === 'lg'
    ? 'font-display text-xl font-semibold text-brand-ink'
    : 'font-semibold text-brand-ink text-base sm:text-lg';
  const text = size === 'lg' ? 'text-sm text-brand-ink/75' : 'text-sm sm:text-[15px] text-brand-ink/65';
  return (
    <div className={size === 'lg' ? 'space-y-8' : 'space-y-6'}>
      {parse(content).map((sec, i) => (
        <section key={`${sec.title}-${i}`}>
          {sec.title && <h3 className={heading}>{sec.title}</h3>}
          {sec.blocks.map((b, j) => (b.type === 'p' ? (
            <p key={j} className={`${text} mt-2 leading-relaxed`}>{b.text}</p>
          ) : (
            <ul key={j} className="mt-2 space-y-1.5">
              {b.items.map((item, k) => (
                <li key={k} className={`flex gap-2 ${text} leading-relaxed`}>
                  <span className="mt-2.5 w-1 h-1 rounded-full bg-brand-primary/70 shrink-0" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          )))}
        </section>
      ))}
    </div>
  );
}

export default PolicyContent;
