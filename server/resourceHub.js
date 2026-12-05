// Wellness Resource Hub: published resources (articles, guides, audio, video,
// activities, links), residents' saved resources, and the verified support
// directory. Replaces the old /resources routes at the same paths, so the
// original resources and their storage files keep working unchanged.

const CATEGORIES = [
  'Self-Care & Wellness', 'Coping Skills', 'Understanding Mental Health', 'Stories of Hope',
  'For Family & Friends', 'Find Mental Health Support', 'Community & Activities', 'Videos & Audio',
];
const TYPES = ['article', 'guide', 'pdf', 'audio', 'video', 'activity', 'story', 'link'];
const ACTIVITIES = ['breathing-478', 'grounding-54321'];
const DIR_CATEGORIES = ['crisis_hotline', 'hospital', 'clinic', 'online', 'government_service', 'organization'];
const DIR_CLASSES = ['government', 'private', 'non_profit', 'foundation'];
const DIR_MODES = ['face_to_face', 'online', 'hybrid', 'phone'];
const MIGRATION_NOTE = 'This feature needs the db/wellness_resource_hub.sql migration.';

const isMissingSchema = (error) => /does not exist|schema cache|Could not find/i.test(error?.message || '');
const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 70) || 'resource';
const words = (s) => String(s || '').split(/\s+/).filter(Boolean).length;

// Links an admin types in must be a real web link or an in-app path, never javascript: etc.
const cleanLink = (v) => {
  const s = String(v || '').trim();
  if (!s) return null;
  if (/^\/[a-z0-9\-/]*$/i.test(s)) return s;
  try {
    const u = new URL(s);
    return ['http:', 'https:'].includes(u.protocol) ? u.toString() : undefined;
  } catch { return undefined; }
};
// Only YouTube embeds (privacy-enhanced host). A watch/share link is converted.
const toEmbed = (v) => {
  const s = String(v || '').trim();
  if (!s) return null;
  const m = s.match(/(?:youtube(?:-nocookie)?\.com\/(?:embed\/|watch\?v=)|youtu\.be\/)([\w-]{11})/);
  return m ? `https://www.youtube-nocookie.com/embed/${m[1]}` : undefined;
};
const toArray = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean).slice(0, 20);

