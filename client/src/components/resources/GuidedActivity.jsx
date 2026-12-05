import { useEffect, useRef, useState } from 'react';
import { IconPlayerPlay, IconPlayerPause, IconRefresh, IconVolume, IconVolumeOff, IconArrowLeft, IconArrowRight, IconCheck } from '@tabler/icons-react';

// Interactive guided exercises (original OpenUp content). Voice guidance uses the
// browser's built-in speech, only when the resident turns it on.
const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;
function say(text, on) {
  if (!on || !canSpeak) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 0.85; u.pitch = 1;
    window.speechSynthesis.speak(u);
  } catch { /* speech not available */ }
}

function VoiceToggle({ on, setOn }) {
  if (!canSpeak) return null;
  return (
    <button type="button" onClick={() => setOn(!on)} aria-pressed={on}
      className={`inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full border transition-colors ${on ? 'bg-brand-primary text-white border-brand-primary' : 'border-brand-ink/15 text-brand-ink/65 hover:bg-brand-primary/5 hover:border-brand-primary/40'}`}>
      {on ? <IconVolume size={15} /> : <IconVolumeOff size={15} />} Voice guidance {on ? 'on' : 'off'}
    </button>
  );
}

const PHASES = [
  { key: 'in', label: 'Breathe in', secs: 4, cue: 'Breathe in through your nose' },
  { key: 'hold', label: 'Hold', secs: 7, cue: 'Hold' },
  { key: 'out', label: 'Breathe out', secs: 8, cue: 'Breathe out slowly through your mouth' },
];
const CYCLES = 4;

function Breathing478({ accent }) {
  const [running, setRunning] = useState(false);
  const [step, setStep] = useState({ cycle: 0, phase: 0, left: PHASES[0].secs });
  const [done, setDone] = useState(false);
  const [voice, setVoice] = useState(false);
  const voiceRef = useRef(voice);
  useEffect(() => { voiceRef.current = voice; }, [voice]);

  const stepRef = useRef(step);
  useEffect(() => { stepRef.current = step; }, [step]);

  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(() => {
      const s = stepRef.current;
      if (s.left > 1) { setStep({ ...s, left: s.left - 1 }); return; }
      let { cycle, phase } = s;
      phase += 1;
      if (phase >= PHASES.length) { phase = 0; cycle += 1; }
      if (cycle >= CYCLES) {
        setRunning(false); setDone(true);
        setStep({ cycle: 0, phase: 0, left: PHASES[0].secs });
        say('Well done. Notice how your body feels now.', voiceRef.current);
        return;
      }
      say(PHASES[phase].cue, voiceRef.current);
      setStep({ cycle, phase, left: PHASES[phase].secs });
    }, 1000);
    return () => clearInterval(t);
  }, [running]);

  useEffect(() => () => { if (canSpeak) window.speechSynthesis.cancel(); }, []);

  const start = () => {
    if (!running && step.cycle === 0 && step.phase === 0 && step.left === PHASES[0].secs) say(PHASES[0].cue, voice);
    setDone(false); setRunning(!running);
  };
  const reset = () => { setRunning(false); setDone(false); setStep({ cycle: 0, phase: 0, left: PHASES[0].secs }); if (canSpeak) window.speechSynthesis.cancel(); };

  const p = PHASES[step.phase];
  const started = running || step.cycle > 0 || step.phase > 0 || step.left !== PHASES[0].secs;
  const scale = !started ? 0.55 : p.key === 'in' ? 1 : p.key === 'hold' ? 1 : 0.55;
  const dur = !running ? 300 : p.key === 'in' ? 4000 : p.key === 'out' ? 8000 : 300;

  return (
    <div className="rounded-3xl border border-brand-ink/[0.06] bg-gradient-to-b from-[#E8EBF7] to-white p-6 sm:p-8 text-center">
      <div className="relative mx-auto w-56 h-56 flex items-center justify-center" aria-hidden="true">
        <div className="absolute inset-0 rounded-full opacity-15" style={{ background: accent }} />
        <div className="absolute inset-0 rounded-full ou-breath" style={{ background: accent, opacity: 0.35, transform: `scale(${scale})`, transition: `transform ${dur}ms ease-in-out` }} />
        <div className="relative text-white font-display">
          <p className="text-4xl font-semibold drop-shadow-sm">{started ? step.left : '4·7·8'}</p>
        </div>
      </div>
      <p className="font-display text-xl font-semibold mt-5" aria-live="polite">
        {done ? 'Well done' : started ? p.label : 'Ready when you are'}
      </p>
      <p className="text-sm text-brand-ink/55 mt-1">
        {done ? 'Notice how your body feels now. You can repeat it anytime.' : started ? `Breath ${step.cycle + 1} of ${CYCLES}` : 'Four calming breaths: in for 4, hold for 7, out for 8.'}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2 mt-5">
        <button type="button" onClick={start} className="inline-flex items-center gap-1.5 text-sm font-semibold px-5 py-2.5 rounded-full text-white transition-opacity hover:opacity-90" style={{ background: accent }}>
          {running ? <><IconPlayerPause size={17} /> Pause</> : <><IconPlayerPlay size={17} /> {started ? 'Resume' : done ? 'Start again' : 'Start'}</>}
        </button>
        {started && <button type="button" onClick={reset} className="inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2.5 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5"><IconRefresh size={16} /> Reset</button>}
        <VoiceToggle on={voice} setOn={setVoice} />
      </div>
      <p className="text-xs text-brand-ink/45 mt-4">If you feel lightheaded, stop and breathe normally.</p>
    </div>
  );
}

