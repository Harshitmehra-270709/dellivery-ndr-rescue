import { useEffect, useRef, useState } from 'react';
import { api } from './api';

const LOCALE: Record<string, string> = { en: 'en-IN', hinglish: 'hi-IN', hi: 'hi-IN', ta: 'ta-IN' };
const spoken = (t: string) =>
  t.split('\n').filter((l) => l.trim() && !/\bSTOP\b/.test(l)).join('. ').replace(/https?:\S+/g, '').replace(/[\p{Extended_Pictographic}\ufe0f]/gu, '').replace(/([.!?।:])\s*\./g, '$1').replace(/\s+/g, ' ').trim();

type Phase = 'ringing' | 'speaking' | 'listening' | 'thinking' | 'ended';
interface View { brand: string; language: string; status: string; replies?: string[]; messages: { role: string; text: string }[] }
const SAY: Record<Phase, string> = { ringing: 'Incoming call', speaking: 'Speaking', listening: 'Listening. Speak now.', thinking: 'One moment', ended: 'Call ended' };

/**
 * A voice call in the browser. It uses the browser's own speech tools and sends what it heard
 * to the same chat endpoint, so the agent, its rules and its TMS checks are identical.
 */
export function Call({ token }: { token: string }) {
  const [view, setView] = useState<View>();
  const [phase, setPhase] = useState<Phase>('ringing');
  const [lines, setLines] = useState<{ me: boolean; text: string }[]>([]);
  const [error, setError] = useState('');
  const [typed, setTyped] = useState('');
  const ended = useRef(false);
  const rec = useRef<any>(null);
  const silent = useRef(0);
  const SR = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;

  useEffect(() => {
    api<View>(`/api/chat/${token}`).then(setView, (e) => setError(e.message));
    speechSynthesis?.getVoices();
    return () => hangUp();
  }, [token]);

  function hangUp() {
    ended.current = true;
    rec.current?.abort?.();
    window.speechSynthesis?.cancel();
    setPhase('ended');
  }

  function speak(text: string, lang: string): Promise<void> {
    setLines((l) => [...l, { me: false, text }]);
    setPhase('speaking');
    return new Promise((done) => {
      if (!window.speechSynthesis) return done();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = LOCALE[lang] ?? 'en-IN';
      const voice = speechSynthesis.getVoices().find((v) => v.lang.replace('_', '-') === u.lang) ?? speechSynthesis.getVoices().find((v) => v.lang.startsWith(u.lang.slice(0, 2)));
      if (voice) u.voice = voice;
      // Some browsers never fire `end` when a voice is missing, so the call must not hang on it.
      const limit = setTimeout(done, 3000 + text.length * 110);
      u.onend = u.onerror = () => { clearTimeout(limit); done(); };
      speechSynthesis.speak(u);
    });
  }

  function listen(lang: string) {
    if (ended.current) return;
    setPhase('listening');
    if (!SR) return; // they can type instead
    const r = new SR();
    rec.current = r;
    r.lang = LOCALE[lang] ?? 'en-IN';
    r.interimResults = false;
    let heard = '';
    r.onresult = (e: any) => { heard = e.results[0][0].transcript; };
    r.onerror = (e: any) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setError('The microphone is blocked. Allow it, or type your answer below.'); };
    r.onend = () => {
      if (ended.current || rec.current !== r) return;
      if (heard) { silent.current = 0; void answer(heard); }
      else if (++silent.current < 2) listen(lang);
    };
    try { r.start(); } catch { setError('Could not start the microphone. Type your answer below.'); }
  }

  async function answer(text: string) {
    rec.current?.abort?.();
    rec.current = null;
    setLines((l) => [...l, { me: true, text }]);
    setPhase('thinking');
    try {
      const v = await api<View>(`/api/chat/${token}/messages`, { body: { text } });
      setError('');
      for (const r of v.replies ?? []) if (!ended.current) await speak(spoken(r), v.language);
      if (ended.current) return;
      if (v.status !== 'waiting_customer') return hangUp();
      listen(v.language);
    } catch (e) {
      setError((e as Error).message);
      listen(view!.language);
    }
  }

  async function pickUp() {
    if (!view) return;
    ended.current = false;
    const open = [...view.messages].reverse().find((m) => m.role !== 'customer');
    await speak(spoken(open?.text ?? ''), view.language);
    listen(view.language);
  }

  return (
    <main className="call">
      <div className={`call-face ${phase}`} aria-hidden>D</div>
      <h1>Dellivery</h1>
      <p className="call-state" role="status">{view ? SAY[phase] : error || 'Connecting'}</p>
      {view && phase === 'ringing' && <p className="call-about">About your {view.brand} order</p>}
      <div className="call-lines" aria-live="polite">{lines.slice(-4).map((l, i) => <p key={lines.length - i} className={l.me ? 'me' : ''}>{l.text}</p>)}</div>
      {error && view && <p className="call-error" role="alert">{error}</p>}
      {view && phase !== 'ringing' && phase !== 'ended' && (
        <form className="call-type" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) { void answer(typed.trim()); setTyped(''); } }}>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Or type your answer" aria-label="Type your answer" disabled={phase !== 'listening'} />
        </form>
      )}
      <div className="call-buttons">
        {phase === 'ringing' && <button className="answer" disabled={!view} onClick={() => void pickUp()}>Answer</button>}
        {phase !== 'ended' ? <button className="hang" onClick={hangUp}>{phase === 'ringing' ? 'Decline' : 'Hang up'}</button> : <a href={`/c/${token}`}>Open the chat</a>}
      </div>
    </main>
  );
}
