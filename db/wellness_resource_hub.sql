-- Wellness Resource Hub: categories, readable articles, bookmarks and a
-- verified support directory. Safe to run more than once.
--
-- * The 3 original resources keep their ids, titles and storage files (their
--   download links do not change); they gain a slug and a readable body.
-- * Seeded content is original OpenUp writing, or a link to the original source
--   with attribution (WHO, MentalHealthPH). Nothing is copied in full.
-- * Directory entries come from MentalHealthPH's validated directory, read on
--   2026-12-04. Phone numbers the source printed in a garbled way were left out
--   (email / website kept instead), never guessed.
--
-- Run once in the Supabase SQL Editor.

ALTER TABLE "Resource" ALTER COLUMN file_path DROP NOT NULL;
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS slug TEXT;
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS resource_type TEXT NOT NULL DEFAULT 'article';
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS body TEXT;
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS author TEXT;
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS source_name TEXT;
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS source_url TEXT;
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS external_url TEXT;
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS embed_url TEXT;
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS activity_key TEXT;
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS published_on DATE;
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS reading_minutes INT;
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 100;
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE UNIQUE INDEX IF NOT EXISTS resource_slug_key ON "Resource"(slug);

-- Articles written by verified psychologists: private draft -> pending admin
-- review -> approved (published) or changes_requested (back to the author).
-- Admin-created resources are simply approved.
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS submitted_by BIGINT REFERENCES "User"(user_id) ON DELETE SET NULL;
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'approved';
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS review_note TEXT;
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS reviewed_by BIGINT REFERENCES "User"(user_id) ON DELETE SET NULL;
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE "Resource" ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS resource_submitted_by_idx ON "Resource"(submitted_by);
DO $$ BEGIN
  ALTER TABLE "Resource" ADD CONSTRAINT resource_review_status_check
    CHECK (review_status IN ('draft','pending','changes_requested','approved'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "Resource" ADD CONSTRAINT resource_type_check
    CHECK (resource_type IN ('article','guide','pdf','audio','video','activity','story','link'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Residents' saved resources (only ever read/written for the signed-in user by the API).
CREATE TABLE IF NOT EXISTS "Resource_Bookmark" (
  bookmark_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES "User"(user_id) ON DELETE CASCADE,
  resource_id BIGINT NOT NULL REFERENCES "Resource"(resource_id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, resource_id)
);
ALTER TABLE "Resource_Bookmark" ENABLE ROW LEVEL SECURITY;

-- Verified mental health services (admin-managed).
CREATE TABLE IF NOT EXISTS "Support_Directory" (
  provider_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  categories TEXT[] NOT NULL DEFAULT '{}',      -- crisis_hotline, hospital, clinic, online, government_service, organization
  classification TEXT NOT NULL DEFAULT 'private', -- government, private, non_profit, foundation
  payment TEXT[] NOT NULL DEFAULT '{}',          -- as stated by the source, e.g. Free, Out of pocket, PhilHealth Accredited
  is_free BOOLEAN NOT NULL DEFAULT false,
  mode TEXT NOT NULL DEFAULT 'face_to_face',    -- face_to_face, online, hybrid, phone
  services TEXT[] NOT NULL DEFAULT '{}',
  region TEXT, province TEXT, city TEXT, address TEXT,
  phones TEXT[] NOT NULL DEFAULT '{}',
  email TEXT, website TEXT, facebook TEXT, hours TEXT, notes TEXT,
  source_name TEXT NOT NULL,
  source_url TEXT NOT NULL,
  last_verified DATE NOT NULL,
  is_published BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE "Support_Directory" ENABLE ROW LEVEL SECURITY;

-- The original three resources: same rows, same files, now readable in the app.
UPDATE "Resource" SET slug = COALESCE(slug, '4-7-8-breathing-exercise'), resource_type = 'article',
  body = COALESCE(body, $c$A simple technique to calm your nervous system when you're feeling anxious or overwhelmed. It works by slowing your breathing and helping your body shift out of "fight or flight" mode.

## How to do it
1. Sit or lie down comfortably. Let your shoulders relax.
2. Close your mouth and inhale quietly through your nose for a count of **4**.
3. Hold your breath for a count of **7**.
4. Exhale completely through your mouth, making a whoosh sound, for a count of **8**.
5. That's one breath cycle. Repeat for 4 full cycles.

## Tips
- Don't worry about getting the counts exactly right at first. The ratio (4:7:8) matters more than the exact seconds.
- It's normal to feel lightheaded the first couple of times. This fades with practice. If it feels uncomfortable, breathe normally and try again later.
- Practise it twice a day when you're calm, so it becomes familiar before you need it during a stressful moment.

Want to be guided through it? Try the [Guided 4-7-8 Breathing](/resources/r/guided-breathing-478) activity in Videos & Audio.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$),
  author = COALESCE(author, 'OpenUp Wellness Team'), source_name = COALESCE(source_name, 'OpenUp'),
  reading_minutes = COALESCE(reading_minutes, 2), tags = CASE WHEN tags = '{}' THEN ARRAY['anxiety', 'breathing', 'calm', 'sleep']::text[] ELSE tags END,
  sort_order = 1, published_on = COALESCE(published_on, created_at::date)
WHERE resource_id = 1;

UPDATE "Resource" SET slug = COALESCE(slug, '5-4-3-2-1-grounding-technique'), resource_type = 'article',
  body = COALESCE(body, $c$A grounding exercise that uses your five senses to bring your attention back to the present moment. It's especially useful during anxiety spikes, panic, or when your thoughts feel like they're spiraling.

## Go through each sense
1. **5:** Look around and name FIVE things you can see.
2. **4:** Notice FOUR things you can physically feel (your feet on the floor, the texture of your clothing, the chair beneath you).
3. **3:** Listen for THREE things you can hear.
4. **2:** Notice TWO things you can smell (or two scents you like, if none are present).
5. **1:** Name ONE thing you can taste.

## Why it works
Anxiety often pulls your mind into the past or the future. Naming concrete, present details brings your attention back into your body and your actual surroundings, which helps interrupt the spiral.

## When to use it
You can do this anywhere: sitting in class, on a jeepney, before a counseling session, or right before bed if racing thoughts are keeping you awake.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$),
  author = COALESCE(author, 'OpenUp Wellness Team'), source_name = COALESCE(source_name, 'OpenUp'),
  reading_minutes = COALESCE(reading_minutes, 2), tags = CASE WHEN tags = '{}' THEN ARRAY['anxiety', 'panic', 'grounding', 'senses']::text[] ELSE tags END,
  sort_order = 2, published_on = COALESCE(published_on, created_at::date)
WHERE resource_id = 2;

UPDATE "Resource" SET slug = COALESCE(slug, 'supporting-someone-who-is-struggling'), resource_type = 'article',
  body = COALESCE(body, $c$If a friend, classmate, or family member opens up to you about a hard time they're going through, here's how to respond in a way that helps.

## Do
- **Listen first.** Let them finish before you respond. Resist the urge to immediately problem-solve.
- Say "That sounds really hard" or "I'm glad you told me" instead of "It could be worse" or "Just stay positive."
- **Ask directly if you're worried about their safety:** "Are you thinking about hurting yourself?" Asking directly does not put the idea in their head. It opens the door for them to be honest.
- Stay with them, or make sure they're not alone, if they're in crisis.
- Encourage them toward professional support (a school counselor, a barangay health worker, or a licensed psychologist through OpenUp) rather than trying to be their only source of help.

## Don't
- Promise to keep it a secret if their safety is at risk. Get them help instead, even if that means involving someone else.
- Minimize what they're feeling, even if the situation seems small to you.
- Try to "fix" everything yourself. Being present matters more than having the right answer.

## Take care of yourself too
Supporting someone through a hard time can be heavy. It's okay to also reach out for your own support.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$),
  author = COALESCE(author, 'OpenUp Wellness Team'), source_name = COALESCE(source_name, 'OpenUp'),
  reading_minutes = COALESCE(reading_minutes, 3), tags = CASE WHEN tags = '{}' THEN ARRAY['support', 'listening', 'family', 'friends', 'safety']::text[] ELSE tags END,
  sort_order = 1, published_on = COALESCE(published_on, created_at::date)
WHERE resource_id = 3;

INSERT INTO "Resource" (slug, title, description, category, resource_type, body, author, source_name, source_url, external_url, embed_url, activity_key, published_on, reading_minutes, tags, sort_order, is_published) VALUES
('small-daily-self-care-habits', 'Small Daily Self-Care Habits', 'Simple, realistic habits that add up to a steadier, kinder day.', 'Self-Care & Wellness', 'article', $c$Self-care doesn't have to be expensive or time-consuming. It is the small, repeated things you do to keep your body and mind steady, especially on busy days.

## Start with the basics
- **Drink water and eat regular meals.** Skipping meals can make stress and low mood feel stronger.
- **Move a little every day.** A 10-minute walk around the barangay, stretching, or dancing to one song counts.
- **Get some daylight.** Open a window or step outside for a few minutes in the morning.
- **Rest your eyes and mind.** Put your phone down for a short break every hour or two.

## Pick one habit at a time
1. Choose one habit from the list that feels easiest.
2. Attach it to something you already do ("After I brush my teeth, I'll stretch for 2 minutes").
3. Do it for a week before adding another.
4. Notice how you feel. Write it down in your [Voice Journal](/voice-journal) or [Mood Tracker](/mood-tracker).

## Be gentle with yourself
Missing a day doesn't mean you failed. Self-care is about coming back to yourself, not about being perfect.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 3, ARRAY['habits', 'routine', 'self-care']::text[], 1, true),
('healthy-sleep-routine', 'Building a Healthy Sleep Routine', 'Practical steps for more restful sleep, even with a noisy home or a busy schedule.', 'Self-Care & Wellness', 'article', $c$Sleep and mood are closely linked. WHO lists keeping regular sleeping habits among the self-care steps that can help when you're feeling low or anxious.

## Keep a steady rhythm
- Try to sleep and wake up at about the same time each day, including weekends.
- If you nap, keep it short (20–30 minutes) and before mid-afternoon.

## Wind down
1. About 30–60 minutes before bed, lower the lights and put your phone away, or at least switch on night mode.
2. Do something calm: light stretching, a warm bath, prayer, or the [4-7-8 breathing exercise](/resources/r/4-7-8-breathing-exercise).
3. If worries keep coming, write them on paper and tell yourself you'll deal with them tomorrow.

## Make your space restful
- Use earplugs, a fan or soft music if your home is noisy.
- Keep the room as dark and cool as you can.
- Avoid coffee, energy drinks and heavy meals late in the evening.

## If you can't sleep
If you're still awake after about 20 minutes, get up and do something quiet in dim light until you feel sleepy. If poor sleep continues for weeks, or comes with low mood, consider talking to a professional.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp, with guidance from WHO', 'https://www.who.int/news-room/fact-sheets/detail/depression', NULL, NULL, NULL, '2026-12-04', 3, ARRAY['sleep', 'rest', 'routine']::text[], 2, true),
('managing-everyday-stress', 'Managing Everyday Stress', 'Notice your stress signals early and respond with small, practical steps.', 'Self-Care & Wellness', 'article', $c$Stress is a normal response to pressure, like deadlines, money worries or family responsibilities. A little stress can help you focus, but too much for too long can wear you down.

## Notice your signals
- **Body:** tight shoulders, headaches, stomach upset, tiredness.
- **Mind:** racing thoughts, trouble concentrating, forgetting things.
- **Feelings:** irritability, worry, feeling overwhelmed.
- **Habits:** sleeping or eating much more or less than usual.

## Respond early
1. **Pause and breathe.** A few slow breaths tell your body it's safe to slow down.
2. **Break it down.** Write the big task as 3–5 small steps and start with the easiest one.
3. **Sort what you can control.** Focus your energy on what's in your hands today.
4. **Talk it out.** Share with someone you trust; you don't have to carry it alone.
5. **Schedule rest.** Breaks are part of getting things done, not a reward for finishing.

## When stress doesn't ease
If stress stays high for weeks, affects your sleep, work or studies, or makes you feel hopeless, it may help to talk to a psychologist. You can [book a session on OpenUp](/booking).

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 3, ARRAY['stress', 'pressure', 'school', 'work']::text[], 3, true),
('a-simple-mindfulness-practice', 'A Simple Mindfulness Practice', 'A 3-minute exercise to bring your attention gently back to the present.', 'Self-Care & Wellness', 'activity', $c$Mindfulness means paying attention to what's happening right now, on purpose and without judging it. You don't need to empty your mind; you just notice and come back.

## Try this 3-minute practice
1. **Minute 1: Arrive.** Sit comfortably. Notice how you're feeling right now. Name it: "I feel tired," "I feel worried." That's okay.
2. **Minute 2: Breathe.** Bring your attention to your breath. Feel the air going in and out. When your mind wanders (it will), gently bring it back.
3. **Minute 3: Expand.** Widen your attention to your whole body and the sounds around you. Then slowly open your eyes and continue your day.

## Tips
- Do it at the same time each day, for example after waking up or before studying.
- Wandering thoughts are not a mistake. Noticing them *is* the practice.
- Even one mindful breath during a stressful moment helps.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 2, ARRAY['mindfulness', 'calm', 'focus']::text[], 4, true),
('balancing-school-work-and-rest', 'Balancing School, Work and Rest', 'Ways to protect your energy when school, work and home all need you.', 'Self-Care & Wellness', 'article', $c$When school, work and family responsibilities pile up, rest is often the first thing we give up. But rest is what keeps you able to do everything else.

## Plan your week, not just your tasks
- List your fixed commitments first (classes, shifts, chores).
- Add your most important tasks next.
- Block real breaks and enough sleep, and treat them as seriously as deadlines.

## Set kind limits
- It's okay to say "I can't take that on right now."
- Ask for help early: a classmate, co-worker or family member may be able to share the load.
- Keep work and study away from your bed when possible, so your mind learns that bed means rest.

## Watch for burnout
Feeling constantly drained, detached or unmotivated, even after rest, can be a sign of burnout. Talk to someone you trust, and consider professional support if it continues.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 3, ARRAY['balance', 'school', 'work', 'burnout']::text[], 5, true),
('progressive-muscle-relaxation', 'Progressive Muscle Relaxation', 'Release tension by gently tensing and relaxing each part of your body.', 'Coping Skills', 'activity', $c$Stress often hides in the body as tight shoulders, a clenched jaw or tense hands. Progressive muscle relaxation helps you notice that tension and let it go.

## How to do it (about 10 minutes)
1. Sit or lie down somewhere quiet. Take three slow breaths.
2. **Feet:** curl your toes tightly for 5 seconds… then release for 10 seconds. Notice the difference.
3. **Legs:** tighten your calves and thighs for 5 seconds… then release.
4. **Stomach:** tighten your stomach muscles… then release.
5. **Hands and arms:** make fists and tense your arms… then release.
6. **Shoulders:** lift them toward your ears… then let them drop.
7. **Face:** scrunch your face… then relax your forehead, eyes and jaw.
8. Finish with a few slow breaths and notice how your body feels.

## Tips
- Tense firmly but not painfully. Skip any area that is injured.
- This is a good routine before sleep.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 4, ARRAY['relaxation', 'tension', 'sleep', 'body']::text[], 3, true),
('when-emotions-feel-overwhelming', 'When Emotions Feel Overwhelming', 'A step-by-step way to slow down when feelings become too much.', 'Coping Skills', 'article', $c$Sometimes emotions rise so fast that it's hard to think. In those moments, the goal isn't to make the feeling disappear but to get through it safely.

## Try S.T.O.P.
1. **Stop.** Pause what you're doing. Don't send that message or make that decision yet.
2. **Take a breath.** Breathe slowly in through your nose and out through your mouth, a few times.
3. **Observe.** What are you feeling? Where do you feel it in your body? Name it: "This is anger," "This is fear."
4. **Proceed.** Choose one helpful next step: step outside, drink water, call someone, or try [grounding](/resources/r/5-4-3-2-1-grounding-technique).

## Other things that can help
- Splash cool water on your face or hold something cold.
- Move your body: walk, stretch or shake out your hands.
- Write or say exactly what you feel without editing it.
- Remind yourself: "This feeling is strong, but it will pass."

## When to reach out
If you often feel overwhelmed, or if your emotions make you want to hurt yourself, please reach out right away. Open the [AI Crisis Companion](/crisis-companion) or call 911.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 3, ARRAY['emotions', 'anger', 'panic', 'overwhelm']::text[], 4, true),
('journaling-prompts-for-hard-days', 'Journaling Prompts for Hard Days', 'Gentle questions to help you sort through your thoughts and feelings.', 'Coping Skills', 'activity', $c$Writing or speaking your thoughts out loud can make them feel more manageable. You can use a notebook, your phone, or OpenUp's [Voice Journal](/voice-journal).

## Pick one prompt
- What is weighing on me most right now?
- What am I feeling, and where do I feel it in my body?
- What would I say to a friend going through the same thing?
- What is one small thing I can do for myself today?
- What helped me get through a hard time before?
- Three things that went okay today, even small ones, are…

## Tips
- There's no right or wrong way to journal. Spelling and grammar don't matter.
- Write for just 5 minutes. Stop whenever you want.
- If writing brings up painful feelings, take a break and try a calming activity.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 2, ARRAY['journaling', 'reflection', 'writing']::text[], 5, true),
('healthy-and-unhelpful-coping', 'Healthy Ways to Cope', 'Recognize coping habits that help in the long run, and those that make things harder.', 'Coping Skills', 'article', $c$Everyone copes with stress somehow. Some ways bring quick relief but cause problems later; others help you feel better over time.

## Coping that tends to help
- Talking with someone you trust.
- Physical activity, even a short walk.
- Creative outlets: music, drawing, cooking, writing.
- Prayer, meditation or quiet reflection.
- Solving one small part of the problem.
- Getting enough rest and regular meals.

## Coping that can make things harder
- Drinking alcohol or using substances to numb feelings.
- Isolating yourself from everyone for long periods.
- Endless scrolling to avoid thinking.
- Overworking to escape problems.

## Building your own coping list
1. Write down 5 things that help you feel even slightly better.
2. Keep the list somewhere easy to find, like your phone.
3. When you're struggling, pick one and try it for 10 minutes.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 3, ARRAY['coping', 'habits', 'stress']::text[], 6, true),
('who-doing-what-matters-in-times-of-stress', 'Doing What Matters in Times of Stress (WHO Guide)', $c$WHO's free illustrated self-help guide for managing stress, with practical skills you can use in a few minutes a day.$c$, 'Coping Skills', 'guide', $c$**Doing What Matters in Times of Stress: An Illustrated Guide** is a free self-help book from the World Health Organization. It teaches practical skills for coping with stress, and can be used on its own or with WHO's accompanying audio exercises.

## What you'll find
- An illustrated guide you can download as a PDF from WHO.
- Audio exercises, available in several languages, on the same WHO page.

The guide is published by WHO. OpenUp links to it and does not host a copy.$c$, 'World Health Organization', 'World Health Organization', 'https://www.who.int/publications/i/item/9789240003927', 'https://www.who.int/publications/i/item/9789240003927', NULL, NULL, '2020-04-29', NULL, ARRAY['stress', 'self-help', 'who', 'guide']::text[], 7, true),
('understanding-anxiety', 'Understanding Anxiety', 'What anxiety is, how it can feel, and what helps.', 'Understanding Mental Health', 'article', $c$Feeling anxious sometimes is part of being human. It's your body's alarm system, helping you prepare for challenges. Anxiety becomes a problem when the alarm goes off too often, too strongly, or when there's no real danger.

## What anxiety can feel like
- Constant worry that's hard to control.
- Feeling restless, tense or on edge.
- A fast heartbeat, sweating, shaking or shortness of breath.
- Trouble sleeping or concentrating.
- Avoiding places or situations because of fear.

## What we know
According to the World Health Organization, anxiety disorders are among the most common mental health conditions in the world, and highly effective treatments exist. Yet many people who need care never receive it.

## What can help
- Learning calming skills like [4-7-8 breathing](/resources/r/4-7-8-breathing-exercise) and [grounding](/resources/r/5-4-3-2-1-grounding-technique).
- Regular sleep, movement and less caffeine.
- Talking with someone you trust.
- Psychological therapy with a trained professional.

## When to seek support
If anxiety lasts for weeks, makes daily life hard, or causes panic attacks, talking with a psychologist can help. You can also check in with OpenUp's [Mental Health Assessment](/assessment).

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp, based on WHO', 'https://www.who.int/news-room/fact-sheets/detail/anxiety-disorders', NULL, NULL, NULL, '2026-12-04', 4, ARRAY['anxiety', 'worry', 'panic']::text[], 1, true),
('understanding-depression', 'Understanding Depression', 'Depression is more than sadness. Learn the signs and know that help works.', 'Understanding Mental Health', 'article', $c$Everyone feels sad or down sometimes. Depression is different: it is a low mood or loss of interest that lasts most of the day, nearly every day, for at least two weeks, and makes everyday life harder.

## Common signs
- Feeling sad, empty or hopeless most of the time.
- Losing interest in things you used to enjoy.
- Changes in sleep or appetite.
- Feeling very tired or low on energy.
- Difficulty concentrating or making decisions.
- Feeling worthless or guilty.
- Thoughts of death or suicide.

## What we know
The World Health Organization describes depression as a common mental health condition, and notes that effective treatments exist for mild, moderate and severe depression, starting with psychological treatment.

## What can help
- Staying connected with people you trust, even briefly.
- Small, regular routines: meals, sleep, a short walk.
- Doing one small activity you used to enjoy, even if you don't feel like it yet.
- Talking with a psychologist or doctor.

## If you're thinking of ending your life
Please reach out now. Call 911 or the NCMH Crisis Hotline (1553), or open the [AI Crisis Companion](/crisis-companion). You deserve support.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp, based on WHO', 'https://www.who.int/news-room/fact-sheets/detail/depression', NULL, NULL, NULL, '2026-12-04', 4, ARRAY['depression', 'sadness', 'low mood']::text[], 2, true),
('recognizing-emotional-stress', 'Recognizing Emotional Stress', 'Early signs that stress is affecting your emotions, and what to do about it.', 'Understanding Mental Health', 'article', $c$Emotional stress builds up slowly, so it's easy to miss until it feels heavy. Learning your early signs helps you respond sooner.

## Signs to watch for
- Feeling irritable, tearful or on edge over small things.
- Losing interest in friends or hobbies.
- Feeling numb or "running on autopilot".
- Trouble sleeping, or sleeping much more than usual.
- Headaches, stomach problems or tense muscles.
- Relying more on coffee, alcohol, or your phone to get through the day.

## What to do
1. **Name it.** Saying "I'm stressed" is the first step to doing something about it.
2. **Track it.** Use the [Mood Tracker](/mood-tracker) to spot patterns.
3. **Lighten the load.** Choose one thing you can postpone, delegate or drop.
4. **Reach out.** Talk to someone you trust, or a professional if it continues.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 3, ARRAY['stress', 'signs', 'emotions']::text[], 3, true),
('understanding-loneliness', 'Understanding Loneliness', 'Why loneliness happens, even around people, and small ways to reconnect.', 'Understanding Mental Health', 'article', $c$Loneliness is the feeling that your connections with others aren't what you need them to be. You can feel lonely even when you're surrounded by family, classmates or co-workers.

## Why it matters
Loneliness is painful, and when it lasts it can affect sleep, mood and motivation. It's also very common, so you are not alone in feeling alone.

## Small steps to reconnect
- Send a short message to someone you haven't talked to in a while.
- Join a group activity: a church group, sports, a class, or OpenUp's [Group Sessions](/group-counseling).
- Volunteer in your barangay. Helping others builds connection.
- Say yes to one small invitation, even if you leave early.
- Share a kind word in OpenUp's [Testimonials](/community).

## Be patient with yourself
Building closeness takes time. Start small, and notice moments of connection, however brief.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 3, ARRAY['loneliness', 'connection', 'isolation']::text[], 4, true),
('emotional-regulation-basics', 'Emotional Regulation Basics', 'How to understand your emotions and respond to them instead of reacting.', 'Understanding Mental Health', 'article', $c$Emotional regulation is the ability to notice your feelings, understand them, and choose how to respond. It doesn't mean hiding or ignoring emotions. All feelings are valid.

## Three building blocks
1. **Awareness:** notice what you feel and where you feel it in your body.
2. **Understanding:** ask what the feeling is telling you. Anger may signal that a limit was crossed; sadness may signal a loss.
3. **Response:** choose an action that fits your values, not just the strongest urge.

## Everyday practices
- Name your emotions with specific words ("disappointed," "nervous," "lonely").
- Take a pause before replying when you're upset.
- Care for your body. Hunger and tiredness make emotions stronger.
- Practice calming skills when you're calm, so they're ready when you need them.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 3, ARRAY['emotions', 'regulation', 'self-awareness']::text[], 5, true),
('breaking-mental-health-stigma', 'Breaking Mental Health Stigma', $c$Mental health is health. Here's how we can talk about it more openly.$c$, 'Understanding Mental Health', 'article', $c$Many people stay silent about their struggles because they fear being judged, called "weak," or labelled. This stigma can stop people from getting help that works.

## Mental health is a right
The Philippine Mental Health Act (Republic Act No. 11036) affirms the basic right of all Filipinos to mental health, and calls for mental health services and awareness programs across the country.

## What you can do
- **Use kind words.** Avoid labels like "baliw" or "praning" when talking about people.
- **Listen without judging** when someone shares.
- **Share facts:** mental health conditions are common and treatable.
- **Be open about your own self-care**, if you feel comfortable.
- **Seeking help is strength.** Talking to a psychologist is like seeing a doctor for any other health concern.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp, referencing Republic Act No. 11036', 'https://lawphil.net/statutes/repacts/ra2018/ra_11036_2018.html', NULL, NULL, NULL, '2026-12-04', 3, ARRAY['stigma', 'rights', 'mental health act']::text[], 6, true),
('knowing-when-to-seek-support', 'Knowing When Extra Support May Help', 'Signs that it may be time to talk with a professional, and how to start.', 'Understanding Mental Health', 'article', $c$Self-care is powerful, but sometimes it isn't enough on its own, and that's okay. Reaching out is a sign of strength.

## It may be time to talk to a professional if…
- Difficult feelings last for more than two weeks.
- You find it hard to do daily tasks like school, work or chores.
- Your sleep, appetite or energy have changed a lot.
- You're using alcohol or other substances to cope.
- Friends or family are worried about you.
- You have thoughts of hurting yourself.

## How to start
1. Take OpenUp's [Mental Health Assessment](/assessment) to understand how you've been feeling.
2. [Book a session](/booking) with a licensed psychologist on OpenUp.
3. Browse [Find Mental Health Support](/resources/c/find-support) for other services.

## If you're in danger now
Call 911 or the NCMH Crisis Hotline (1553), or open the [AI Crisis Companion](/crisis-companion).

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 3, ARRAY['support', 'psychologist', 'help-seeking']::text[], 7, true),
('voicesofhope-he-saved-my-life-twice', '#VoicesOfHope: He Saved My Life Twice', $c$A personal story shared through MentalHealthPH's #VoicesOfHope campaign. Read it in full on their website.$c$, 'Stories of Hope', 'story', $c$This is a real, personal story published by **MentalHealthPH** as part of **#VoicesOfHope**, a campaign of user-submitted stories that give faces to people living with mental health challenges.

Out of respect for the writer and their story, OpenUp doesn't copy or summarize it here. Please read it in full on MentalHealthPH's website.

> Some stories talk about difficult experiences. Read at your own pace, and take a break if you need to.$c$, 'Shared via #VoicesOfHope', 'MentalHealthPH', 'https://mentalhealthph.org/voicesofhope-he-saved-my-life-twice/', 'https://mentalhealthph.org/voicesofhope-he-saved-my-life-twice/', NULL, NULL, NULL, 1, ARRAY['voices of hope', 'personal story', 'resilience']::text[], 1, true),
('voicesofhope-my-adventure-of-life', '#VoicesOfHope: My Adventure of Life', $c$A personal story shared through MentalHealthPH's #VoicesOfHope campaign. Read it in full on their website.$c$, 'Stories of Hope', 'story', $c$This is a real, personal story published by **MentalHealthPH** as part of **#VoicesOfHope**, a campaign of user-submitted stories that give faces to people living with mental health challenges.

Out of respect for the writer and their story, OpenUp doesn't copy or summarize it here. Please read it in full on MentalHealthPH's website.

> Some stories talk about difficult experiences. Read at your own pace, and take a break if you need to.$c$, 'Shared via #VoicesOfHope', 'MentalHealthPH', 'https://mentalhealthph.org/voicesofhope-my-adventure-of-life/', 'https://mentalhealthph.org/voicesofhope-my-adventure-of-life/', NULL, NULL, NULL, 1, ARRAY['voices of hope', 'personal story', 'resilience']::text[], 2, true),
('voicesofhope-depressed-but-still-here', '#VoicesOfHope: Depressed But Still Here', $c$A personal story shared through MentalHealthPH's #VoicesOfHope campaign. Read it in full on their website.$c$, 'Stories of Hope', 'story', $c$This is a real, personal story published by **MentalHealthPH** as part of **#VoicesOfHope**, a campaign of user-submitted stories that give faces to people living with mental health challenges.

Out of respect for the writer and their story, OpenUp doesn't copy or summarize it here. Please read it in full on MentalHealthPH's website.

> Some stories talk about difficult experiences. Read at your own pace, and take a break if you need to.$c$, 'Shared via #VoicesOfHope', 'MentalHealthPH', 'https://mentalhealthph.org/voicesofhope-depressed-but-still-here/', 'https://mentalhealthph.org/voicesofhope-depressed-but-still-here/', NULL, NULL, NULL, 1, ARRAY['voices of hope', 'personal story', 'resilience']::text[], 3, true),
('40-seconds-of-hope', '#40SecondsOfHope Messages', 'A collection of 40-second messages of kindness and hope, from MentalHealthPH.', 'Stories of Hope', 'video', $c$**#40SecondsOfHope** is a MentalHealthPH campaign: a collection of short, 40-second messages of kindness and hope from different people.

Watch the messages on MentalHealthPH's website.$c$, 'MentalHealthPH', 'MentalHealthPH', 'https://mentalhealthph.org/campaigns/40secondsofhope/', 'https://mentalhealthph.org/campaigns/40secondsofhope/', NULL, NULL, NULL, 1, ARRAY['hope', 'encouragement', 'messages']::text[], 4, true),
('gentle-reminders-for-hard-days', 'Gentle Reminders for Hard Days', 'Encouraging words from the OpenUp team for when you need them most.', 'Stories of Hope', 'article', $c$These are messages from the OpenUp team, not personal testimonials. Come back to them whenever you need a reminder.

## When everything feels heavy
- You don't have to have it all figured out today.
- Rest is not giving up. It's how you keep going.
- Your feelings are valid, even the ones that are hard to explain.

## When you feel alone
- Many people are quietly going through something similar.
- Reaching out is brave, not weak.
- There are people ready to listen, on OpenUp and in your community.

## When progress feels slow
- Small steps still move you forward.
- A hard day doesn't erase the progress you've made.
- Healing is not a straight line, and that's okay.

> If you're having thoughts of harming yourself, please reach out now: call 911 or the NCMH Crisis Hotline (1553), or open the [AI Crisis Companion](/crisis-companion).$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 2, ARRAY['encouragement', 'hope', 'reminders']::text[], 5, true),
('openup-community-stories', 'Testimonials from OpenUp Residents', $c$Read encouragement and experiences that residents chose to share in OpenUp's Testimonials.$c$, 'Stories of Hope', 'link', $c$OpenUp's **Testimonials** page holds messages and experiences that residents have chosen to post publicly. Each one is shared by the person who wrote it.

You can read them, and share your own if you'd like.$c$, 'OpenUp Wellness Team', 'OpenUp Testimonials', NULL, '/community', NULL, NULL, '2026-12-04', NULL, ARRAY['testimonials', 'stories', 'encouragement']::text[], 6, true),
('how-to-listen-without-judging', 'How to Listen Without Judging', 'Simple listening skills that help someone feel heard and understood.', 'For Family & Friends', 'article', $c$Often the most helpful thing you can do for someone who's struggling is simply to listen, without rushing to fix, advise or judge.

## Listening skills
1. **Give your full attention.** Put your phone away and face them.
2. **Let silences happen.** Pauses give them time to find their words.
3. **Reflect back.** "It sounds like you've been feeling really alone lately."
4. **Ask open questions.** "How have things been for you?" rather than "Are you okay?"
5. **Validate.** "That makes sense," "Anyone would find that hard."

## Avoid
- "Others have it worse."
- "Just think positive."
- Turning the conversation to your own problems.
- Giving advice they didn't ask for.

## Ending the conversation
Thank them for sharing, ask what would help, and let them know you're there to talk again.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 3, ARRAY['listening', 'communication', 'support']::text[], 2, true),
('signs-someone-may-be-struggling', 'Recognizing Signs of Emotional Distress', 'Changes to look out for in a friend or family member.', 'For Family & Friends', 'article', $c$People who are struggling don't always say it directly. Changes in how they act can be a sign that they need support.

## Changes to notice
- Withdrawing from family, friends or activities they used to enjoy.
- Big changes in sleep, appetite or energy.
- Seeming unusually sad, anxious, irritable or "flat."
- Drinking more alcohol or using substances.
- Falling behind at school or work.
- Talking about feeling hopeless, trapped or like a burden.

## Urgent warning signs
Get help immediately if someone:
- Talks about wanting to die or to hurt themselves.
- Is looking for ways to end their life.
- Gives away belongings or says goodbye.

> In an emergency, call 911 or the NCMH Crisis Hotline (1553). Don't leave the person alone.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 3, ARRAY['warning signs', 'distress', 'family']::text[], 3, true),
('what-to-say-to-someone-who-needs-support', 'What to Say to Someone Who Needs Support', 'Words that open the door, and words that can close it.', 'For Family & Friends', 'article', $c$Starting a conversation about mental health can feel awkward. You don't need perfect words, just care and honesty.

## Ways to start
- "I've noticed you seem a bit down lately. How are you really doing?"
- "I'm here if you want to talk, now or anytime."
- "You don't have to explain everything. I just want to check on you."

## Helpful things to say
- "Thank you for telling me."
- "That sounds really hard."
- "You're not alone in this."
- "What would help right now?"

## Things to avoid
- "It's all in your head."
- "You're just being dramatic."
- "Pray harder" or "be strong" as the only response.

## Choose the right moment
Find a quiet, private time. Walking or doing an activity together can make talking easier.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 3, ARRAY['communication', 'conversation', 'support']::text[], 4, true),
('helping-someone-seek-support', 'Helping Someone Seek Professional Support', 'How to gently encourage a loved one to get help, and support them through it.', 'For Family & Friends', 'article', $c$Encouraging someone to see a professional can feel delicate. Here's how to do it with respect.

## Gently suggest it
- Share what you've noticed and why you care.
- Explain that talking to a psychologist is normal and confidential.
- Respect their pace. They may need time to think about it.

## Make it easier
1. Help them find options: [OpenUp psychologists](/booking) or [other services](/resources/c/find-support).
2. Offer to help them book, or to sit with them during an online session if they want.
3. Check in afterwards: "How did it go?"

## If they say no
Keep the door open, stay connected, and bring it up again later. If their safety is at risk, get help right away even if they don't agree.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 3, ARRAY['help-seeking', 'psychologist', 'family']::text[], 5, true),
('caring-for-yourself-while-supporting-others', 'Caring for Yourself While Supporting Others', 'Supporting someone is meaningful, and it can be tiring. Your well-being matters too.', 'For Family & Friends', 'article', $c$Being there for someone who's struggling is an act of love, but it can also leave you drained, worried or overwhelmed.

## Look after yourself
- Keep your own routines: meals, sleep and time for things you enjoy.
- Share the load with other family members or friends.
- Set boundaries. You can care deeply and still say "I need a break."
- Talk to someone about how *you* feel.

## Remember
You are not responsible for "fixing" another person. Your role is to support, while professionals help with treatment.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 2, ARRAY['caregiver', 'self-care', 'boundaries']::text[], 6, true),
('mentalhealthph-support-for-others', 'Support for Others (MentalHealthPH)', 'More guides from MentalHealthPH on supporting the people around you.', 'For Family & Friends', 'link', $c$MentalHealthPH, a Philippine non-profit organization, has a section of its website dedicated to supporting others: friends, family and people in your community.

Visit their website to read more.$c$, 'MentalHealthPH', 'MentalHealthPH', 'https://mentalhealthph.org/support-for-others/', 'https://mentalhealthph.org/support-for-others/', NULL, NULL, NULL, 1, ARRAY['support', 'mentalhealthph']::text[], 7, true),
('your-first-counseling-session', 'What to Expect in Your First Counseling Session', 'A simple walkthrough so your first session feels less uncertain.', 'Find Mental Health Support', 'article', $c$Feeling nervous before your first counseling session is completely normal. Knowing what to expect can help.

## Before the session
- Find a quiet, private place if it's online.
- Think about what you'd like to talk about. A few notes are enough.
- It's okay if you don't know where to start.

## During the session
1. The psychologist will explain confidentiality and its limits.
2. They'll ask what brings you in, and about your background.
3. You'll talk together about your goals.
4. You can ask questions anytime, including about their approach.

## After the session
It's normal to feel tired or emotional. Give yourself some quiet time. It may take a few sessions to feel comfortable, and that's okay.

Ready? [Book a session on OpenUp](/booking).$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 3, ARRAY['counseling', 'first session', 'psychologist']::text[], 1, true),
('choosing-mental-health-support', 'Choosing the Right Kind of Support', 'Psychologist, psychiatrist, counselor or hotline? A quick guide.', 'Find Mental Health Support', 'article', $c$There are different kinds of mental health support. Knowing the difference helps you choose.

## Types of support
- **Crisis hotlines:** immediate, free emotional support over the phone, any time of day.
- **Psychologists:** assess and provide talk therapy (psychotherapy) and psychological testing.
- **Psychiatrists:** medical doctors who can diagnose and prescribe medication.
- **Guidance counselors:** support students at school.
- **Support groups:** people with similar experiences supporting each other.

## Questions to ask a service
- Is it face-to-face, online, or both?
- How much does it cost? Is it free, PhilHealth-accredited, or covered by HMO?
- What are the schedule and waiting time?

> Always call ahead to confirm fees and schedules. They can change.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 3, ARRAY['psychologist', 'psychiatrist', 'hotline', 'options']::text[], 2, true),
('world-suicide-prevention-day', 'World Suicide Prevention Day (September 10)', 'A yearly day to raise awareness that suicide can be prevented.', 'Community & Activities', 'article', $c$**September 10** is World Suicide Prevention Day. It is organized by the International Association for Suicide Prevention (IASP) and co-sponsored by the World Health Organization, to raise awareness that suicide can be prevented.

## Ways to take part
- Check in with someone you care about.
- Learn the [warning signs of distress](/resources/r/signs-someone-may-be-struggling).
- Share accurate, hopeful information, not graphic details.
- Join or organize an awareness activity in your school or barangay.

> If you or someone you know is in danger, call 911 or the NCMH Crisis Hotline (1553).$c$, 'OpenUp Wellness Team', 'World Health Organization', 'https://www.who.int/campaigns/world-suicide-prevention-day', NULL, NULL, NULL, '2026-12-04', 2, ARRAY['awareness', 'suicide prevention', 'campaign']::text[], 1, true),
('usaptayo-tweetchat', '#UsapTayo Conversations', $c$MentalHealthPH's regular online conversations on mental health, held on the 10th, 20th and 30th of the month.$c$, 'Community & Activities', 'link', $c$**#UsapTayo** is a regular online conversation (tweetchat) organized by MentalHealthPH on the 10th, 20th and 30th of each month. It aims to end stigma around mental health and to prevent suicide.

See MentalHealthPH's website for topics and how to join.$c$, 'MentalHealthPH', 'MentalHealthPH', 'https://mentalhealthph.org/campaigns/usaptayo/', 'https://mentalhealthph.org/campaigns/usaptayo/', NULL, NULL, NULL, 1, ARRAY['campaign', 'online', 'conversation']::text[], 2, true),
('mhtalks-series', '#MHTalks Live-Streamed Series', 'A four-part MentalHealthPH series on caring for mental health through Self, Society and Systems.', 'Community & Activities', 'video', $c$**#MHTalks** is a four-part, live-streamed series by MentalHealthPH about caring for one's mental health through actions at three levels: **Self, Society and Systems**.

Watch or learn more on MentalHealthPH's website.$c$, 'MentalHealthPH', 'MentalHealthPH', 'https://mentalhealthph.org/campaigns/mhtalks/', 'https://mentalhealthph.org/campaigns/mhtalks/', NULL, NULL, NULL, 1, ARRAY['talks', 'education', 'campaign']::text[], 3, true),
('mentalhealthph-get-involved', 'Volunteer and Get Involved (MentalHealthPH)', 'Ways to volunteer and support mental health advocacy in the Philippines.', 'Community & Activities', 'link', 'MentalHealthPH is a private, non-stock, non-profit organization working on mental health awareness in the Philippines. Their **Get Involved** page lists ways to volunteer and support their work.', 'MentalHealthPH', 'MentalHealthPH', 'https://mentalhealthph.org/get-involved/', 'https://mentalhealthph.org/get-involved/', NULL, NULL, NULL, 1, ARRAY['volunteer', 'advocacy']::text[], 4, true),
('openup-group-sessions', 'Join an OpenUp Group Session', 'Small group sessions led by licensed psychologists, open to residents.', 'Community & Activities', 'link', $c$OpenUp's **Group Sessions** are guided by licensed psychologists. They are a safe space to learn, share and feel less alone with others who understand.

See upcoming sessions and reserve your seat on the Group Sessions page.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, '/group-counseling', NULL, NULL, '2026-12-04', NULL, ARRAY['group', 'workshop', 'psychologist']::text[], 5, true),
('barangay-wellness-activity-ideas', 'Ideas for Community Wellness Activities', 'Simple activities a barangay, school or youth group can organize to promote mental health.', 'Community & Activities', 'activity', $c$Mental health awareness grows when communities do things together. Here are simple ideas that don't need a big budget.

## Activity ideas
- **Wellness walk:** a morning walk around the barangay, ending with a short talk on stress.
- **Kwentuhan circle:** a safe, guided sharing circle for youth or parents.
- **Self-care booth:** share breathing and grounding cards at community events.
- **Art and music night:** creative expression for all ages.
- **Awareness day:** mark World Suicide Prevention Day (September 10) with a talk and a list of local hotlines.

## Keep it safe
- Invite a trained professional to lead discussions about suicide or trauma.
- Always share crisis hotline numbers.
- Respect privacy. Nobody should be pressured to share.

> This guide is general wellness information written by the OpenUp team. It is not a diagnosis or a replacement for professional care. If you are in danger or thinking of harming yourself, call 911 or the NCMH Crisis Hotline (1553), or open the AI Crisis Companion.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, NULL, '2026-12-04', 3, ARRAY['community', 'barangay', 'awareness', 'ideas']::text[], 6, true),
('who-i-had-a-black-dog', '"I Had a Black Dog, His Name Was Depression" (WHO)', 'A short animated video about living with depression and recovering from it, featured by WHO.', 'Videos & Audio', 'video', $c$A short animated video about depression, featured in the "Videos" section of the World Health Organization's depression fact sheet. It uses the image of a "black dog" to describe what living with depression can feel like, and shows that recovery is possible.$c$, 'World Health Organization', 'World Health Organization', 'https://www.who.int/news-room/fact-sheets/detail/depression', 'https://www.youtube.com/watch?v=XiCrniLQGYc', 'https://www.youtube-nocookie.com/embed/XiCrniLQGYc', NULL, NULL, 1, ARRAY['depression', 'video', 'who']::text[], 1, true),
('who-living-with-a-black-dog', '"Living with a Black Dog" (WHO)', 'A companion video on caring for someone with depression, and for yourself, featured by WHO.', 'Videos & Audio', 'video', $c$A short animated video about supporting someone who lives with depression, featured in the "Videos" section of the World Health Organization's depression fact sheet.$c$, 'World Health Organization', 'World Health Organization', 'https://www.who.int/news-room/fact-sheets/detail/depression', 'https://www.youtube.com/watch?v=2VRRx7Mtep8', 'https://www.youtube-nocookie.com/embed/2VRRx7Mtep8', NULL, NULL, 1, ARRAY['depression', 'caregiver', 'video', 'who']::text[], 2, true),
('who-doing-what-matters-audio', 'Stress Management Audio Exercises (WHO)', $c$WHO's audio exercises that accompany the "Doing What Matters in Times of Stress" guide, in several languages.$c$, 'Videos & Audio', 'audio', 'The World Health Organization offers **audio exercises** to go with its self-help guide, *Doing What Matters in Times of Stress*. You can find them, in several languages, in the "Audio exercises" section of the WHO publication page.', 'World Health Organization', 'World Health Organization', 'https://www.who.int/publications/i/item/9789240003927', 'https://www.who.int/publications/i/item/9789240003927', NULL, NULL, '2020-04-29', 1, ARRAY['audio', 'stress', 'who']::text[], 3, true),
('guided-breathing-478', 'Guided 4-7-8 Breathing', 'Follow an animated circle, with optional spoken cues, through four calming breaths.', 'Videos & Audio', 'audio', $c$Follow the circle: breathe in as it grows, hold while it pauses, and breathe out slowly as it shrinks. Turn on **voice guidance** if you'd like spoken cues.

Prefer reading? See the [4-7-8 Breathing Exercise](/resources/r/4-7-8-breathing-exercise) guide.$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, 'breathing-478', '2026-12-04', 2, ARRAY['breathing', 'calm', 'guided', 'audio']::text[], 4, true),
('guided-grounding-54321', 'Guided 5-4-3-2-1 Grounding', 'A step-by-step guided grounding exercise, with optional spoken cues.', 'Videos & Audio', 'audio', $c$Go through each step at your own pace. Tap **Next** when you're ready. Turn on **voice guidance** if you'd like each step read aloud.

Prefer reading? See [The 5-4-3-2-1 Grounding Technique](/resources/r/5-4-3-2-1-grounding-technique).$c$, 'OpenUp Wellness Team', 'OpenUp', NULL, NULL, NULL, 'grounding-54321', '2026-12-04', 3, ARRAY['grounding', 'anxiety', 'guided', 'audio']::text[], 5, true)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO "Support_Directory" (name, categories, classification, payment, is_free, mode, services, region, province, city, address, phones, email, website, facebook, hours, notes, source_name, source_url, last_verified) VALUES
('NCMH Crisis Hotline (National Center for Mental Health)', ARRAY['crisis_hotline']::text[], 'government', ARRAY['Free']::text[], true, 'phone', ARRAY['Crisis support', 'Suicide prevention']::text[], 'Nationwide', NULL, NULL, NULL, ARRAY['1553', '(02) 7-989-8727', '0917-899-8727']::text[], NULL, NULL, NULL, '24/7', 'For people with mental health problems, in crisis, or at risk of suicide. Luzon-wide landlines are toll-free. The service is free, but your network may charge for the call.', 'MentalHealthPH validated directory', 'https://mentalhealthph.org/help/', '2026-12-04'),
('Chong Hua Hospital – Cebu City', ARRAY['hospital']::text[], 'private', ARRAY['PhilHealth Accredited']::text[], false, 'face_to_face', ARRAY['Consultation', 'Counseling/Therapy', 'Medication']::text[], 'Region VII – Central Visayas', 'Cebu', 'Cebu City', 'Don Mariano Cui Street corner J. Llorente Street, Brgy. Capitol Site, Cebu City, Cebu', ARRAY['+63 32 255 8000']::text[], 'info@chonghua.com.ph', 'https://www.chonghua.com.ph/', 'https://www.facebook.com/ChongHuaHospital/', NULL, NULL, 'MentalHealthPH validated directory', 'https://mentalhealthph.org/directory/listing/chong-hua-hospital-cebu-city/', '2026-12-04'),
('RBE Psychological Services', ARRAY['clinic']::text[], 'private', ARRAY['Out of pocket']::text[], false, 'hybrid', ARRAY['Consultation', 'Counseling/Therapy', 'Psychological Assessment', 'Drug rehabilitation', 'In-patient Admission', 'Training', 'Advocacy Building']::text[], 'Region VII – Central Visayas', 'Cebu', 'Mandaue City', 'Sotero B. Cabahug, Mandaue City, Cebu 6014', ARRAY['0917 891 5647']::text[], 'rbe.psychologicalservices@gmail.com', 'https://rbepsychologicalservices.com/', 'https://web.facebook.com/rbe.psychologicalservices/', NULL, NULL, 'MentalHealthPH validated directory', 'https://mentalhealthph.org/directory/listing/rbe-psychological-services-2/', '2026-12-04'),
('Gestalt Neuropsychological and Psychological Services – Tagbilaran, Bohol Branch', ARRAY['online', 'clinic']::text[], 'private', ARRAY['Free']::text[], true, 'hybrid', ARRAY['Consultation', 'Counseling/Therapy', 'Psychological Assessment']::text[], 'Region VII – Central Visayas', 'Bohol', 'Tagbilaran City', 'Enerio St., Tagbilaran City, Bohol', ARRAY['0948 665 2683']::text[], 'gpsbohol@gmail.com', NULL, NULL, NULL, NULL, 'MentalHealthPH validated directory', 'https://mentalhealthph.org/directory/listing/gestalt-neuropsychological-and-psychological-services-tagbiliran-bohol-branch/', '2026-12-04'),
('Bohol Island Psychological Center', ARRAY['clinic']::text[], 'private', ARRAY['Out of pocket']::text[], false, 'face_to_face', ARRAY['Consultation', 'Counseling/Therapy', 'Psychological Assessment']::text[], 'Region VII – Central Visayas', 'Bohol', 'Tagbilaran City', 'Room 315, 3rd floor, ACE Medical Center, 0368 CPG Avenue, Mansasa District, Tagbilaran City, Bohol', '{}'::text[], 'bipcenter.services@gmail.com', NULL, 'https://web.facebook.com/BIPsychologicalCenter.official/', NULL, NULL, 'MentalHealthPH validated directory', 'https://mentalhealthph.org/directory/listing/bohol-island-psychological-center/', '2026-12-04'),
('CHO Taguig – Mental Health Clinic and Online Service', ARRAY['crisis_hotline', 'online', 'government_service']::text[], 'government', ARRAY['Free']::text[], true, 'hybrid', ARRAY['Consultation', 'Counseling/Therapy', 'Medication', 'Psychological Assessment', 'Information Dissemination']::text[], 'NCR – National Capital Region', 'Metro Manila', 'Taguig City', 'Lakeshore, C6, Lower Bicutan, Taguig City', ARRAY['+63 929 521 8373', '+63 967 039 3456']::text[], 'mhptaguig@gmail.com', NULL, 'https://web.facebook.com/taguigcity', NULL, NULL, 'MentalHealthPH validated directory', 'https://mentalhealthph.org/directory/listing/cho-taguig-mental-health-clinic-and-online-service/', '2026-12-04'),
('Mariveles Mental Wellness and General Hospital', ARRAY['hospital', 'online', 'government_service']::text[], 'government', ARRAY['Free']::text[], true, 'hybrid', ARRAY['Consultation', 'Counseling/Therapy', 'Emergency Services', 'In-patient Admission', 'Medication', 'Psychological Assessment']::text[], 'Region III – Central Luzon', 'Bataan', 'Mariveles', 'P. Monroe St., Brgy. Poblacion, Mariveles, Bataan', '{}'::text[], 'mail@mmwgh.gov.ph', 'https://www.mmwgh.gov.ph/', 'https://www.facebook.com/MMWGH', NULL, NULL, 'MentalHealthPH validated directory', 'https://mentalhealthph.org/directory/listing/mariveles-mental-wellness-and-general-hospital/', '2026-12-04'),
('Gestalt Psychological Services – Quezon City Branch', ARRAY['online', 'clinic']::text[], 'private', ARRAY['Free']::text[], true, 'hybrid', ARRAY['Consultation', 'Counseling/Therapy', 'Psychological Assessment']::text[], 'NCR – National Capital Region', 'Metro Manila', 'Quezon City', '2/F CCS Building, 111 Road 8 corner Road 1, Barangay Bagong Pag-asa, Quezon City 1105', '{}'::text[], 'gestalt.psycheqc@gmail.com', NULL, 'https://www.facebook.com/gestaltpsych.qc/', NULL, NULL, 'MentalHealthPH validated directory', 'https://mentalhealthph.org/directory/listing/gestalt-psychological-sevices-quezon-city-branch-2/', '2026-12-04'),
('MHPro Counseling and Well-Being Center Inc.', ARRAY['online', 'clinic']::text[], 'private', ARRAY['Out of pocket']::text[], false, 'hybrid', ARRAY['Consultation', 'Counseling/Therapy', 'Psychological Assessment', 'Training']::text[], 'NCR – National Capital Region', 'Metro Manila', 'Manila', 'Tower B, Unit 1F Suntrust Adriatico Gardens Condominium, Adriatico St., Brgy 719, Malate, Manila', '{}'::text[], 'wellbeing@mhprocenter.com', NULL, 'https://www.facebook.com/MHProCenterInc/', NULL, NULL, 'MentalHealthPH validated directory', 'https://mentalhealthph.org/directory/listing/mhpro-counseling-and-well-being-center-inc/', '2026-12-04'),
('UGAT Foundation', ARRAY['organization', 'clinic']::text[], 'non_profit', ARRAY['Out of pocket']::text[], false, 'hybrid', ARRAY['Counseling/Therapy', 'Training', 'Advocacy Building', 'Information Dissemination']::text[], 'NCR – National Capital Region', 'Metro Manila', 'Quezon City', '2/F ISO Annex, Social Development Complex, Ateneo de Manila University, Loyola Heights, Quezon City 1108', '{}'::text[], 'ugatfoundationinc@gmail.com', 'http://ugat-foundation.blogspot.com/', NULL, NULL, NULL, 'MentalHealthPH validated directory', 'https://mentalhealthph.org/directory/listing/ugat-foundation/', '2026-12-04'),
('AMT Psych Consult Clinic', ARRAY['online', 'clinic']::text[], 'private', ARRAY['Out of pocket']::text[], false, 'hybrid', ARRAY['Consultation', 'Counseling/Therapy', 'Psychological Assessment']::text[], 'Region III – Central Luzon', 'Pampanga', 'San Fernando', '3rd floor ALECEL Building, MacArthur Hwy, Telabastagan, San Fernando, Pampanga 2000', ARRAY['0923 251 2229']::text[], 'amtpsychologicalconsultacy@gmail.com', NULL, 'https://www.facebook.com/amtpsychconsult/', NULL, NULL, 'MentalHealthPH validated directory', 'https://mentalhealthph.org/directory/listing/amt-psych-consult-clinic/', '2026-12-04'),
('Espada Psychological Consultancy', ARRAY['online', 'clinic']::text[], 'private', ARRAY['Out of pocket']::text[], false, 'hybrid', ARRAY['Consultation', 'Counseling/Therapy', 'Psychological Assessment', 'Training', 'Advocacy Building']::text[], 'Region III – Central Luzon', 'Pampanga', 'Angeles City', '598 Doctors Medical Offices Building, Room 5, 2nd Floor, Sto. Entierro Street, Brgy. Sto. Cristo, Angeles City, Pampanga', '{}'::text[], 'info@epsychconsult.com', 'https://www.espadapc.com/', NULL, NULL, NULL, 'MentalHealthPH validated directory', 'https://mentalhealthph.org/directory/listing/espada-psychological-consultancy-2/', '2026-12-04'),
('Psycli-Nik Psychological Assessment and Intervention Center', ARRAY['online', 'clinic']::text[], 'private', ARRAY['Out of pocket']::text[], false, 'hybrid', ARRAY['Consultation', 'Counseling/Therapy', 'Psychological Assessment', 'Training']::text[], 'Region IX – Zamboanga Peninsula', 'Zamboanga del Sur', 'Zamboanga City', 'Zamboanga Puericulture Center, 3rd floor Medical Arts Building, La Purisima St., Zamboanga City', '{}'::text[], 'Psyclinik06@gmail.com', NULL, 'https://www.facebook.com/people/Psycli-Nik/100063617302058/', NULL, NULL, 'MentalHealthPH validated directory', 'https://mentalhealthph.org/directory/listing/psycli-nik-psychological-assessment-and-intervention-center/', '2026-12-04')
ON CONFLICT (name) DO NOTHING;
