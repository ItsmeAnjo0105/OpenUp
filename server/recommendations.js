// Personalized recommendations for voice journal entries -- a progressive
// support model instead of "see a psychologist" for every difficult feeling.
//
//   Level 1  everyday or temporary distress (sad, stressed, nervous, lonely,
//            afraid...): self-care and coping ideas only, no counseling push.
//   Level 2  repeated or worsening distress across the resident's own recent
//            entries (about 3 significant ones in 14 days, weighed by intensity),
//            or very intense distress with no safety statement: self-care plus a
//            gentle option to talk with someone they trust or a psychologist.
//   Level 3  ONLY an explicit statement of suicidal thoughts, self-harm intent,
//            immediate danger, or intent to hurt someone: safety steps.
// The app's separate crisis safety net (detectCrisisRisk -> crisis modal and
// urgent psychologist connection) is unchanged by this module.
//
// Context comes only from the resident's OWN records and is sent to the same
// AI service that already analyses their journal entry.

const NEGATIVE = new Set(['sadness', 'anxiety', 'fear', 'anger', 'frustration', 'loneliness', 'grief', 'stress', 'confusion', 'emotional exhaustion']);
const KINDS = ['self_care', 'connection', 'professional', 'safety'];
const PROFESSIONAL_RE = /psycholog|counsel|therap|hotline|crisis line|mental health professional|sikolog|psikolog/i;

// Offline fallbacks (used only when the AI service is unavailable). Kept short and practical.
const LIBRARY = {
  sad: [
    ['Play songs that comfort you', 'Put on a few songs you love and just listen for a while.', 'Music you love can lift your mood a little and remind you of good moments.', 'Pick three songs and listen to them without doing anything else.'],
    ['Write three good things', 'Note down three small things that went okay today, even tiny ones.', 'It gently shifts attention to what is still good, without ignoring the hard parts.', 'Use your phone notes; one line each is enough.'],
    ['Spend time with someone you like', 'Sit, eat, or chat with a person you feel at ease with.', 'Being around someone comfortable can make heavy feelings feel lighter.', 'Message one person: "Free later? Let’s hang out for a bit."'],
    ['Watch something that makes you smile', 'Choose a light movie, show or video you enjoy.', 'A short break with something funny gives your mind a rest.', 'Pick one episode or a 15-minute video.'],
  ],
  stress: [
    ['Take a 10-minute break', 'Step away from your tasks for ten minutes.', 'Short breaks help you come back with more focus and less tension.', 'Set a timer, stretch or get water, then return.'],
    ['Break it into small steps', 'Choose one task and split it into tiny steps.', 'Small steps feel doable and build momentum.', 'Write the first step only and start with that.'],
    ['Do some gentle stretching', 'Loosen your neck, shoulders and back for a few minutes.', 'Stress often sits in the body; moving releases some of it.', 'Roll your shoulders slowly ten times, then stretch your arms up.'],
    ['Protect your rest tonight', 'Plan a proper time to stop and sleep.', 'Rest makes tomorrow’s workload feel more manageable.', 'Choose a stop time and put your phone away 30 minutes before bed.'],
  ],
  anxious: [
    ['Try the 5-4-3-2-1 grounding', 'Name 5 things you see, 4 you can touch, 3 you hear, 2 you smell, 1 you taste.', 'It brings your attention back to the present when worries race ahead.', 'Do it slowly, wherever you are right now.'],
    ['Write down the worry', 'Put what is worrying you on paper, then one small thing you can do about it.', 'Worries feel smaller once they are written and have a next step.', 'Two lines: "I’m worried about…" and "One thing I can do is…"'],
    ['Sit somewhere calm', 'Find a quiet, comfortable spot for a few minutes.', 'A calm place helps your body settle.', 'Sit by a window or outside and just notice your surroundings.'],
    ['Tell someone you trust', 'Share what is on your mind with a friend or family member, if you feel comfortable.', 'Saying worries out loud often makes them feel lighter.', 'Start with: "Can I tell you something that’s been bothering me?"'],
  ],
  lonely: [
    ['Message someone you trust', 'Send a short message to a friend or family member.', 'A small connection can ease the feeling of being alone.', '"Thinking of you, how are you?" is enough.'],
    ['Join something in your community', 'Look for a barangay, church, school or interest group activity.', 'Shared activities make it easier to connect with others.', 'Check one upcoming activity this week.'],
    ['Do a hobby you enjoy', 'Spend time on something you like doing.', 'Enjoyable activities lift your mood and can lead to new connections.', 'Give it 20 minutes today.'],
  ],
  angry: [
    ['Pause before you respond', 'Give yourself a few minutes before replying or deciding.', 'A short pause helps you respond the way you actually want to.', 'Step away and count slowly to 30.'],
    ['Walk it off', 'Take a short, brisk walk.', 'Moving helps release tension from anger.', 'Walk around the block or your house for 10 minutes.'],
    ['Write what upset you', 'Write down what happened and how it made you feel.', 'Getting it out on paper helps you see it more clearly.', 'Write freely for five minutes; no need to share it.'],
  ],
};
const BUCKET = { sadness: 'sad', grief: 'sad', 'emotional exhaustion': 'stress', stress: 'stress', confusion: 'stress', anxiety: 'anxious', fear: 'anxious', loneliness: 'lonely', anger: 'angry', frustration: 'angry' };

