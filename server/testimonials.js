// Anonymous Testimonials. Residents post and comment as "Anonymous Resident" /
// "Anonymous Member"; responses never contain user_id, names, emails or photos.
// The real author stays in the database for ownership and moderation, and only a
// Super Admin identity lookup (audit-logged, with a stated purpose) reveals it.

const CATEGORIES = {
  personal_journey: 'My Personal Journey',
  mental_health_experience: 'Mental Health Experience',
  small_victories: 'Small Victories',
  lessons_learned: 'Lessons I Learned',
  words_of_encouragement: 'Words of Encouragement',
  supporting_others: 'Supporting Others',
};
const REPORT_REASONS = {
  harassment: 'Harassment or bullying',
  inappropriate: 'Inappropriate content',
  personal_info: 'Personal information shared',
  harmful: 'Harmful or threatening content',
  spam: 'Spam',
  other: 'Other',
};
const LOOKUP_PURPOSES = {
  safety: 'Safety concern (possible self-harm or danger)',
  harassment: 'Harassment or threats against others',
  legal: 'Legal or law-enforcement request',
  security: 'Security investigation (abuse, spam, fake account)',
};
const POST_LABEL = 'Anonymous Resident';
const COMMENT_LABEL = 'Anonymous Member';
const MIGRATION_NOTE = 'This feature needs the db/testimonials_anonymous.sql migration.';
const isMissingSchema = (e) => /does not exist|schema cache|Could not find/i.test(e?.message || '');

