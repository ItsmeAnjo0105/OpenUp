import { useState, useRef, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { IconHistory, IconPlus, IconTrash, IconX, IconInfoCircle, IconArrowUpRight, IconSearch, IconStethoscope, IconLifebuoy, IconDotsVertical, IconArrowDown, IconSend2, IconSparkles } from '@tabler/icons-react';
import ConnectPsychologistModal from '../components/companion/ConnectPsychologistModal';
import SupportOptions from '../components/companion/SupportOptions';
import { confirmAction } from '../utils/confirm';
import Layout from '../components/Layout';
import ConfirmDialog from '../components/ConfirmDialog';
import { API_URL, authHeader } from '../config';
import { playHover, playClick } from '../utils/sound';
import CebuSupportResources from '../components/CebuSupportResources';

const GREETING = { role: 'assistant', content: "Hi, I'm here with you. You can tell me how you're feeling, or ask me about your OpenUp, like your mood this week or your next appointment. You can talk to me in English, Filipino, or Bisaya." };
const fmtDate = (d) => new Date(d).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });

// Tapping a chip sets how the companion should respond and sends its starter
// message right away, so the person doesn't have to find the words first.
const PREFERENCES = [
  { value: 'listen', label: 'Just listen', message: "I just need someone to listen to me right now." },
  { value: 'advice', label: 'I need advice', message: "I'm dealing with something and I could use some advice." },
  { value: 'understand', label: 'Help me understand my feelings', message: "Can you help me understand what I'm feeling right now?" },
  { value: 'calm', label: 'Help me calm down', message: "I'm feeling overwhelmed. Can you help me calm down?" },
];

// The companion is told not to use markdown (see COMPANION_SYSTEM_PROMPT), but
// this is a safety net for whatever slips through anyway: splits into
// paragraph/list-item lines and turns any stray **bold** into real emphasis,
// instead of showing literal asterisks and a wall of run-together text.
// The assistant may link to OpenUp pages as [Label](/path); the server already
// strips any link that isn't a real resident page, and only in-app paths are
// rendered as links here.
const isInAppPath = (p) => /^\/[a-z0-9\-/]*$/i.test(p) && !p.startsWith('//');

function formatInline(text, keyPrefix) {
  return text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g).filter(Boolean).map((part, j) => {
    const key = `${keyPrefix}-${j}`;
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={key} className="font-semibold">{part.slice(2, -2)}</strong>;
    const link = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    if (link) {
      return isInAppPath(link[2]) ? (
        <Link key={key} to={link[2]} className="inline-flex items-center gap-0.5 font-medium text-brand-primary underline underline-offset-2 hover:text-brand-primary-dark">
          {link[1]}<IconArrowUpRight size={13} className="shrink-0" />
        </Link>
      ) : <span key={key}>{link[1]}</span>;
    }
    return <span key={key}>{part}</span>;
  });
}

function formatCompanionMessage(content) {
  const lines = String(content || '').split(/\n+/).map((l) => l.trim()).filter(Boolean);
  return lines.map((line, i) => {
    const bullet = line.match(/^[-•]\s+(.*)$/);
    if (bullet) {
      return (
        <p key={i} className="flex gap-2">
          <span className="mt-2 w-1 h-1 rounded-full bg-brand-primary/70 shrink-0" />
          <span>{formatInline(bullet[1], i)}</span>
        </p>
      );
    }
    const isListItem = /^\d+[.)]\s+/.test(line);
    return (
      <p key={i} className={isListItem ? 'pl-3 -indent-3' : ''}>
        {formatInline(line, i)}
      </p>
    );
  });
}

// What the assistant looked up, shown under its reply ("Checked: your appointments").
const CHECKED_LABEL = {
  get_mood_summary: 'your mood check-ins',
  get_appointments: 'your appointments',
  get_assessment_results: 'your assessment results',
  get_journal: 'your journal',
  get_notifications: 'your notifications',
  get_messages_status: 'your messages',
  get_care_credits: 'your Care Credits',
  find_psychologists: 'available psychologists',
  get_group_sessions: 'group sessions',
  get_resources: 'wellness resources',
};