// Gentle support option (Level 2) and safety step (Level 3), in the resident's language.
const SUPPORT_OPTION = {
  en: ['Talk with someone, if you’d like', 'You’ve been carrying a lot lately. Along with taking care of yourself, it may help to talk with someone you trust, or with a licensed psychologist through OpenUp.', 'You don’t have to handle everything alone, and talking it through can make it lighter.', 'Message someone you trust, or look at Book Counseling when you feel ready.'],
  tl: ['Makipag-usap sa iba, kung gusto mo', 'Marami kang pinagdadaanan nitong mga nakaraang araw. Bukod sa pag-aalaga sa sarili, makakatulong din ang makipag-usap sa taong pinagkakatiwalaan mo, o sa isang lisensyadong psychologist sa OpenUp.', 'Hindi mo kailangang harapin lahat nang mag-isa.', 'Mag-message sa taong pinagkakatiwalaan mo, o tingnan ang Book Counseling kapag handa ka na.'],
  ceb: ['Pakigsulti sa uban, kung gusto nimo', 'Daghan kaayo kag gidala niining bag-ohay. Gawas sa pag-atiman sa imong kaugalingon, makatabang usab ang pakigsulti sa tawo nga imong gisaligan, o sa usa ka lisensyadong psychologist sa OpenUp.', 'Dili nimo kinahanglan atubangon tanan nga ikaw ra.', 'Mag-message sa imong gisaligan, o tan-awa ang Book Counseling kung andam na ka.'],
};
const SAFETY_STEP = {
  en: ['Reach out for help right now', 'Please don’t stay alone with this. Contact someone you trust to be with you, or use the emergency contacts shown in the app. You can also connect with an available psychologist now.', 'Your safety matters most, and you deserve support right away.', 'If you are in immediate danger, call 911 now.'],
  tl: ['Humingi ng tulong ngayon', 'Huwag mong harapin ito nang mag-isa. Tawagan ang taong pinagkakatiwalaan mo para samahan ka, o gamitin ang emergency contacts sa app. Puwede ka ring kumonekta sa available na psychologist ngayon.', 'Pinakamahalaga ang kaligtasan mo.', 'Kung nasa agarang panganib ka, tumawag sa 911 ngayon.'],
  ceb: ['Pangayo og tabang karon dayon', 'Ayaw ni atubanga nga ikaw ra. Tawagi ang imong gisaligan aron ubanan ka, o gamita ang emergency contacts sa app. Pwede pud ka makakonek sa available nga psychologist karon.', 'Ang imong kaluwasan ang labing importante.', 'Kung naa kay kuyaw karon dayon, tawag sa 911.'],
};
const langKey = (lang) => (!lang ? 'en' : lang.startsWith('Bisaya') ? 'ceb' : lang.startsWith('Filipino') || lang.startsWith('Taglish') ? 'tl' : 'en');
const asRec = ([title, explanation, why, how], kind) => ({ title, explanation, why_it_helps: why, how_to: how, kind });