function createTestimonials({ supabase, app, requireAuth, requireRole, detectCrisisRisk, writeAudit, notify = async () => ({}) }) {
  const resident = [requireAuth, requireRole('resident')];
  const admin = [requireAuth, requireRole('admin')];
  const fail = (res, error) => res.status(isMissingSchema(error) ? 503 : 500).json({ error: isMissingSchema(error) ? MIGRATION_NOTE : error.message });

  // Possible crisis language is held for review instead of going public, the
  // author is shown support right away, and moderators are alerted. This never
  // replaces human review; the keyword list + AI check is a first filter.
  async function safetyCheck(text) {
    try { return await detectCrisisRisk(text); } catch { return false; }
  }
  async function alertModerators(kind, testimonialId) {
    const { data: admins } = await supabase.from('User').select('user_id').eq('role', 'admin');
    if (!admins?.length) return;
    await notify(admins.map((a) => ({
      user_id: a.user_id, type: 'system', read: false, topic: 'safety', category: 'urgent', priority: 'high',
      title: 'Testimonial held for safety review',
      body: `A resident's ${kind} may mention self-harm or danger. It is hidden from others until reviewed. Follow OpenUp's crisis procedure.`,
      link: `/admin/community?tab=safety&post=${testimonialId}`,
    })));
  }
  async function notifyNewComment(post) {
    await notify([{ user_id: post.user_id, type: 'system', read: false, topic: 'account', category: 'update', title: 'New comment on your testimonial', body: 'A resident commented on your testimonial. Open Testimonials to read it.', link: `/community?story=${post.testimonial_id}` }]).catch(() => {});
  }
  async function notifyAuthor(userId, title, body) {
    if (userId) await notify([{ user_id: userId, type: 'system', read: false, topic: 'account', category: 'update', title, body, link: '/community' }]);
  }

  const readPost = (body, { partial }) => {
    const out = {};
    if (body.body !== undefined || !partial) {
      const text = String(body.body || '').trim();
      if (text.length < 10) return { error: 'Please write at least a sentence or two.' };
      if (text.length > 5000) return { error: 'Please keep your story under 5,000 characters.' };
      out.body = text;
    }
    if (body.title !== undefined) out.title = String(body.title || '').trim().slice(0, 120) || null;
    if (body.category !== undefined) {
      const c = body.category || null;
      if (c && !CATEGORIES[c]) return { error: 'Choose one of the listed categories.' };
      out.category = c;
    }
    return { post: out };
  };
  const readComment = (body) => {
    const text = String(body?.body || '').trim();
    if (!text) return { error: 'Write a comment first.' };
    if (text.length > 1500) return { error: 'Please keep comments under 1,500 characters.' };
    return { text };
  };

  // What a resident may see of a post: no author fields, ever.
  const presentPost = (p, me, extra) => ({
    testimonial_id: p.testimonial_id,
    title: p.title || null,
    category: p.category || null,
    category_label: CATEGORIES[p.category] || null,
    body: p.body,
    created_at: p.created_at,
    edited: !!p.updated_at,
    author_label: POST_LABEL,
    is_mine: !!me && p.user_id === me,
    status: p.user_id === me ? (p.status || 'visible') : 'visible',
    ...extra,
  });

  async function loadPost(id) {
    const { data, error } = await supabase.from('Testimonial').select('*').eq('testimonial_id', id).maybeSingle();
    return { post: data, error };
  }
  const canSee = (p, me) => p && ((p.status || 'visible') === 'visible' || p.user_id === me);

  // ---------------- Feed ----------------
  app.get('/testimonials', requireAuth, async (req, res) => {
    const me = req.user.role === 'resident' ? req.user.user_id : null;
    const { data, error } = await supabase.from('Testimonial').select('*').order('created_at', { ascending: false }).limit(300);
    if (error) return fail(res, error);
    let posts = data.filter((p) => canSee(p, me));
    if (req.query.category && CATEGORIES[req.query.category]) posts = posts.filter((p) => p.category === req.query.category);
    if (req.query.mine === 'true') posts = posts.filter((p) => p.user_id === me);
    const ids = posts.map((p) => p.testimonial_id);
    const [comments, reactions, reports] = ids.length ? await Promise.all([
      supabase.from('Testimonial_Comment').select('testimonial_id, user_id, status').in('testimonial_id', ids),
      supabase.from('Testimonial_Reaction').select('testimonial_id, user_id').in('testimonial_id', ids),
      me ? supabase.from('Testimonial_Report').select('testimonial_id, comment_id').eq('reporter_id', me).eq('status', 'open') : { data: [] },
    ]) : [{ data: [] }, { data: [] }, { data: [] }];
    const count = (rows, id, f = () => true) => (rows || []).filter((r) => r.testimonial_id === id && f(r)).length;
    let out = posts.map((p) => presentPost(p, me, {
      comment_count: count(comments.data, p.testimonial_id, (c) => (c.status || 'visible') === 'visible' || c.user_id === me),
      helpful_count: count(reactions.data, p.testimonial_id),
      helped_by_me: !!me && (reactions.data || []).some((r) => r.testimonial_id === p.testimonial_id && r.user_id === me),
      reported_by_me: (reports.data || []).some((r) => r.testimonial_id === p.testimonial_id && !r.comment_id),
    }));
    if (req.query.sort === 'helpful') out = out.sort((a, b) => b.helpful_count - a.helpful_count || String(b.created_at).localeCompare(String(a.created_at)));
    res.json({ testimonials: out, categories: CATEGORIES, report_reasons: REPORT_REASONS });
  });

  app.post('/testimonials', ...resident, async (req, res) => {
    const { post, error: e } = readPost(req.body || {}, { partial: false });
    if (e) return res.status(400).json({ error: e });
    const risky = await safetyCheck(`${post.title || ''}\n${post.body}`);
    let { data, error } = await supabase.from('Testimonial')
      .insert([{ ...post, user_id: req.user.user_id, status: risky ? 'held' : 'visible' }]).select('*').single();
    if (error && isMissingSchema(error)) ({ data, error } = await supabase.from('Testimonial').insert([{ user_id: req.user.user_id, body: post.body }]).select('*').single());
    if (error) return fail(res, error);
    if (risky) await alertModerators('story', data.testimonial_id);
    res.status(201).json({ testimonial: presentPost(data, req.user.user_id, { comment_count: 0, helpful_count: 0, helped_by_me: false, reported_by_me: false }), safety_prompt: risky });
  });

  // Owner-only edit. The author can never be changed (user_id isn't editable).
  app.patch('/testimonials/:id', ...resident, async (req, res) => {
    const { post: cur, error: le } = await loadPost(req.params.id);
    if (le) return fail(res, le);
    if (!cur) return res.status(404).json({ error: 'Testimonial not found' });
    if (cur.user_id !== req.user.user_id) return res.status(403).json({ error: 'You can only edit your own testimonial.' });
    if (cur.status === 'hidden') return res.status(409).json({ error: 'This testimonial was hidden by a moderator and can no longer be edited.' });
    const { post, error: e } = readPost(req.body || {}, { partial: true });
    if (e) return res.status(400).json({ error: e });
    const risky = await safetyCheck(`${post.title ?? cur.title ?? ''}\n${post.body ?? cur.body}`);
    const updates = { ...post, updated_at: new Date().toISOString(), ...(risky ? { status: 'held' } : {}) };
    const { data, error } = await supabase.from('Testimonial').update(updates).eq('testimonial_id', cur.testimonial_id).select('*').single();
    if (error) return fail(res, error);
    if (risky && cur.status !== 'held') await alertModerators('story', cur.testimonial_id);
    res.json({ testimonial: presentPost(data, req.user.user_id), safety_prompt: risky });
  });

  // Owner deletes their own post; a Super Admin can remove any post (moderation).
  app.delete('/testimonials/:id', requireAuth, async (req, res) => {
    const { post: cur, error: le } = await loadPost(req.params.id);
    if (le) return fail(res, le);
    if (!cur) return res.status(404).json({ error: 'Testimonial not found' });
    if (cur.user_id !== req.user.user_id && req.user.role !== 'admin') return res.status(403).json({ error: 'You can only delete your own testimonial.' });
    const { error } = await supabase.from('Testimonial').delete().eq('testimonial_id', cur.testimonial_id);
    if (error) return fail(res, error);
    if (req.user.role === 'admin' && cur.user_id !== req.user.user_id) {
      await notifyAuthor(cur.user_id, 'Your testimonial was removed', 'A moderator removed one of your testimonials because it did not follow the Testimonials guidelines.');
    }
    res.json({ deleted: true });
  });

  // "This helped me" -- toggle. No dislikes.
  app.post('/testimonials/:id/helpful', ...resident, async (req, res) => {
    const { post } = await loadPost(req.params.id);
    if (!canSee(post, req.user.user_id) || post.status !== 'visible') return res.status(404).json({ error: 'Testimonial not found' });
    const { data: had, error: he } = await supabase.from('Testimonial_Reaction').select('testimonial_id').eq('testimonial_id', post.testimonial_id).eq('user_id', req.user.user_id).maybeSingle();
    if (he) return fail(res, he);
    const op = had
      ? supabase.from('Testimonial_Reaction').delete().eq('testimonial_id', post.testimonial_id).eq('user_id', req.user.user_id)
      : supabase.from('Testimonial_Reaction').insert([{ testimonial_id: post.testimonial_id, user_id: req.user.user_id }]);
    const { error } = await op;
    if (error) return fail(res, error);
    const { count } = await supabase.from('Testimonial_Reaction').select('user_id', { count: 'exact', head: true }).eq('testimonial_id', post.testimonial_id);
    res.json({ helped_by_me: !had, helpful_count: count || 0 });
  });

  // ---------------- Comments ----------------
  app.get('/testimonials/:id/comments', requireAuth, async (req, res) => {
    const me = req.user.role === 'resident' ? req.user.user_id : null;
    const { post, error: le } = await loadPost(req.params.id);
    if (le) return fail(res, le);
    if (!canSee(post, me)) return res.status(404).json({ error: 'Testimonial not found' });
    const [{ data, error }, reports] = await Promise.all([
      supabase.from('Testimonial_Comment').select('*').eq('testimonial_id', post.testimonial_id).order('created_at', { ascending: true }),
      me ? supabase.from('Testimonial_Report').select('comment_id').eq('reporter_id', me).eq('testimonial_id', post.testimonial_id).eq('status', 'open') : { data: [] },
    ]);
    if (error) return fail(res, error);
    res.json(data.filter((c) => (c.status || 'visible') === 'visible' || c.user_id === me).map((c) => ({
      comment_id: c.comment_id,
      body: c.body,
      created_at: c.created_at,
      edited: !!c.updated_at,
      author_label: COMMENT_LABEL,
      is_story_author: c.user_id === post.user_id,
      is_mine: !!me && c.user_id === me,
      status: c.user_id === me ? (c.status || 'visible') : 'visible',
      reported_by_me: (reports.data || []).some((r) => r.comment_id === c.comment_id),
    })));
  });

  app.post('/testimonials/:id/comments', ...resident, async (req, res) => {
    const { text, error: e } = readComment(req.body);
    if (e) return res.status(400).json({ error: e });
    const { post } = await loadPost(req.params.id);
    if (!canSee(post, req.user.user_id) || post.status !== 'visible') return res.status(404).json({ error: 'Testimonial not found' });
    const risky = await safetyCheck(text);
    let { data, error } = await supabase.from('Testimonial_Comment')
      .insert([{ testimonial_id: post.testimonial_id, user_id: req.user.user_id, body: text, status: risky ? 'held' : 'visible' }]).select('*').single();
    if (error && isMissingSchema(error)) ({ data, error } = await supabase.from('Testimonial_Comment').insert([{ testimonial_id: post.testimonial_id, user_id: req.user.user_id, body: text }]).select('*').single());
    if (error) return fail(res, error);
    if (risky) await alertModerators('comment', post.testimonial_id);
    // Tell the story's author (not for their own comments, and only once the comment is visible).
    else if (post.user_id && post.user_id !== req.user.user_id) await notifyNewComment(post);
    res.status(201).json({
      comment: { comment_id: data.comment_id, body: data.body, created_at: data.created_at, edited: false, author_label: COMMENT_LABEL, is_story_author: post.user_id === req.user.user_id, is_mine: true, status: data.status || 'visible', reported_by_me: false },
      safety_prompt: risky,
    });
  });

  async function ownComment(req, res) {
    const { data, error } = await supabase.from('Testimonial_Comment').select('*').eq('comment_id', req.params.commentId).eq('testimonial_id', req.params.id).maybeSingle();
    if (error) { fail(res, error); return null; }
    if (!data) { res.status(404).json({ error: 'Comment not found' }); return null; }
    return data;
  }

  app.patch('/testimonials/:id/comments/:commentId', ...resident, async (req, res) => {
    const c = await ownComment(req, res); if (!c) return undefined;
    if (c.user_id !== req.user.user_id) return res.status(403).json({ error: 'You can only edit your own comment.' });
    if (c.status === 'hidden') return res.status(409).json({ error: 'This comment was hidden by a moderator.' });
    const { text, error: e } = readComment(req.body);
    if (e) return res.status(400).json({ error: e });
    const risky = await safetyCheck(text);
    const { data, error } = await supabase.from('Testimonial_Comment').update({ body: text, updated_at: new Date().toISOString(), ...(risky ? { status: 'held' } : {}) }).eq('comment_id', c.comment_id).select('*').single();
    if (error) return fail(res, error);
    if (risky && c.status !== 'held') await alertModerators('comment', c.testimonial_id);
    res.json({ comment: { comment_id: data.comment_id, body: data.body, created_at: data.created_at, edited: true, author_label: COMMENT_LABEL, is_mine: true, status: data.status || 'visible' }, safety_prompt: risky });
  });

  app.delete('/testimonials/:id/comments/:commentId', requireAuth, async (req, res) => {
    const c = await ownComment(req, res); if (!c) return undefined;
    if (c.user_id !== req.user.user_id && req.user.role !== 'admin') return res.status(403).json({ error: 'You can only delete your own comment.' });
    const { error } = await supabase.from('Testimonial_Comment').delete().eq('comment_id', c.comment_id);
    if (error) return fail(res, error);
    res.json({ deleted: true });
  });

  // ---------------- Reports ----------------
  // One open report per resident per item (a second report updates the reason).
  async function fileReport(req, res, { testimonialId, commentId }) {
    const reason = String(req.body?.reason || '');
    if (!REPORT_REASONS[reason]) return res.status(400).json({ error: 'Choose a reason for the report.' });
    const details = String(req.body?.details || '').trim().slice(0, 500) || null;
    if (reason === 'other' && !details) return res.status(400).json({ error: 'Tell us briefly what is wrong.' });
    let q = supabase.from('Testimonial_Report').select('report_id').eq('reporter_id', req.user.user_id).eq('testimonial_id', testimonialId).eq('status', 'open');
    q = commentId ? q.eq('comment_id', commentId) : q.is('comment_id', null);
    const { data: existing, error: fe } = await q.maybeSingle();
    if (fe) return fail(res, fe);
    const { error } = existing
      ? await supabase.from('Testimonial_Report').update({ reason, details }).eq('report_id', existing.report_id)
      : await supabase.from('Testimonial_Report').insert([{ testimonial_id: testimonialId, comment_id: commentId || null, reporter_id: req.user.user_id, reason, details }]);
    if (error) return fail(res, error);
    if (commentId) await supabase.from('Testimonial_Comment').update({ flagged: true }).eq('comment_id', commentId);
    else await supabase.from('Testimonial').update({ flagged: true, flag_reason: REPORT_REASONS[reason] }).eq('testimonial_id', testimonialId);
    res.json({ reported: true });
  }

  app.post('/testimonials/:id/report', ...resident, async (req, res) => {
    const { post } = await loadPost(req.params.id);
    if (!canSee(post, req.user.user_id)) return res.status(404).json({ error: 'Testimonial not found' });
    if (post.user_id === req.user.user_id) return res.status(400).json({ error: 'You cannot report your own testimonial.' });
    return fileReport(req, res, { testimonialId: post.testimonial_id });
  });

  app.post('/testimonials/:id/comments/:commentId/report', ...resident, async (req, res) => {
    const c = await ownComment(req, res); if (!c) return undefined;
    if (c.user_id === req.user.user_id) return res.status(400).json({ error: 'You cannot report your own comment.' });
    if ((c.status || 'visible') !== 'visible') return res.status(404).json({ error: 'Comment not found' });
    return fileReport(req, res, { testimonialId: c.testimonial_id, commentId: c.comment_id });
  });

  // ---------------- Moderation (Super Admin) ----------------
  // Items are shown without author identity; see the identity lookup below.
  app.get('/admin/testimonials', ...admin, async (req, res) => {
    const [posts, comments, reports] = await Promise.all([
      supabase.from('Testimonial').select('*').order('created_at', { ascending: false }).limit(500),
      supabase.from('Testimonial_Comment').select('*').order('created_at', { ascending: false }).limit(1000),
      supabase.from('Testimonial_Report').select('report_id, testimonial_id, comment_id, reason, details, status, created_at').eq('status', 'open'),
    ]);
    if (posts.error) return fail(res, posts.error);
    const openReports = reports.error ? [] : reports.data;
    const summarize = (pid, cid) => {
      const rs = openReports.filter((r) => r.testimonial_id === pid && (cid ? r.comment_id === cid : !r.comment_id));
      const reasons = {};
      for (const r of rs) reasons[REPORT_REASONS[r.reason] || r.reason] = (reasons[REPORT_REASONS[r.reason] || r.reason] || 0) + 1;
      return { open_reports: rs.length, reasons, details: rs.map((r) => r.details).filter(Boolean), first_reported_at: rs.map((r) => r.created_at).sort()[0] || null };
    };
    const titleOf = new Map(posts.data.map((p) => [p.testimonial_id, p.title || p.body.slice(0, 60)]));
    const items = [
      ...posts.data.map((p) => ({
        kind: 'post', testimonial_id: p.testimonial_id, comment_id: null, title: p.title || null, category_label: CATEGORIES[p.category] || null,
        body: p.body, status: p.status || 'visible', created_at: p.created_at, edited: !!p.updated_at, legacy_flag: !!p.flagged,
        comment_count: (comments.data || []).filter((c) => c.testimonial_id === p.testimonial_id).length, ...summarize(p.testimonial_id, null),
      })),
      ...(comments.data || []).map((c) => ({
        kind: 'comment', testimonial_id: c.testimonial_id, comment_id: c.comment_id, post_title: titleOf.get(c.testimonial_id) || null,
        body: c.body, status: c.status || 'visible', created_at: c.created_at, edited: !!c.updated_at, legacy_flag: !!c.flagged, ...summarize(c.testimonial_id, c.comment_id),
      })),
    ];
    const counts = {
      reports: items.filter((i) => i.open_reports > 0 || (i.legacy_flag && i.kind === 'post' && reports.error)).length,
      safety: items.filter((i) => i.status === 'held').length,
      hidden: items.filter((i) => i.status === 'hidden').length,
      posts: posts.data.length,
    };
    res.json({ items, counts, purposes: LOOKUP_PURPOSES });
  });

  // keep: dismiss reports (and release a safety hold) | hide | restore
  async function moderate(req, res, { testimonialId, commentId }) {
    const action = String(req.body?.action || '');
    if (!['keep', 'hide', 'restore'].includes(action)) return res.status(400).json({ error: 'Unknown moderation action.' });
    const table = commentId ? 'Testimonial_Comment' : 'Testimonial';
    const key = commentId ? 'comment_id' : 'testimonial_id';
    const id = commentId || testimonialId;
    const { data: cur, error: fe } = await supabase.from(table).select('*').eq(key, id).maybeSingle();
    if (fe) return fail(res, fe);
    if (!cur || (commentId && cur.testimonial_id !== Number(testimonialId))) return res.status(404).json({ error: 'Not found' });
    const now = new Date().toISOString();
    const status = action === 'hide' ? 'hidden' : 'visible';
    const { error } = await supabase.from(table).update({ status, flagged: false, ...(commentId ? {} : { flag_reason: null }), moderated_by: req.user.user_id, moderated_at: now }).eq(key, id);
    if (error) return fail(res, error);
    let rq = supabase.from('Testimonial_Report').update({ status: 'resolved', resolution: action === 'hide' ? 'hidden' : 'kept', resolved_by: req.user.user_id, resolved_at: now }).eq('testimonial_id', cur.testimonial_id).eq('status', 'open');
    rq = commentId ? rq.eq('comment_id', commentId) : rq.is('comment_id', null);
    await rq;
    const what = commentId ? 'comment' : 'testimonial';
    if (action === 'hide') await notifyAuthor(cur.user_id, `Your ${what} was hidden`, `A moderator hid one of your ${what}s because it may not follow the Testimonials guidelines. Only you can still see it.`);
    else if (cur.status !== 'visible') {
      await notifyAuthor(cur.user_id, `Your ${what} is now visible`, `A moderator reviewed your ${what} and it is now visible to other residents.`);
      // A held comment that is now visible: the story's author hears about it now.
      if (commentId) {
        const { post } = await loadPost(cur.testimonial_id);
        if (post?.user_id && post.user_id !== cur.user_id) await notifyNewComment(post);
      }
    }
    res.json({ status });
  }
  app.post('/admin/testimonials/:id/moderate', ...admin, (req, res) => moderate(req, res, { testimonialId: req.params.id }));
  app.post('/admin/testimonials/:id/comments/:commentId/moderate', ...admin, (req, res) => moderate(req, res, { testimonialId: req.params.id, commentId: req.params.commentId }));
  // Back-compat with the old "Keep Content" button.
  app.post('/admin/testimonials/:id/keep', ...admin, (req, res) => { req.body = { action: 'keep' }; return moderate(req, res, { testimonialId: req.params.id }); });

  // Identity lookup: only for a stated, legitimate purpose; always audit-logged.
  app.post('/admin/testimonials/:id/identity', ...admin, async (req, res) => {
    const purpose = String(req.body?.purpose || '');
    if (!LOOKUP_PURPOSES[purpose]) return res.status(400).json({ error: 'Choose why you need to see who wrote this.' });
    const commentId = req.body?.comment_id ? Number(req.body.comment_id) : null;
    const { data: row } = commentId
      ? await supabase.from('Testimonial_Comment').select('user_id, testimonial_id').eq('comment_id', commentId).maybeSingle()
      : await supabase.from('Testimonial').select('user_id, testimonial_id').eq('testimonial_id', req.params.id).maybeSingle();
    if (!row || row.testimonial_id !== Number(req.params.id)) return res.status(404).json({ error: 'Not found' });
    const { data: u } = await supabase.from('User').select('user_id, name, email, status, barangay_id, Barangay(name)').eq('user_id', row.user_id).maybeSingle();
    writeAudit({
      actor: req.user, action: `identity_lookup ${commentId ? 'testimonial_comment' : 'testimonial'} purpose=${purpose}`,
      resourceType: commentId ? 'testimonial_comment' : 'testimonial', resourceId: commentId || req.params.id, statusCode: 200,
    });
    res.json({
      user_id: u?.user_id ?? row.user_id, name: u?.name || null, email: u?.email || null, account_status: u?.status || null,
      barangay: u?.Barangay?.name || null, purpose: LOOKUP_PURPOSES[purpose], logged: true,
    });
  });
}

module.exports = { createTestimonials, CATEGORIES, REPORT_REASONS };