// ---------------- Downloads ----------------
const PDFDocument = require('pdfkit');
const EXT_TYPE = { pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', mp3: 'audio/mpeg', m4a: 'audio/mp4', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', epub: 'application/epub+zip' };
const fileSlug = (t) => (String(t || 'resource').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'resource');
const extOf = (p) => (String(p || '').match(/\.([a-z0-9]{1,5})$/i)?.[1] || '').toLowerCase();
function downloadInfo(r) {
  if (r.file_path) {
    const ext = extOf(r.file_path) || 'file';
    return { source: 'file', format: ext.toUpperCase(), filename: `${fileSlug(r.title)}.${ext}`, url: `/resources/${r.resource_id}/download` };
  }
  if (r.body && String(r.body).trim()) return { source: 'generated', format: 'PDF', filename: `${fileSlug(r.title)}.pdf`, url: `/resources/${r.resource_id}/download` };
  return null;
}
// A clean A4 PDF of one resource: title, short description, its text (headings,
// lists, paragraphs), the source and a link back to it.
function resourcePdf(r) {
  const doc = new PDFDocument({ size: 'A4', margins: { top: 56, bottom: 56, left: 60, right: 60 }, info: { Title: r.title, Author: r.author || 'OpenUp', Subject: r.description || '', Creator: 'OpenUp' } });
  const ink = '#1c2420'; const muted = '#5b6660'; const brand = '#2f5d50';
  doc.fillColor(brand).fontSize(10).font('Helvetica-Bold').text('OpenUp · Wellness Resource', { characterSpacing: 0.5 });
  doc.moveDown(0.6);
  doc.fillColor(ink).font('Helvetica-Bold').fontSize(22).text(r.title || 'Resource');
  if (r.description) { doc.moveDown(0.4); doc.fillColor(muted).font('Helvetica').fontSize(12).text(r.description); }
  const meta = [r.category, r.author ? `By ${r.author}` : null, r.source_name ? `Source: ${r.source_name}` : null].filter(Boolean).join('  ·  ');
  if (meta) { doc.moveDown(0.4); doc.fontSize(9.5).fillColor(muted).text(meta); }
  doc.moveDown(0.8).strokeColor('#d9e2dc').lineWidth(1).moveTo(doc.x, doc.y).lineTo(doc.page.width - 60, doc.y).stroke().moveDown(0.8);
  const clean = (s) => s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/(^|\s)[*_](\S.*?)[*_](?=\s|$)/g, '$1$2').replace(/\[(.+?)\]\((\/[^)]*)\)/g, '$1').replace(/\[(.+?)\]\((.+?)\)/g, '$1 ($2)').replace(/`/g, '');
  for (const block of String(r.body || '').replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n').filter((l) => l.trim());
    if (!lines.length) continue;
    const h = /^(#{1,6})\s+(.*)$/.exec(lines[0]);
    if (h && lines.length === 1) {
      doc.moveDown(0.3).fillColor(ink).font('Helvetica-Bold').fontSize(h[1].length <= 2 ? 15 : 13).text(clean(h[2])).moveDown(0.3);
      continue;
    }
    for (const raw of lines) {
      const line = raw.trim();
      const hh = /^(#{1,6})\s+(.*)$/.exec(line);
      const num = /^(\d+)[.)]\s+(.*)$/.exec(line);
      const bul = /^[-*•]\s+(.*)$/.exec(line);
      if (hh) doc.moveDown(0.3).fillColor(ink).font('Helvetica-Bold').fontSize(13).text(clean(hh[2])).moveDown(0.2);
      else if (num) doc.fillColor(ink).font('Helvetica').fontSize(11.5).text(`${num[1]}.  ${clean(num[2])}`, { indent: 10, paragraphGap: 3, lineGap: 2 });
      else if (bul) doc.fillColor(ink).font('Helvetica').fontSize(11.5).text(`•  ${clean(bul[1])}`, { indent: 10, paragraphGap: 3, lineGap: 2 });
      else if (/^>\s?/.test(line)) doc.fillColor(muted).font('Helvetica-Oblique').fontSize(11.5).text(clean(line.replace(/^>\s?/, '')), { indent: 14, lineGap: 2 });
      else doc.fillColor(ink).font('Helvetica').fontSize(11.5).text(clean(line), { lineGap: 2.5 });
    }
    doc.moveDown(0.6);
  }
  const link = r.external_url || r.source_url;
  if (link) { doc.moveDown(0.4).fillColor(brand).font('Helvetica').fontSize(10.5).text(`More: ${link}`, { link, underline: true }); }
  doc.moveDown(1.2).fillColor(muted).font('Helvetica').fontSize(8.5)
    .text('This resource is for general wellness information and does not replace professional counseling. In an emergency call 911 or the NCMH Crisis Hotline 1553.', { align: 'left' })
    .text(`Downloaded from OpenUp on ${new Date().toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'long' })}.`);
  return doc;
}

function createResourceHub({ supabase, app, requireAuth, requireRole, upload, requireVerifiedPsychologist, notify = async () => ({}) }) {
  const fileUrl = (p) => (p ? supabase.storage.from('resources').getPublicUrl(p).data.publicUrl : null);
  // Residents see that an article was written by a psychologist and reviewed,
  // never the internal review notes.
  const present = (r, { withBody = false, internal = false } = {}) => {
    const out = {
      ...r,
      reviewed_contribution: !!r.submitted_by && r.review_status === 'approved',
      file_url: fileUrl(r.file_path),
      // Every resource with an uploaded file or written content can be
      // downloaded (GET /resources/:id/download): the file itself, or a PDF
      // built from this resource's own text. Otherwise it is view-only.
      has_download: !!(r.file_path || (r.body && String(r.body).trim())),
      download: downloadInfo(r),
      resource_type: r.resource_type || 'article',
      reading_minutes: r.reading_minutes ?? (r.body ? Math.max(1, Math.round(words(r.body) / 200)) : null),
      tags: r.tags || [],
    };
    if (!withBody) delete out.body;
    if (!internal) for (const k of ['review_note', 'reviewed_by', 'submitted_by', 'review_status', 'submitted_at', 'reviewed_at']) delete out[k];
    return out;
  };
  const byKey = (q, key) => (/^\d+$/.test(String(key)) ? q.eq('resource_id', Number(key)) : q.eq('slug', String(key)));
  const order = (q) => q.order('sort_order', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false });

  async function published() {
    let res = await order(supabase.from('Resource').select('*').eq('is_published', true));
    if (res.error && isMissingSchema(res.error)) {
      res = await supabase.from('Resource').select('*').eq('is_published', true).order('created_at', { ascending: false });
    }
    return res;
  }

  // ---------------- Resident-facing ----------------

  // GET /resources?search=&category= -- published only. Search covers title,
  // description, category, tags and the article text.
  app.get('/resources', async (req, res) => {
    const { data, error } = await published();
    if (error) return res.status(500).json({ error: error.message });
    const needle = String(req.query.search || '').toLowerCase().trim();
    const category = String(req.query.category || '').trim();
    const rows = data.filter((r) => {
      if (category && r.category !== category) return false;
      if (!needle) return true;
      return [r.title, r.description, r.category, (r.tags || []).join(' '), r.body, r.source_name]
        .join(' ').toLowerCase().includes(needle);
    });
    res.json(rows.map((r) => present(r)));
  });

  // GET /resources/item/:key -- one published resource (slug or id), with its text.
  app.get('/resources/item/:key', async (req, res) => {
    const { data, error } = await byKey(supabase.from('Resource').select('*').eq('is_published', true), req.params.key).maybeSingle();
    if (error && !isMissingSchema(error)) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: 'This resource is not available.' });
    res.json(present(data, { withBody: true }));
  });

  // GET /support-directory -- verified, published services.
  // GET /resources/:id/download -- the resource's own file (uploaded by an
  // admin) or, when it has none, a PDF of its own text. Published resources
  // only (admins may download drafts). The link stays the same when an admin
  // replaces the file.
  app.get('/resources/:id/download', async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ error: 'Invalid resource' });
    const { data: r, error } = await supabase.from('Resource').select('*').eq('resource_id', Number(req.params.id)).maybeSingle();
    if (error) return res.status(500).json({ error: 'Could not prepare the download. Please try again.' });
    let isAdmin = false;
    const h = req.headers.authorization || '';
    if (h.startsWith('Bearer ')) { try { isAdmin = require('jsonwebtoken').verify(h.slice(7), process.env.JWT_SECRET).role === 'admin'; } catch { /* guest */ } }
    if (!r || (!r.is_published && !isAdmin)) return res.status(404).json({ error: 'Resource not found' });
    const info = downloadInfo(r);
    if (!info) return res.status(404).json({ error: 'This resource is available for viewing only. No downloadable file has been added yet.' });
    res.setHeader('Content-Disposition', `attachment; filename="${info.filename}"; filename*=UTF-8''${encodeURIComponent(info.filename)}`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    if (info.source === 'file') {
      const { data: blob, error: dlError } = await supabase.storage.from('resources').download(r.file_path);
      if (dlError || !blob) return res.status(502).json({ error: 'The file could not be retrieved right now. Please try again later.' });
      const buf = Buffer.from(await blob.arrayBuffer());
      res.setHeader('Content-Type', EXT_TYPE[extOf(r.file_path)] || blob.type || 'application/octet-stream');
      res.setHeader('Content-Length', buf.length);
      return res.end(buf);
    }
    res.setHeader('Content-Type', 'application/pdf');
    const doc = resourcePdf(r);
    doc.pipe(res);
    doc.end();
    return undefined;
  });

  app.get('/support-directory', async (req, res) => {
    const { data, error } = await supabase.from('Support_Directory').select('*').eq('is_published', true).order('name');
    if (error) return res.status(isMissingSchema(error) ? 503 : 500).json({ error: isMissingSchema(error) ? MIGRATION_NOTE : error.message });
    res.json(data);
  });

  // Saved resources: always scoped to the signed-in account.
  app.get('/resources/bookmarks', requireAuth, async (req, res) => {
    const { data, error } = await supabase.from('Resource_Bookmark')
      .select('resource_id, created_at, Resource(*)').eq('user_id', req.user.user_id).order('created_at', { ascending: false });
    if (error) return res.status(isMissingSchema(error) ? 503 : 500).json({ error: isMissingSchema(error) ? MIGRATION_NOTE : error.message });
    res.json(data.filter((b) => b.Resource?.is_published).map((b) => ({ ...present(b.Resource), saved_at: b.created_at })));
  });

  app.post('/resources/:id/bookmark', requireAuth, async (req, res) => {
    const id = Number(req.params.id);
    const { data: r } = await supabase.from('Resource').select('resource_id').eq('resource_id', id).eq('is_published', true).maybeSingle();
    if (!r) return res.status(404).json({ error: 'This resource is not available.' });
    const { error } = await supabase.from('Resource_Bookmark').upsert([{ user_id: req.user.user_id, resource_id: id }], { onConflict: 'user_id,resource_id', ignoreDuplicates: true });
    if (error) return res.status(isMissingSchema(error) ? 503 : 500).json({ error: isMissingSchema(error) ? MIGRATION_NOTE : error.message });
    res.status(201).json({ saved: true, resource_id: id });
  });

  app.delete('/resources/:id/bookmark', requireAuth, async (req, res) => {
    const { error } = await supabase.from('Resource_Bookmark').delete().eq('user_id', req.user.user_id).eq('resource_id', Number(req.params.id));
    if (error) return res.status(isMissingSchema(error) ? 503 : 500).json({ error: isMissingSchema(error) ? MIGRATION_NOTE : error.message });
    res.json({ saved: false, resource_id: Number(req.params.id) });
  });

  // ---------------- Admin: resources ----------------

  // Validates and normalizes the editable fields. Returns { updates } or { error }.
  function readFields(body, { partial }) {
    const u = {};
    const has = (k) => body[k] !== undefined;
    if (has('title')) { u.title = String(body.title).trim().slice(0, 200); if (!u.title) return { error: 'Title is required.' }; }
    if (has('description')) u.description = String(body.description || '').trim().slice(0, 500) || null;
    if (has('category')) {
      u.category = String(body.category || '').trim() || null;
      if (u.category && !CATEGORIES.includes(u.category)) return { error: 'Choose one of the Wellness Resources categories.' };
    }
    if (has('resource_type')) { if (!TYPES.includes(body.resource_type)) return { error: 'Unknown resource type.' }; u.resource_type = body.resource_type; }
    if (has('body')) u.body = String(body.body || '').slice(0, 40000) || null;
    for (const k of ['external_url', 'source_url', 'image_url']) {
      if (has(k)) { const v = cleanLink(body[k]); if (v === undefined) return { error: `${k.replace('_', ' ')} must be a full web link (https://...) or an in-app path.` }; u[k] = v; }
    }
    if (has('embed_url')) { const v = toEmbed(body.embed_url); if (v === undefined) return { error: 'Video embeds must be a YouTube link.' }; u.embed_url = v; }
    if (has('activity_key')) { const v = String(body.activity_key || '').trim() || null; if (v && !ACTIVITIES.includes(v)) return { error: 'Unknown guided activity.' }; u.activity_key = v; }
    for (const k of ['author', 'source_name']) if (has(k)) u[k] = String(body[k] || '').trim().slice(0, 200) || null;
    if (has('published_on')) u.published_on = /^\d{4}-\d{2}-\d{2}$/.test(String(body.published_on)) ? body.published_on : null;
    if (has('reading_minutes')) { const n = parseInt(body.reading_minutes, 10); u.reading_minutes = Number.isFinite(n) && n > 0 && n < 240 ? n : null; }
    if (has('sort_order')) { const n = parseInt(body.sort_order, 10); u.sort_order = Number.isFinite(n) ? n : 100; }
    if (has('tags')) u.tags = toArray(body.tags).map((t) => t.toLowerCase().slice(0, 40));
    if (has('is_published')) u.is_published = body.is_published === true || body.is_published === 'true';
    if (!partial && !u.title) return { error: 'Title is required.' };
    return { updates: u };
  }

  async function uniqueSlug(title) {
    const base = slugify(title);
    const { data } = await supabase.from('Resource').select('slug').like('slug', `${base}%`);
    const taken = new Set((data || []).map((r) => r.slug));
    let s = base; let i = 2;
    while (taken.has(s)) s = `${base}-${i++}`;
    return s;
  }

  async function storeFile(file) {
    const filePath = `${Date.now()}-${file.originalname.replace(/[^a-zA-Z0-9.\-_]/g, '_')}`;
    const { error } = await supabase.storage.from('resources').upload(filePath, file.buffer, { contentType: file.mimetype });
    return error ? { error } : { filePath };
  }

  app.get('/admin/resources', requireAuth, requireRole('admin'), async (req, res) => {
    let r = await order(supabase.from('Resource').select('*'));
    if (r.error && isMissingSchema(r.error)) r = await supabase.from('Resource').select('*').order('created_at', { ascending: false });
    if (r.error) return res.status(500).json({ error: r.error.message });
    // A psychologist's unsubmitted draft is still private to them.
    const rows = r.data.filter((x) => !(x.submitted_by && x.review_status === 'draft'));
    const names = await authorNames(rows.map((x) => x.submitted_by));
    res.json(rows.map((x) => ({ ...present(x, { withBody: true, internal: true }), submitted_by_name: names.get(x.submitted_by) || null })));
  });

  // POST /admin/resources -- multipart (optional file) + fields. New resources
  // start as drafts so publishing stays a separate, deliberate step.
  app.post('/admin/resources', requireAuth, requireRole('admin'), upload.single('file'), async (req, res) => {
    const { updates, error: fieldError } = readFields(req.body, { partial: false });
    if (fieldError) return res.status(400).json({ error: fieldError });
    if (!req.file && !updates.body && !updates.external_url && !updates.embed_url && !updates.activity_key) {
      return res.status(400).json({ error: 'Add some content: article text, a file, a link, a video or a guided activity.' });
    }
    let filePath = null;
    if (req.file) {
      const stored = await storeFile(req.file);
      if (stored.error) return res.status(500).json({ error: stored.error.message });
      filePath = stored.filePath;
    }
    const row = { resource_type: 'article', ...updates, file_path: filePath, is_published: false, slug: await uniqueSlug(updates.title) };
    let { data, error } = await supabase.from('Resource').insert([row]).select().single();
    if (error && isMissingSchema(error)) {
      // Before the migration: only the original columns exist.
      ({ data, error } = await supabase.from('Resource').insert([{ title: row.title, description: row.description || null, category: row.category || null, file_path: filePath, is_published: false }]).select().single());
    }
    if (error) return res.status(500).json({ error: error.message });
    res.status(201).json(present(data, { withBody: true, internal: true }));
  });

  app.patch('/admin/resources/:id', requireAuth, requireRole('admin'), async (req, res) => {
    const { updates, error: fieldError } = readFields(req.body || {}, { partial: true });
    if (fieldError) return res.status(400).json({ error: fieldError });
    if (Object.keys(updates).length === 0) return res.status(400).json({ error: 'Nothing to update' });
    if (updates.is_published === true) {
      // A psychologist's submission goes live only through Approve (which notifies them).
      const { data: cur } = await supabase.from('Resource').select('submitted_by, review_status').eq('resource_id', req.params.id).maybeSingle();
      if (cur?.submitted_by && cur.review_status !== 'approved') return res.status(409).json({ error: 'This article was submitted by a psychologist. Use Approve & Publish.' });
    }
    let { data, error } = await supabase.from('Resource').update({ ...updates, updated_at: new Date().toISOString() }).eq('resource_id', req.params.id).select();
    if (error && isMissingSchema(error)) ({ data, error } = await supabase.from('Resource').update(updates).eq('resource_id', req.params.id).select());
    if (error) return res.status(500).json({ error: error.message });
    if (!data || data.length === 0) return res.status(404).json({ error: 'Resource not found' });
    res.json(present(data[0], { withBody: true, internal: true }));
  });

  // Replace (or add) a resource's downloadable file. The old file is removed
  // only after the new one is saved.
  app.post('/admin/resources/:id/file', requireAuth, requireRole('admin'), upload.single('file'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Choose a file to upload.' });
    const { data: existing } = await supabase.from('Resource').select('file_path').eq('resource_id', req.params.id).maybeSingle();
    if (!existing) return res.status(404).json({ error: 'Resource not found' });
    const stored = await storeFile(req.file);
    if (stored.error) return res.status(500).json({ error: stored.error.message });
    const { data, error } = await supabase.from('Resource').update({ file_path: stored.filePath }).eq('resource_id', req.params.id).select().single();
    if (error) return res.status(500).json({ error: error.message });
    if (existing.file_path) { try { await supabase.storage.from('resources').remove([existing.file_path]); } catch { /* best effort */ } }
    res.json(present(data, { withBody: true, internal: true }));
  });

  app.delete('/admin/resources/:id', requireAuth, requireRole('admin'), async (req, res) => {
    const { data: existing, error: findError } = await supabase.from('Resource').select('file_path').eq('resource_id', req.params.id).single();
    if (findError || !existing) return res.status(404).json({ error: 'Resource not found' });
    const { error } = await supabase.from('Resource').delete().eq('resource_id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    if (existing.file_path) { try { await supabase.storage.from('resources').remove([existing.file_path]); } catch { /* row is gone either way */ } }
    res.json({ deleted: true });
  });

  // ---------------- Psychologist contributions + admin review ----------------
  // Verified psychologists write articles; nothing reaches residents until an
  // admin approves it. Statuses: draft -> pending -> approved (published) or
  // changes_requested (back to the author with a note) -> pending again.

  async function authorNames(ids) {
    const uniq = [...new Set(ids.filter(Boolean))];
    if (!uniq.length) return new Map();
    const { data } = await supabase.from('User').select('user_id, name').in('user_id', uniq);
    return new Map((data || []).map((u) => [u.user_id, u.name]));
  }
  async function notifyAdmins(title, body, link) {
    const { data: admins } = await supabase.from('User').select('user_id').eq('role', 'admin');
    if (admins?.length) await notify(admins.map((a) => ({ user_id: a.user_id, type: 'system', title, body, link, topic: 'requests', category: 'action_required', read: false })));
  }

  const PSYCH_KEYS = ['title', 'description', 'category', 'resource_type', 'body', 'embed_url', 'source_name', 'source_url', 'tags', 'reading_minutes'];
  const PSYCH_TYPES = ['article', 'guide', 'activity', 'video', 'story'];
  const EDITABLE = ['draft', 'changes_requested'];
  function readPsychFields(body, opts) {
    const picked = Object.fromEntries(PSYCH_KEYS.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
    if (picked.resource_type !== undefined && !PSYCH_TYPES.includes(picked.resource_type)) return { error: 'Choose article, guide, activity, video or story.' };
    return readFields(picked, opts);
  }
  const psychOnly = [requireAuth, requireRole('psychologist')];
  const verified = requireVerifiedPsychologist ? [requireVerifiedPsychologist] : [];
  const schemaErr = (res, error) => res.status(isMissingSchema(error) ? 503 : 500).json({ error: isMissingSchema(error) ? MIGRATION_NOTE : error.message });

  async function ownArticle(req, res) {
    const { data, error } = await supabase.from('Resource').select('*').eq('resource_id', req.params.id).eq('submitted_by', req.user.user_id).maybeSingle();
    if (error) { schemaErr(res, error); return null; }
    if (!data) { res.status(404).json({ error: 'Article not found' }); return null; }
    return data;
  }

  app.get('/psychologist/resources', ...psychOnly, async (req, res) => {
    const { data, error } = await supabase.from('Resource').select('*').eq('submitted_by', req.user.user_id).order('updated_at', { ascending: false });
    if (error) return schemaErr(res, error);
    res.json(data.map((x) => present(x, { withBody: true, internal: true })));
  });

  app.post('/psychologist/resources', ...psychOnly, ...verified, async (req, res) => {
    const { updates, error: e } = readPsychFields(req.body || {}, { partial: false });
    if (e) return res.status(400).json({ error: e });
    const row = {
      resource_type: 'article', category: CATEGORIES[0], ...updates,
      slug: await uniqueSlug(updates.title), is_published: false, submitted_by: req.user.user_id, review_status: 'draft',
    };
    const { data, error } = await supabase.from('Resource').insert([row]).select().single();
    if (error) return schemaErr(res, error);
    res.status(201).json(present(data, { withBody: true, internal: true }));
  });

  app.patch('/psychologist/resources/:id', ...psychOnly, ...verified, async (req, res) => {
    const cur = await ownArticle(req, res); if (!cur) return undefined;
    if (!EDITABLE.includes(cur.review_status)) {
      return res.status(409).json({ error: cur.review_status === 'pending' ? 'This article is being reviewed. Withdraw it first to make changes.' : 'Published articles can only be changed by an admin.' });
    }
    const { updates, error: e } = readPsychFields(req.body || {}, { partial: true });
    if (e) return res.status(400).json({ error: e });
    if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });
    const { data, error } = await supabase.from('Resource').update({ ...updates, updated_at: new Date().toISOString() }).eq('resource_id', cur.resource_id).select().single();
    if (error) return schemaErr(res, error);
    res.json(present(data, { withBody: true, internal: true }));
  });

  // Submit for review: the author confirms it is their own work (or properly
  // credited) and their name and title become the byline.
  app.post('/psychologist/resources/:id/submit', ...psychOnly, ...verified, async (req, res) => {
    const cur = await ownArticle(req, res); if (!cur) return undefined;
    if (!EDITABLE.includes(cur.review_status)) return res.status(409).json({ error: 'This article was already submitted.' });
    if (req.body?.attest !== true) return res.status(400).json({ error: 'Please confirm the article is your own work or properly credited.' });
    if (!cur.title || !cur.category || !cur.description) return res.status(400).json({ error: 'Add a title, category and short description first.' });
    if (words(cur.body) < 80 && !cur.embed_url) return res.status(400).json({ error: 'The article needs at least about 80 words before it can be reviewed.' });
    const { data: me } = await supabase.from('User').select('name').eq('user_id', req.user.user_id).single();
    const { data: p } = await supabase.from('Psychologist').select('professional_title').eq('user_id', req.user.user_id).maybeSingle();
    const author = [me?.name, p?.professional_title || 'Licensed Psychologist'].filter(Boolean).join(', ');
    const { data, error } = await supabase.from('Resource').update({
      review_status: 'pending', submitted_at: new Date().toISOString(), author, source_name: cur.source_name || 'OpenUp', updated_at: new Date().toISOString(),
    }).eq('resource_id', cur.resource_id).select().single();
    if (error) return schemaErr(res, error);
    await notifyAdmins('New article awaiting review', `${me?.name || 'A psychologist'} submitted "${cur.title}" for Wellness Resources.`, '/admin/resources?review=1');
    res.json(present(data, { withBody: true, internal: true }));
  });

  app.post('/psychologist/resources/:id/withdraw', ...psychOnly, async (req, res) => {
    const cur = await ownArticle(req, res); if (!cur) return undefined;
    if (cur.review_status !== 'pending') return res.status(409).json({ error: 'Only an article under review can be withdrawn.' });
    const { data, error } = await supabase.from('Resource').update({ review_status: 'draft', updated_at: new Date().toISOString() }).eq('resource_id', cur.resource_id).select().single();
    if (error) return schemaErr(res, error);
    res.json(present(data, { withBody: true, internal: true }));
  });

  app.delete('/psychologist/resources/:id', ...psychOnly, async (req, res) => {
    const cur = await ownArticle(req, res); if (!cur) return undefined;
    if (!EDITABLE.includes(cur.review_status)) return res.status(409).json({ error: cur.review_status === 'pending' ? 'Withdraw the article before deleting it.' : 'Published articles can only be removed by an admin.' });
    const { error } = await supabase.from('Resource').delete().eq('resource_id', cur.resource_id);
    if (error) return schemaErr(res, error);
    res.json({ deleted: true });
  });

  async function pendingArticle(req, res) {
    const { data } = await supabase.from('Resource').select('*').eq('resource_id', req.params.id).maybeSingle();
    if (!data) { res.status(404).json({ error: 'Resource not found' }); return null; }
    if (!data.submitted_by || data.review_status !== 'pending') { res.status(409).json({ error: 'This article is not awaiting review.' }); return null; }
    return data;
  }

  app.post('/admin/resources/:id/approve', requireAuth, requireRole('admin'), async (req, res) => {
    const cur = await pendingArticle(req, res); if (!cur) return undefined;
    const now = new Date().toISOString();
    const { data, error } = await supabase.from('Resource').update({
      review_status: 'approved', is_published: true, reviewed_by: req.user.user_id, reviewed_at: now, review_note: null, published_on: now.slice(0, 10), updated_at: now,
    }).eq('resource_id', cur.resource_id).select().single();
    if (error) return schemaErr(res, error);
    await notify([{ user_id: cur.submitted_by, type: 'system', title: 'Your article was approved and published', body: `"${cur.title}" is now live in Wellness Resources.`, link: '/psychologist/resources', topic: 'resources', category: 'success', read: false }]);
    res.json(present(data, { withBody: true, internal: true }));
  });

  app.post('/admin/resources/:id/request-changes', requireAuth, requireRole('admin'), async (req, res) => {
    const note = String(req.body?.note || '').trim().slice(0, 2000);
    if (note.length < 5) return res.status(400).json({ error: 'Tell the author what to change.' });
    const cur = await pendingArticle(req, res); if (!cur) return undefined;
    const now = new Date().toISOString();
    const { data, error } = await supabase.from('Resource').update({
      review_status: 'changes_requested', is_published: false, reviewed_by: req.user.user_id, reviewed_at: now, review_note: note, updated_at: now,
    }).eq('resource_id', cur.resource_id).select().single();
    if (error) return schemaErr(res, error);
    await notify([{ user_id: cur.submitted_by, type: 'system', title: 'Changes requested on your article', body: `An admin reviewed "${cur.title}": ${note.slice(0, 160)}`, link: '/psychologist/resources', topic: 'resources', category: 'action_required', read: false }]);
    res.json(present(data, { withBody: true, internal: true }));
  });

  // ---------------- Admin: support directory ----------------

  function readProvider(body, { partial }) {
    const u = {};
    const has = (k) => body[k] !== undefined;
    if (has('name')) { u.name = String(body.name).trim().slice(0, 200); if (!u.name) return { error: 'Name is required.' }; }
    if (has('categories')) { u.categories = toArray(body.categories).filter((c) => DIR_CATEGORIES.includes(c)); if (!u.categories.length) return { error: 'Choose at least one type of service.' }; }
    if (has('classification')) { if (!DIR_CLASSES.includes(body.classification)) return { error: 'Choose government, private, non-profit or foundation.' }; u.classification = body.classification; }
    if (has('mode')) { if (!DIR_MODES.includes(body.mode)) return { error: 'Choose how the service is delivered.' }; u.mode = body.mode; }
    if (has('payment')) u.payment = toArray(body.payment);
    if (has('is_free')) u.is_free = body.is_free === true || body.is_free === 'true';
    if (has('services')) u.services = toArray(body.services);
    if (has('phones')) u.phones = toArray(body.phones).filter((p) => /^[+()\d\s-]{3,25}$/.test(p));
    for (const k of ['region', 'province', 'city', 'address', 'hours', 'notes', 'source_name']) if (has(k)) u[k] = String(body[k] || '').trim().slice(0, 600) || null;
    if (has('email')) { const e = String(body.email || '').trim(); if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return { error: 'Enter a valid email.' }; u.email = e || null; }
    for (const k of ['website', 'facebook', 'source_url']) {
      if (has(k)) { const v = cleanLink(body[k]); if (v === undefined || (v && v.startsWith('/'))) return { error: `${k.replace('_', ' ')} must be a full web link (https://...).` }; u[k] = v; }
    }
    if (has('last_verified')) { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.last_verified))) return { error: 'Enter the date this listing was verified.' }; u.last_verified = body.last_verified; }
    if (has('is_published')) u.is_published = body.is_published === true || body.is_published === 'true';
    if (!partial) {
      // Verified-only directory: every listing needs a source and a verification date.
      if (!u.name) return { error: 'Name is required.' };
      if (!u.source_name || !u.source_url) return { error: 'Add the source where this listing was verified.' };
      if (!u.last_verified) return { error: 'Enter the date this listing was verified.' };
    } else if (('source_url' in u && !u.source_url) || ('source_name' in u && !u.source_name)) {
      return { error: 'A listing must keep its verification source.' };
    }
    return { updates: u };
  }
  const dirError = (res, error) => res.status(isMissingSchema(error) ? 503 : /duplicate key/i.test(error.message) ? 409 : 500)
    .json({ error: isMissingSchema(error) ? MIGRATION_NOTE : /duplicate key/i.test(error.message) ? 'A listing with this name already exists.' : error.message });

  app.get('/admin/support-directory', requireAuth, requireRole('admin'), async (req, res) => {
    const { data, error } = await supabase.from('Support_Directory').select('*').order('name');
    if (error) return dirError(res, error);
    res.json(data);
  });
  app.post('/admin/support-directory', requireAuth, requireRole('admin'), async (req, res) => {
    const { updates, error: e } = readProvider(req.body || {}, { partial: false });
    if (e) return res.status(400).json({ error: e });
    const { data, error } = await supabase.from('Support_Directory').insert([updates]).select().single();
    if (error) return dirError(res, error);
    res.status(201).json(data);
  });
  app.patch('/admin/support-directory/:id', requireAuth, requireRole('admin'), async (req, res) => {
    const { updates, error: e } = readProvider(req.body || {}, { partial: true });
    if (e) return res.status(400).json({ error: e });
    if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });
    const { data, error } = await supabase.from('Support_Directory').update({ ...updates, updated_at: new Date().toISOString() }).eq('provider_id', req.params.id).select();
    if (error) return dirError(res, error);
    if (!data?.length) return res.status(404).json({ error: 'Listing not found' });
    res.json(data[0]);
  });
  app.delete('/admin/support-directory/:id', requireAuth, requireRole('admin'), async (req, res) => {
    const { data, error } = await supabase.from('Support_Directory').delete().eq('provider_id', req.params.id).select();
    if (error) return dirError(res, error);
    if (!data?.length) return res.status(404).json({ error: 'Listing not found' });
    res.json({ deleted: true });
  });
}

module.exports = { createResourceHub, CATEGORIES };