function createRecommendationEngine({ supabase, detectLanguage, callModel }) {
  let supportColumns = null; // Voice_Journal.support_level etc. exist? (db/recommendation_support.sql)
  async function hasSupportColumns() {
    if (supportColumns === true) return true;
    const { error } = await supabase.from('Voice_Journal').select('support_level').limit(1);
    supportColumns = !error;
    return supportColumns;
  }

  // The resident's own recent history: distress pattern, recent suggestions, what has helped.
  async function buildContext(userId, excludeJournalId = null) {
    const since = new Date(Date.now() - 14 * 86400000);
    const sinceDay = since.toISOString().slice(0, 10);
    const [moods, journals, assessments] = await Promise.all([
      supabase.from('Mood_Entry').select('entry_date, mood_level').eq('user_id', userId).gte('entry_date', sinceDay),
      supabase.from('Voice_Journal').select('journal_id, created_at, emotion_result, emotional_intensity, risk_flag, positive_signs, recommendations')
        .eq('user_id', userId).order('created_at', { ascending: false }).limit(12),
      supabase.from('Assessment_Result').select('created_at, overall_band').eq('user_id', userId).gte('created_at', since.toISOString()),
    ]);
    const recentJournals = (journals.data || []).filter((j) => j.journal_id !== excludeJournalId);
    const signals = [];
    for (const m of moods.data || []) if (Number(m.mood_level) <= 2) signals.push({ at: m.entry_date, what: 'low mood check-in' });
    for (const j of recentJournals) {
      if (new Date(j.created_at) < since) continue;
      if (j.risk_flag || (NEGATIVE.has(j.emotion_result) && ['moderate', 'intense'].includes(j.emotional_intensity))) {
        signals.push({ at: j.created_at.slice(0, 10), what: `${j.emotional_intensity || ''} ${j.emotion_result || 'distress'} in a journal`.trim() });
      }
    }
    for (const a of assessments.data || []) if (a.overall_band === 'elevated') signals.push({ at: a.created_at.slice(0, 10), what: 'wellness check showing high strain' });
    const lastWeek = signals.filter((s) => new Date(s.at) >= new Date(Date.now() - 7 * 86400000)).length;
    const history = [];
    for (const j of recentJournals.slice(0, 8)) {
      for (const r of Array.isArray(j.recommendations) ? j.recommendations : []) {
        history.push({ title: r.title, status: r.status || (r.completed ? 'done' : 'todo') });
      }
    }
    return {
      distress_count: signals.length,
      distress_last_week: lastWeek,
      distress_previous_week: signals.length - lastWeek,
      pattern: signals.length >= 3,
      signals: signals.slice(0, 8),
      history: history.slice(0, 20),
      helped: recentJournals.map((j) => j.positive_signs).filter(Boolean).slice(0, 4),
    };
  }

  // Extra instructions appended to the journal analysis prompt.
  function promptAddon(context, isCrisis, transcript) {
    const lang = detectLanguage(transcript);
    const pattern = context.distress_count
      ? `${context.distress_count} signs of significant distress in the last 14 days (${context.distress_last_week} in the last 7 days): ${context.signals.map((s) => `${s.what} (${s.at})`).join('; ')}.`
      : 'No earlier signs of significant distress in the last 14 days.';
    const done = context.history.filter((h) => h.status === 'done').map((h) => h.title);
    const other = context.history.filter((h) => h.status !== 'done').map((h) => h.title);
    return `

Also include these fields in the same JSON object:
  "support_level": 1, 2 or 3 (rules below),
  "safety_explicit": true only if the entry explicitly expresses suicidal thoughts, wanting to die, intent to self-harm, being in immediate danger, or intent to hurt someone; otherwise false,
  "feeling_phrase": a short gentle phrase completing "Based on your recent entry, you may be feeling ..." (e.g. "overwhelmed and tired"), in the same language as the entry,
  "support_message": 1-2 warm sentences spoken directly to the person ("you"), like a caring friend -- encouraging for level 1; for level 2 gently note that these feelings have come up several times and that support is available; for level 3 calm, serious and caring about their safety.
Each recommendation object also gets "kind": one of ${JSON.stringify(KINDS)}.

Support levels:
- 1 = everyday or temporary feelings (sad, stressed, nervous about an exam, lonely, disappointed, afraid, overwhelmed) with no safety statement. Give exactly 3 practical self-care or coping activities (kind "self_care" or "connection" with friends/family). Do NOT mention psychologists, counseling, therapy or hotlines.
- 2 = the pattern below shows repeated or worsening significant distress (around 3 or more signs, weighing intensity and whether it is getting worse), or this entry is very intense or desperate without any safety statement. Give 2 self-care activities plus 1 gentle option (kind "connection" or "professional") to talk with someone they trust or consider a licensed psychologist through OpenUp -- an option, never an order.
- 3 = ONLY when safety_explicit is true. Give safety steps (kind "safety"): be with a trusted person now, use the emergency contacts shown in the app, connect with an available psychologist. Never invent phone numbers.
${isCrisis ? 'An automatic safety screen flagged this entry for review. Still decide the level from the entry itself: use 3 only if it explicitly contains one of the safety statements above; otherwise use 2.\n' : ''}
Resident's own recent pattern: ${pattern}
${done.length ? `Activities they already completed recently (suggest something different): ${done.join('; ')}.\n` : ''}${other.length ? `Activities suggested recently (do not repeat them): ${other.join('; ')}.\n` : ''}${context.helped.length ? `Positive things they mentioned in earlier entries (use only if relevant; never invent preferences): ${context.helped.join(' | ')}.\n` : ''}
Make each activity specific to what they actually said (if they mention music, school, family, nature, etc., build on that). Do not lean on the same few ideas (deep breaths, listen to music, take a walk) unless they truly fit. Write "explanation" warmly and conversationally to "you", e.g. "Maybe take a little break today -- you've been dealing with a lot." Keep "how_to" to one small realistic step.
Write the emotional summary, understanding and insights to the person as "you", not "the user".
Language: ${lang && lang !== 'English' ? `the entry is in ${lang}; write every text value in natural, conversational ${lang.startsWith('Bisaya') ? 'Bisaya/Cebuano' : 'Filipino/Tagalog'} (English words are fine where natural), never a stiff word-for-word translation.` : 'write in English, or in the language the entry uses.'}`;
  }

  // Decide the final level on the server and enforce what each level may show.
  function finalize(raw, analysis, { isCrisis, explicitKeyword, context, transcript }) {
    let level = [1, 2, 3].includes(Number(raw?.support_level)) ? Number(raw.support_level) : 1;
    if (level === 3 && raw?.safety_explicit !== true && !explicitKeyword) level = 2; // no explicit statement -> not an emergency
    if (explicitKeyword) level = 3;
    if (isCrisis && level < 2) level = 2;
    const distressedNow = NEGATIVE.has(analysis.primary_emotion) && ['moderate', 'intense'].includes(analysis.emotional_intensity);
    if (context?.pattern && distressedNow && level < 2) level = 2;
    const lk = langKey(detectLanguage(transcript));

    let recs = (analysis.recommendations || []).map((r) => ({ ...r, kind: KINDS.includes(raw?.recommendations?.[r.id]?.kind) ? raw.recommendations[r.id].kind : (PROFESSIONAL_RE.test(`${r.title} ${r.explanation}`) ? 'professional' : 'self_care') }));
    if (level === 1) recs = recs.filter((r) => r.kind !== 'professional' && r.kind !== 'safety' && !PROFESSIONAL_RE.test(`${r.title} ${r.explanation} ${r.how_to}`));
    if (level === 2) {
      recs = recs.filter((r) => r.kind !== 'safety');
      if (!recs.some((r) => r.kind === 'professional' || (r.kind === 'connection' && PROFESSIONAL_RE.test(`${r.title} ${r.explanation}`)))) {
        recs = [...recs.slice(0, 2), asRec(SUPPORT_OPTION[lk], 'professional')];
      }
    }
    if (level === 3 && !recs.some((r) => r.kind === 'safety')) recs = [asRec(SAFETY_STEP[lk], 'safety'), ...recs.filter((r) => r.kind !== 'self_care').slice(0, 2)];
    if (level < 3 && recs.filter((r) => r.kind !== 'professional').length < 2) {
      const pool = LIBRARY[BUCKET[analysis.primary_emotion] || 'stress'];
      const taken = new Set([...recs.map((r) => r.title), ...(context?.history || []).map((h) => h.title)]);
      for (const item of pool) if (recs.length < 3 && !taken.has(item[0])) recs.splice(level === 2 ? recs.length - 1 : recs.length, 0, asRec(item, 'self_care'));
    }
    return {
      support_level: level,
      // The card already says "Based on your recent entry, you may be feeling ..."; drop it if the AI repeated it.
      feeling_phrase: raw?.feeling_phrase
        ? String(raw.feeling_phrase).replace(/^.*?(you may be feeling|you might be feeling|maaaring nararamdaman mo|tingali gibati nimo)\s*/i, '').replace(/[.。]\s*$/, '').slice(0, 120) || null
        : null,
      support_message: raw?.support_message ? String(raw.support_message).slice(0, 400) : null,
      recommendations: recs.slice(0, 4).map((r, i) => ({ ...r, id: i, status: 'todo', completed: false })),
    };
  }

  // One different activity to replace a suggestion ("Try another").
  async function alternative(entry, index, userId) {
    const context = await buildContext(userId, entry.journal_id);
    const current = entry.recommendations || [];
    const exclude = [...new Set([...current.map((r) => r.title), ...context.history.map((h) => h.title)])];
    const level = entry.support_level || 1;
    const lang = detectLanguage(entry.transcript || '');
    const prompt = `Suggest ONE different self-care activity for someone whose journal entry suggests they may be feeling ${entry.feeling_phrase || entry.emotion_result || 'stressed'}.
What they wrote about (summary): ${String(entry.emotional_summary || '').slice(0, 400)}
Do not repeat or closely resemble any of these: ${exclude.join('; ') || 'none'}.
${level === 1 ? 'Do not suggest psychologists, counseling, therapy or hotlines.' : ''}
Respond with ONLY a JSON object: {"title": short action title, "explanation": warm conversational sentence to "you", "why_it_helps": why it may help them, "how_to": one small realistic step, "kind": "self_care" or "connection"}.
${lang && lang !== 'English' ? `Write it in natural ${lang.startsWith('Bisaya') ? 'Bisaya/Cebuano' : 'Filipino/Tagalog'}.` : ''}`;
    try {
      const { data } = await callModel({ messages: [{ role: 'user', content: prompt }], max_tokens: 1200, reasoning_effort: 'low' });
      const text = String(data?.choices?.[0]?.message?.content || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
      const r = JSON.parse(text);
      if (r?.title && !exclude.includes(r.title) && !(level === 1 && PROFESSIONAL_RE.test(`${r.title} ${r.explanation}`))) {
        return { title: String(r.title).slice(0, 100), explanation: String(r.explanation || '').slice(0, 400), why_it_helps: String(r.why_it_helps || '').slice(0, 400), how_to: String(r.how_to || '').slice(0, 400), kind: r.kind === 'connection' ? 'connection' : 'self_care' };
      }
    } catch { /* fall back to the local library */ }
    const pool = LIBRARY[BUCKET[entry.emotion_result] || 'stress'].concat(...Object.values(LIBRARY));
    const pick = pool.find((item) => !exclude.includes(item[0]));
    return pick ? asRec(pick, 'self_care') : null;
  }

  return { buildContext, promptAddon, finalize, alternative, hasSupportColumns };
}

module.exports = { createRecommendationEngine };