const SENSES = [
  { n: 5, title: 'Things you can see', text: 'Look around and name five things you can see. Notice their colors and shapes.' },
  { n: 4, title: 'Things you can feel', text: 'Notice four things you can feel: your feet on the floor, your clothes, the chair beneath you, the air on your skin.' },
  { n: 3, title: 'Things you can hear', text: 'Listen for three things you can hear, near or far.' },
  { n: 2, title: 'Things you can smell', text: 'Notice two things you can smell, or two scents you like.' },
  { n: 1, title: 'Thing you can taste', text: 'Name one thing you can taste right now.' },
];

function Grounding54321({ accent }) {
  const [i, setI] = useState(-1);
  const [voice, setVoice] = useState(false);
  useEffect(() => () => { if (canSpeak) window.speechSynthesis.cancel(); }, []);
  const go = (n) => {
    setI(n);
    if (n >= 0 && n < SENSES.length) say(`${SENSES[n].n}. ${SENSES[n].text}`, voice);
    if (n === SENSES.length) say('Well done. Take a slow breath. You are here, in the present moment.', voice);
  };
  const s = SENSES[i];
  return (
    <div className="rounded-3xl border border-brand-ink/[0.06] bg-gradient-to-b from-[#E3F4EF] to-white p-6 sm:p-8 text-center">
      {i === -1 && (
        <>
          <p className="font-display text-xl font-semibold">Let's come back to the present</p>
          <p className="text-sm text-brand-ink/60 mt-2 max-w-md mx-auto">Get comfortable and take one slow breath. We'll go through your five senses, one at a time.</p>
          <div className="flex flex-wrap justify-center gap-2 mt-5">
            <button type="button" onClick={() => go(0)} className="inline-flex items-center gap-1.5 text-sm font-semibold px-5 py-2.5 rounded-full text-white hover:opacity-90" style={{ background: accent }}><IconPlayerPlay size={17} /> Begin</button>
            <VoiceToggle on={voice} setOn={setVoice} />
          </div>
        </>
      )}
      {s && (
        <>
          <div className="flex justify-center gap-1.5" aria-hidden="true">
            {SENSES.map((x, k) => <span key={x.n} className="h-1.5 w-8 rounded-full" style={{ background: k <= i ? accent : '#1C242018' }} />)}
          </div>
          <p className="font-display text-6xl font-semibold mt-6" style={{ color: accent }}>{s.n}</p>
          <p className="font-display text-xl font-semibold mt-1">{s.title}</p>
          <p className="text-[15px] text-brand-ink/70 mt-3 max-w-md mx-auto leading-relaxed" aria-live="polite">{s.text}</p>
          <div className="flex flex-wrap justify-center gap-2 mt-6">
            {i > 0 && <button type="button" onClick={() => go(i - 1)} className="inline-flex items-center gap-1 text-sm font-medium px-4 py-2.5 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5"><IconArrowLeft size={16} /> Back</button>}
            <button type="button" onClick={() => go(i + 1)} className="inline-flex items-center gap-1 text-sm font-semibold px-5 py-2.5 rounded-full text-white hover:opacity-90" style={{ background: accent }}>
              {i === SENSES.length - 1 ? <>Finish <IconCheck size={16} /></> : <>Next <IconArrowRight size={16} /></>}
            </button>
            <VoiceToggle on={voice} setOn={setVoice} />
          </div>
        </>
      )}
      {i === SENSES.length && (
        <>
          <p className="font-display text-xl font-semibold">Well done</p>
          <p className="text-sm text-brand-ink/60 mt-2 max-w-md mx-auto">Take a slow breath. You are here, in the present moment. Come back to this whenever you need it.</p>
          <button type="button" onClick={() => go(-1)} className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium px-4 py-2.5 rounded-full border border-brand-ink/15 hover:bg-brand-ink/5"><IconRefresh size={16} /> Start again</button>
        </>
      )}
    </div>
  );
}

function GuidedActivity({ activityKey, accent = '#2F5D50' }) {
  if (activityKey === 'breathing-478') return <Breathing478 accent={accent} />;
  if (activityKey === 'grounding-54321') return <Grounding54321 accent={accent} />;
  return null;
}

export default GuidedActivity;