// Quick questions about the resident's own OpenUp; tapping one sends it.
const QUICK_QUESTIONS = [
  { label: 'Summarize my mood this week', message: 'Can you summarize my mood this week?' },
  { label: 'Check my schedule today', message: 'Do I have any appointments today?' },
  { label: 'When is my next appointment?', message: 'When is my next appointment?' },
  { label: 'Explain my latest assessment', message: 'Can you explain my latest assessment result?' },
  { label: 'Show my recent mood history', message: 'Show my mood history for the last 7 days.' },
  { label: 'Where can I find my journal?', message: 'Where can I find my journal?' },
  { label: 'Help me book counseling', message: 'How do I book a counseling session?' },
  { label: 'Show my notifications', message: 'Do I have any new notifications?' },
  { label: 'Give me a calming exercise', message: 'Can you give me a calming exercise?', preference: 'calm' },
];
const RECORDS_HINT = /appointment|schedule|sched|session|mood|emotion|assessment|journal|notification|message|inquir|credit|book|summar|history|naa ba|may .*ba|unsaon|saan|asa/i;

// Layout: on wide screens, past conversations on the left and a tall chat on
// the right; on phones, one column with History in a sheet. The input stays
// pinned at the bottom of the chat. The latest conversation reopens on load,
// so residents can simply continue where they left off.
function CrisisCompanion() {
  const [messages, setMessages] = useState([GREETING]);
  const [conversationId, setConversationId] = useState(null);
  const [preference, setPreference] = useState(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [risk, setRisk] = useState('none'); // none | concern | critical (this conversation)
  const [incidentId, setIncidentId] = useState(null);
  const [autoAlerts, setAutoAlerts] = useState([]);
  const [rating, setRating] = useState(null);
  const [ratingSubmitted, setRatingSubmitted] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [conversations, setConversations] = useState(null);
  const [historyError, setHistoryError] = useState('');
  const [loadingConversation, setLoadingConversation] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState(null);
  const [aiAllowed, setAiAllowed] = useState(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [chipsOpen, setChipsOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(true);   // quick replies row (collapses after the first message)
  const [menuOpen, setMenuOpen] = useState(false);         // phone header "⋯" menu
  const [bannerHiddenFor, setBannerHiddenFor] = useState(''); // "<conversation>:<risk>" the banner was closed for
  const [newBelow, setNewBelow] = useState(false);         // a new message arrived while reading older ones
  const [boxHeight, setBoxHeight] = useState(null);        // chat height fitted to the visible screen
  const scrollRef = useRef(null);
  const boxRef = useRef(null);
  const inputRef = useRef(null);
  const stickToBottom = useRef(true);
  const user = JSON.parse(localStorage.getItem('openup_user') || 'null');

  // The chat fills exactly the VISIBLE screen below the app header: it follows
  // the browser's visual viewport, so a phone keyboard or a collapsing toolbar
  // never hides the composer, and the page itself never has to scroll.
  useEffect(() => {
    const fit = () => {
      const el = boxRef.current;
      if (!el) return;
      const vv = window.visualViewport;
      const visible = vv ? vv.height + vv.offsetTop : window.innerHeight;
      const top = el.getBoundingClientRect().top;
      const main = el.closest('main');
      const padBottom = main ? parseFloat(getComputedStyle(main).paddingBottom) || 0 : 16;
      setBoxHeight(Math.max(320, Math.floor(visible - Math.max(0, top) - padBottom - 2)));
    };
    fit();
    const vv = window.visualViewport;
    window.addEventListener('resize', fit);
    vv?.addEventListener('resize', fit);
    vv?.addEventListener('scroll', fit);
    const id = setTimeout(fit, 300);
    return () => { window.removeEventListener('resize', fit); vv?.removeEventListener('resize', fit); vv?.removeEventListener('scroll', fit); clearTimeout(id); };
  }, []);

  // Follow new messages only while the reader is already at the bottom (or
  // just sent something), so scrolling up to reread isn't interrupted; then a
  // "Scroll to latest" pill appears instead.
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (stickToBottom.current) setNewBelow(false);
  };
  const scrollToLatest = (smooth = true) => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    stickToBottom.current = true;
    setNewBelow(false);
  };
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    if (stickToBottom.current) {
      const id = requestAnimationFrame(() => el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }));
      return () => cancelAnimationFrame(id);
    }
    const id = setTimeout(() => setNewBelow(true), 0);
    return () => clearTimeout(id);
  }, [messages, sending]);

  // The composer grows with the text (up to ~5 lines).
  useEffect(() => {
    const ta = inputRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 132)}px`;
  }, [input]);

  // null = not set up on the server (treated as allowed); true/false otherwise.
  useEffect(() => {
    fetch(`${API_URL}/consent/me`, { headers: authHeader() })
      .then((res) => res.json())
      .then((data) => setAiAllowed(data?.optional_consents ? Boolean(data.optional_consents.ai_companion) : null))
      .catch(() => {});
  }, []);

  // The companion sends messages to an AI service, so it needs the user's
  // separate "AI Crisis Companion" permission, asked the first time they write.
  const askAiConsent = () => confirmAction({
    title: 'Before you chat with the AI Crisis Companion',
    message: 'The companion is an automated, AI-assisted tool. It is not a licensed psychologist and does not replace professional care or emergency services.',
    details: [
      { label: 'Your messages', value: 'Sent to an AI service to generate replies, and saved to your account so you can return to them. You can delete conversations anytime.' },
      { label: 'Your OpenUp records', value: 'When you ask about them (e.g. your mood this week or next appointment), only the records needed to answer are looked up from your own account and sent to the AI service. Psychologists\' session notes are never used.' },
      { label: 'Who sees them', value: 'Only you. Psychologists and barangay staff cannot read your conversations.' },
      { label: 'If you may be in danger', value: 'The companion shows crisis hotlines, lets you connect to a psychologist who is online, and can notify a trusted person you allowed.' },
    ],
    question: 'Allow your messages to be processed by the AI service? You can turn this off later in Privacy Settings.',
    confirmLabel: 'Allow and continue',
    cancelLabel: 'Not now',
    tone: 'important',
    onConfirm: async () => {
      try {
        const res = await fetch(`${API_URL}/consent/me/optional`, {
          method: 'PATCH',
          headers: { ...authHeader(), 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: 'ai_companion', value: true }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return { error: data.error || 'Could not save your choice.' };
        setAiAllowed(true);
        return undefined;
      } catch {
        return { error: 'Could not reach the server.' };
      }
    },
  });

  // fromInput: the text came from the input box (clear it on send, restore it
  // if the AI permission turns out to be missing).
  const sendMessage = async (text, pref, fromInput) => {
    if (!text.trim() || sending) return;
    if (aiAllowed === false && !(await askAiConsent())) return;

    const newMessages = [...messages, { role: 'user', content: text }];
    stickToBottom.current = true;
    setMessages(newMessages);
    setSuggestOpen(false);
    if (fromInput) setInput('');
    setSending(true);

    try {
      const res = await fetch(`${API_URL}/crisis-companion/chat`, {
        method: 'POST',
        headers: { ...authHeader(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, history: newMessages, conversation_id: conversationId, preference: pref }),
      });
      const data = await res.json();
      if (data.code === 'AI_CONSENT_REQUIRED') {
        setMessages(messages);
        if (fromInput) setInput(text);
        setAiAllowed(false);
        return;
      }
      if (data.code === 'AI_DAILY_LIMIT') {
        setMessages([...newMessages, {
          role: 'assistant',
          content: `You've reached today's ${data.limit} AI messages — they reset at midnight. If you're struggling right now, please call NCMH 1553 (free, 24/7) or tap Connect to Psychologist above — and if you tell me you're in danger or thinking of hurting yourself, I will still answer. Your [Mood Tracker](/mood-tracker), [Voice Journal](/voice-journal) and [wellness resources](/resources) are always free. If you'd like more daily messages, you can see the [OpenUp plans](/resident/subscription).`,
        }]);
        return;
      }
      if (!res.ok || !data.reply) {
        setMessages([...newMessages, { role: 'assistant', content: "Sorry, I couldn't respond just now. Please try again in a moment." }]);
        return;
      }
      setMessages([...newMessages, { role: 'assistant', content: data.reply, checked: data.checked || [], risk: data.risk_level, support: data.support_resources || null }]);
      if (data.risk_level === 'critical') { setRisk('critical'); setSupportOpen(true); }
      else if (data.crisis_detected) setRisk((r) => (r === 'critical' ? r : 'concern'));
      if (data.incident_id) setIncidentId(data.incident_id);
      if (Array.isArray(data.auto_alerts) && data.auto_alerts.length) setAutoAlerts(data.auto_alerts);
      if (data.conversation_id && data.conversation_id !== conversationId) { setConversationId(data.conversation_id); loadConversations(); }
    } catch {
      setMessages([...newMessages, { role: 'assistant', content: "I'm having trouble connecting right now. Please try again." }]);
    } finally {
      setSending(false);
    }
  };

  const handleSend = (e) => {
    e.preventDefault();
    sendMessage(input, preference, true);
  };

  const handlePreference = (p) => {
    playClick();
    setPreference(p.value);
    sendMessage(p.message, p.value, false);
  };

  const resetState = () => {
    setPreference(null); setRisk('none'); setIncidentId(null); setAutoAlerts([]);
    setRating(null); setRatingSubmitted(false); setHistoryOpen(false); setSupportOpen(false);
  };
  const startNewConversation = () => {
    playClick();
    setMessages([GREETING]);
    setConversationId(null);
    resetState();
    setSuggestOpen(true);
  };

  const loadConversations = () => {
    setHistoryError('');
    return fetch(`${API_URL}/crisis-companion/conversations`, { headers: authHeader() })
      .then((res) => res.json().then((data) => ({ ok: res.ok, data })))
      .then(({ ok, data }) => {
        if (ok && Array.isArray(data)) { setConversations(data); return data; }
        setHistoryError(data?.error || 'Could not load your conversation history.');
        return [];
      })
      .catch(() => { setHistoryError('Could not reach the server.'); return []; });
  };

  const openConversation = async (id, { quiet = false } = {}) => {
    if (!quiet) playClick();
    setLoadingConversation(true);
    setHistoryError('');
    try {
      const res = await fetch(`${API_URL}/crisis-companion/conversations/${id}/messages`, { headers: authHeader() });
      const data = await res.json();
      if (!res.ok || !Array.isArray(data)) { setHistoryError(data?.error || 'Could not load this conversation.'); return; }
      stickToBottom.current = true;
      setMessages([GREETING, ...data.map((m) => ({ role: m.role, content: m.content }))]);
      setConversationId(id);
      resetState();
      setRisk(data.some((m) => m.crisis_detected) ? 'concern' : 'none');
      setSuggestOpen(!data.some((m) => m.role === 'user'));
    } catch {
      setHistoryError('Could not reach the server.');
    } finally {
      setLoadingConversation(false);
    }
  };

  // Continue where you left off: reopen the most recent conversation (last 7 days).
  useEffect(() => {
    loadConversations().then((list) => {
      const latest = list?.[0];
      if (latest && Date.now() - new Date(latest.last_message_at).getTime() < 7 * 86400000) openConversation(latest.conversation_id, { quiet: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const deleteConversation = (conversation) => {
    setConfirmDialog({
      title: 'Delete Conversation',
      message: 'All messages in this conversation will be permanently removed.',
      details: [{ label: 'Conversation', value: conversation.title }],
      question: 'Are you sure you want to permanently delete this conversation? This action cannot be undone.',
      cancelLabel: 'Cancel', confirmLabel: 'Yes, Delete', tone: 'destructive',
      successMessage: 'Conversation deleted.',
      onConfirm: async () => {
        const res = await fetch(`${API_URL}/crisis-companion/conversations/${conversation.conversation_id}`, {
          method: 'DELETE',
          headers: authHeader(),
        });
        if (res.ok) {
          if (conversation.conversation_id === conversationId) { setMessages([GREETING]); setConversationId(null); resetState(); }
          loadConversations();
        }
      },
    });
  };

  const submitRating = async (value) => {
    setRating(value);
    try {
      const res = await fetch(`${API_URL}/crisis-companion/rate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user_id: user.user_id, rating: value }),
      });
      if (res.ok) setRatingSubmitted(true);
    } catch {
      // leave the stars selected so the user can retry
    }
  };

  if (!user) return null;

  const historyList = (
    <>
      {historyError && <p className="text-sm text-red-600 mb-2">{historyError}</p>}
      {conversations === null ? <p className="text-sm text-brand-ink/45 px-1">Loading…</p> : conversations.length === 0 ? (
        <p className="text-sm text-brand-ink/50 px-1">No past conversations yet.</p>
      ) : (
        <ul className="space-y-1">
          {conversations.map((c) => (
            <li key={c.conversation_id} className={`group flex items-center gap-1 rounded-xl ${c.conversation_id === conversationId ? 'bg-brand-primary/10' : 'hover:bg-brand-ink/5'}`}>
              <button onClick={() => openConversation(c.conversation_id)} onMouseEnter={playHover} className="interactive flex-1 text-left min-w-0 px-3 py-2">
                <p className="text-sm font-medium truncate flex items-center gap-1.5">
                  {c.crisis_detected && <span title="Included a difficult moment" aria-label="Included a difficult moment">⚠️</span>}
                  {c.title}
                </p>
                <p className="text-[11px] text-brand-ink/50 mt-0.5">{fmtDate(c.last_message_at)}</p>
              </button>
              <button onClick={() => deleteConversation(c)} className="interactive text-brand-ink/35 hover:text-red-600 p-2 shrink-0" aria-label={`Delete conversation ${c.title}`}>
                <IconTrash size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );

  // Support banner: closable (stays closed for this conversation and level).
  // A NEW critical situation shows it again; a closed critical banner leaves a
  // small "Safety info" pill so emergency help is always one tap away.
  const bannerKey = `${conversationId || 'new'}:${risk}`;
  const bannerVisible = (risk !== 'none' || supportOpen) && (bannerHiddenFor !== bannerKey || supportOpen);
  const closeBanner = () => { setBannerHiddenFor(bannerKey); setSupportOpen(false); };
  const userTurns = messages.filter((m) => m.role === 'user').length;
  const showRating = userTurns >= 3 && !sending;

  const iconBtn = 'interactive inline-flex items-center justify-center gap-1.5 rounded-full text-xs font-semibold';

  return (
    <Layout>
      <div
        ref={boxRef}
        style={boxHeight ? { height: boxHeight } : undefined}
        className="max-w-6xl mx-auto flex gap-4 h-[calc(100dvh-6rem)] -mx-1 sm:mx-auto"
      >
        {/* Past conversations (desktop) */}
        <aside className="hidden lg:flex flex-col w-64 shrink-0 bg-brand-surface rounded-2xl shadow-sm p-3 min-h-0" aria-label="Your conversations">
          <button onClick={startNewConversation} className="interactive w-full inline-flex items-center justify-center gap-1.5 text-sm font-semibold py-2.5 rounded-full bg-brand-primary text-white mb-3">
            <IconPlus size={16} /> New chat
          </button>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-brand-ink/45 px-1 mb-1.5">Your conversations</p>
          <div className="flex-1 overflow-y-auto chat-scroll min-h-0">{historyList}</div>
          <p className="text-[11px] text-brand-ink/40 px-1 mt-2">Only you can see these.</p>
        </aside>

        {/* Chat: header, messages (the only part that scrolls) and composer */}
        <section className="flex-1 min-w-0 min-h-0 flex flex-col bg-brand-surface rounded-2xl shadow-sm overflow-hidden" aria-label="AI Crisis Companion chat">
          <header className="shrink-0 flex items-center justify-between gap-2 px-3 sm:px-5 py-2 sm:py-3 border-b border-brand-ink/10">
            <div className="min-w-0">
              <h1 className="font-display text-base sm:text-xl font-semibold leading-tight truncate"><span className="sm:hidden">AI Companion</span><span className="hidden sm:inline">AI Crisis Companion</span></h1>
              <p className="hidden sm:flex text-[11px] text-brand-ink/50 items-center gap-1"><IconInfoCircle size={12} /> An AI, not a licensed psychologist · not for emergencies · only you can read this</p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button onClick={() => setConnectOpen(true)} aria-label="Connect to Psychologist" title="Connect to Psychologist"
                className={`${iconBtn} bg-brand-primary text-white h-9 px-3`}>
                <IconStethoscope size={16} /><span className="hidden sm:inline">Connect to Psychologist</span><span className="sm:hidden">Psychologist</span>
              </button>
              <button onClick={() => { setSupportOpen(true); setBannerHiddenFor(''); }} aria-label="Get help now" title="Get help now"
                className={`${iconBtn} h-9 w-9 sm:w-auto sm:px-3 border border-red-200 text-red-700 bg-red-50`}>
                <IconLifebuoy size={16} /><span className="hidden sm:inline">Get help now</span>
              </button>
              {/* History / New chat: separate on desktop, in a menu on phones */}
              <div className="relative lg:hidden">
                <button onClick={() => setMenuOpen((v) => !v)} aria-label="More options" aria-expanded={menuOpen} className={`${iconBtn} h-9 w-9 border border-brand-ink/15 text-brand-ink/70`}>
                  <IconDotsVertical size={17} />
                </button>
                {menuOpen && (
                  <>
                    <div className="fixed inset-0 z-20" onClick={() => setMenuOpen(false)} />
                    <div role="menu" className="absolute right-0 top-11 z-30 w-52 rounded-2xl bg-brand-surface shadow-lg border border-brand-ink/10 py-1.5 text-sm">
                      <button role="menuitem" onClick={() => { setMenuOpen(false); startNewConversation(); }} className="w-full flex items-center gap-2.5 px-3.5 py-2.5 hover:bg-brand-ink/5 text-left"><IconPlus size={16} /> New chat</button>
                      <button role="menuitem" onClick={() => { setMenuOpen(false); loadConversations(); setHistoryOpen(true); }} className="w-full flex items-center gap-2.5 px-3.5 py-2.5 hover:bg-brand-ink/5 text-left"><IconHistory size={16} /> Conversation history</button>
                      <Link role="menuitem" to="/privacy-settings" className="w-full flex items-center gap-2.5 px-3.5 py-2.5 hover:bg-brand-ink/5 text-left"><IconInfoCircle size={16} /> Privacy &amp; AI info</Link>
                    </div>
                  </>
                )}
              </div>
            </div>
          </header>

          {/* Support banner (compact, closable) */}
          {bannerVisible && (
            <div className={`shrink-0 mx-2 sm:mx-4 mt-2 rounded-2xl border px-3 py-2 ${risk === 'critical' ? 'bg-red-50 border-red-200' : 'bg-purple-50 border-purple-200/70'}`} role={risk === 'critical' ? 'alert' : 'status'}>
              <div className="flex items-start gap-2">
                <p className={`flex-1 min-w-0 text-[13px] leading-snug ${risk === 'critical' ? 'text-red-900 font-medium' : 'text-purple-950'}`}>
                  {risk === 'critical'
                    ? 'Your safety matters most right now. Call 911 or NCMH 1553, or connect to a psychologist who is online.'
                    : risk === 'concern' ? 'It sounds like you are going through something hard. A psychologist or someone you trust can help.'
                      : 'Support you can reach right now:'}
                  {' '}
                  <button type="button" onClick={() => setSupportOpen((v) => !v)} className="font-semibold underline whitespace-nowrap">{supportOpen ? 'Hide options' : 'Show options'}</button>
                </p>
                <button type="button" onClick={closeBanner} aria-label="Close this message" className="shrink-0 -mr-1 -mt-0.5 w-7 h-7 rounded-full flex items-center justify-center text-brand-ink/50 hover:bg-black/5">
                  <IconX size={16} />
                </button>
              </div>
              {autoAlerts.length > 0 && (
                <ul className="mt-1.5 space-y-0.5 text-xs">
                  {autoAlerts.map((a) => (
                    <li key={a.name} className={a.status === 'sent' ? 'text-emerald-800' : 'text-red-700'}>
                      {a.status === 'sent' ? `As you set up, we emailed ${a.name} that you may need support.` : `We tried to notify ${a.name} but it was not sent${a.error ? `: ${a.error}` : '.'}`}
                    </li>
                  ))}
                </ul>
              )}
              {supportOpen && (
                <div className="mt-2 grid gap-2 md:grid-cols-2 max-h-[45vh] overflow-y-auto">
                  <div>
                    <button onClick={() => setConnectOpen(true)} className="w-full inline-flex items-center justify-center gap-2 text-sm font-semibold py-2 rounded-full bg-brand-primary text-white"><IconStethoscope size={16} /> Connect to a psychologist online</button>
                    <p className="text-xs text-brand-ink/55 mt-1.5">The AI Companion can listen, but it can&apos;t keep you safe in an emergency. People can.</p>
                  </div>
                  <SupportOptions incidentId={incidentId} compact />
                </div>
              )}
            </div>
          )}
          {/* A closed urgent banner leaves a one-tap way back to emergency help. */}
          {!bannerVisible && risk === 'critical' && (
            <button type="button" onClick={() => { setBannerHiddenFor(''); setSupportOpen(true); }} className="shrink-0 self-start mx-2 sm:mx-4 mt-2 inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full bg-red-50 text-red-700 border border-red-200">
              <IconLifebuoy size={14} /> Safety info &amp; hotlines
            </button>
          )}

          {/* Messages: the only scrolling part */}
          <div className="relative flex-1 min-h-0">
            <div ref={scrollRef} onScroll={onScroll} className="absolute inset-0 overflow-y-auto overscroll-contain chat-scroll px-2.5 sm:px-6 py-3 space-y-2.5" aria-live="polite">
              {loadingConversation && <p className="text-xs text-brand-ink/45 text-center">Loading conversation…</p>}
              {messages.map((m, i) => (
                <div key={i} className={`flex items-end gap-1.5 sm:gap-2 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  {m.role === 'assistant' && (
                    <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-full bg-brand-primary/10 text-brand-primary hidden min-[380px]:flex items-center justify-center text-xs sm:text-sm shrink-0" aria-hidden="true">💚</span>
                  )}
                  <div className={`max-w-[86%] sm:max-w-[72%] px-3.5 py-2 rounded-2xl text-[15px] leading-relaxed break-words space-y-1.5 ${
                    m.role === 'user' ? 'bg-brand-primary text-white rounded-br-md' : `bg-brand-bg text-brand-ink/85 rounded-bl-md ${m.risk === 'critical' ? 'ring-2 ring-red-300' : ''}`
                  }`}>
                    <span className="sr-only">{m.role === 'user' ? 'You said:' : 'Companion said:'}</span>
                    {m.role === 'assistant' ? formatCompanionMessage(m.content) : m.content}
                    {m.role === 'assistant' && m.checked?.length > 0 && (
                      <p className="flex items-center gap-1 text-[11px] text-brand-ink/45 pt-1">
                        <IconSearch size={12} className="shrink-0" />
                        Checked {m.checked.map((k) => CHECKED_LABEL[k] || 'your records').join(', ')}
                      </p>
                    )}
                    {m.role === 'assistant' && m.support?.resources?.length > 0 && <CebuSupportResources data={m.support} />}
                  </div>
                </div>
              ))}
              {sending && (
                <div className="flex items-end gap-2 justify-start" role="status">
                  <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-full bg-brand-primary/10 text-brand-primary hidden min-[380px]:flex items-center justify-center text-xs sm:text-sm shrink-0">💚</span>
                  <div className="px-4 py-2.5 rounded-2xl rounded-bl-md bg-brand-bg text-sm text-brand-ink/55 flex items-center gap-2">
                    <span className="flex gap-1" aria-hidden="true">
                      <span className="w-1.5 h-1.5 rounded-full bg-brand-primary/60 animate-bounce [animation-delay:-0.3s]" />
                      <span className="w-1.5 h-1.5 rounded-full bg-brand-primary/60 animate-bounce [animation-delay:-0.15s]" />
                      <span className="w-1.5 h-1.5 rounded-full bg-brand-primary/60 animate-bounce" />
                    </span>
                    {RECORDS_HINT.test(messages[messages.length - 1]?.content || '') ? 'Checking your records…' : 'Thinking…'}
                  </div>
                </div>
              )}
              {/* Optional feedback, at the end of the conversation -- never in the way of typing. */}
              {showRating && (
                <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 pt-2 text-xs text-brand-ink/50">
                  <span>{ratingSubmitted ? 'Thanks for your feedback.' : 'Was this conversation helpful?'}</span>
                  <span className="flex">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button key={star} type="button" disabled={ratingSubmitted} onClick={() => submitRating(star)} className="text-base leading-none px-0.5 disabled:cursor-default" aria-label={`Rate ${star} out of 5`}>
                        {rating != null && star <= rating ? '★' : '☆'}
                      </button>
                    ))}
                  </span>
                </div>
              )}
            </div>
            {newBelow && (
              <button type="button" onClick={() => scrollToLatest()} className="absolute bottom-2 left-1/2 -translate-x-1/2 inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-full bg-brand-primary text-white shadow-lg">
                <IconArrowDown size={14} /> Scroll to latest
              </button>
            )}
          </div>

          {/* Composer: always visible at the bottom */}
          <div className="shrink-0 border-t border-brand-ink/10 px-2.5 sm:px-5 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-brand-surface">
            {suggestOpen && (
              <div className="flex items-center gap-1.5 mb-2 overflow-x-auto no-scrollbar -mx-0.5 px-0.5" aria-label="Suggestions">
                {PREFERENCES.map((p) => (
                  <button key={p.value} type="button" onClick={() => handlePreference(p)} disabled={sending} title={`Send: "${p.message}"`}
                    className={`interactive shrink-0 text-[12px] font-medium px-3 py-1.5 rounded-full border whitespace-nowrap disabled:opacity-50 ${preference === p.value ? 'bg-brand-primary text-white border-brand-primary' : 'border-brand-ink/15 text-brand-ink/70'}`}>
                    {p.label}
                  </button>
                ))}
                {(chipsOpen ? QUICK_QUESTIONS : []).map((q) => (
                  <button key={q.label} type="button" disabled={sending}
                    onClick={() => { playClick(); if (q.preference) setPreference(q.preference); sendMessage(q.message, q.preference || preference, false); }}
                    className="interactive shrink-0 text-[12px] font-medium px-3 py-1.5 rounded-full bg-brand-primary/8 text-brand-primary border border-brand-primary/15 whitespace-nowrap disabled:opacity-50">
                    {q.label}
                  </button>
                ))}
                <button type="button" onClick={() => setChipsOpen((v) => !v)} aria-expanded={chipsOpen} className="shrink-0 text-[12px] font-medium px-2.5 py-1.5 rounded-full text-brand-primary whitespace-nowrap">{chipsOpen ? 'Fewer' : 'About my OpenUp…'}</button>
              </div>
            )}
            <form onSubmit={handleSend} className="flex items-end gap-1.5 sm:gap-2">
              <button type="button" onClick={() => setSuggestOpen((v) => !v)} aria-label={suggestOpen ? 'Hide suggestions' : 'Show suggestions'} aria-pressed={suggestOpen}
                className={`shrink-0 w-10 h-10 rounded-full flex items-center justify-center border ${suggestOpen ? 'border-brand-primary text-brand-primary bg-brand-primary/5' : 'border-brand-ink/15 text-brand-ink/55'}`}>
                <IconSparkles size={18} />
              </button>
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && window.innerWidth >= 640) handleSend(e); }}
                onFocus={() => setTimeout(() => scrollToLatest(false), 250)}
                rows={1}
                aria-label="Message the companion"
                placeholder="Message the companion…"
                className="flex-1 min-w-0 resize-none border border-brand-ink/15 rounded-3xl px-4 py-2.5 text-[16px] sm:text-[15px] leading-snug bg-brand-surface focus:outline-none focus:ring-2 focus:ring-brand-primary"
              />
              <button type="submit" disabled={sending || !input.trim()} aria-label="Send" className="shrink-0 h-10 w-10 sm:w-auto sm:px-5 rounded-full bg-brand-primary text-white font-medium flex items-center justify-center gap-1.5 hover:bg-brand-primary-dark disabled:opacity-50">
                <IconSend2 size={17} /><span className="hidden sm:inline">Send</span>
              </button>
            </form>
            <p className="text-[10px] text-brand-ink/40 mt-1 text-center sm:text-left truncate"><span className="sm:hidden">AI can make mistakes · Emergency: call 911</span><span className="hidden sm:inline">AI can make mistakes and doesn&apos;t replace counseling. In an emergency, call 911.</span></p>
          </div>
        </section>
      </div>

      {historyOpen && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-end sm:items-center justify-center sm:px-4 sm:py-8" onClick={() => setHistoryOpen(false)}>
          <div className="bg-brand-surface rounded-t-3xl sm:rounded-2xl shadow-sm p-5 w-full sm:max-w-md max-h-[80vh] overflow-y-auto chat-scroll pb-[max(1.25rem,env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <p className="font-display text-lg font-semibold">Your conversations</p>
              <button onClick={() => setHistoryOpen(false)} className="text-brand-ink/40 hover:text-brand-ink/70" aria-label="Close"><IconX size={18} /></button>
            </div>
            {historyList}
          </div>
        </div>
      )}

      {connectOpen && <ConnectPsychologistModal urgent={risk === 'critical'} incidentId={incidentId} onClose={() => setConnectOpen(false)} />}
      <ConfirmDialog dialog={confirmDialog} onClose={() => setConfirmDialog(null)} />
    </Layout>
  );
}

export default CrisisCompanion;
