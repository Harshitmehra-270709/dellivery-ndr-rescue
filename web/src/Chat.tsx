import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, clock, useStream } from './api';

interface Message { id: number; role: 'customer' | 'dellivery'; text: string; created_at: string }
interface View { brand: string; item: string; language: string; status: string; with_person: boolean; messages: Message[] }

const PLACEHOLDER: Record<string, string> = { en: 'Type a message', hinglish: 'Message likhein', hi: 'संदेश लिखें', ta: 'செய்தியை எழுதுங்கள்' };

/** Links become tappable; everything else stays plain text. */
export function Text({ text }: { text: string }) {
  return <>{text.split(/(https:\/\/[^\s]+)/).map((p, i) => (i % 2 ? <a key={i} href={p} target="_blank" rel="noreferrer">{p}</a> : p))}</>;
}

export function Chat({ token }: { token: string }) {
  const [view, setView] = useState<View>();
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [sending, setSending] = useState<string>();
  const end = useRef<HTMLDivElement>(null);
  const load = () => api<View>(`/api/chat/${token}`).then((v) => { setView(v); setError(''); }, (e) => setError(e.message));
  useEffect(() => void load(), [token]);
  useStream(`/api/chat/${token}/stream`, () => void load());
  useLayoutEffect(() => void end.current?.scrollIntoView({ block: 'end' }), [view?.messages.length, sending]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t || sending) return;
    setText('');
    setSending(t);
    try {
      setView(await api<View>(`/api/chat/${token}/messages`, { body: { text: t } }));
      setError('');
    } catch (err) {
      setText(t);
      setError(err instanceof ApiError ? err.message : 'Could not send. Try again.');
      void load();
    } finally {
      setSending(undefined);
    }
  }

  if (!view) return <main className="chat"><div className="chat-empty">{error || 'Opening your chat…'}</div></main>;
  const seen = view.messages;
  const last = [...seen].reverse().find((m) => m.role === 'customer');
  const pending = sending && last?.text !== sending;
  return (
    <main className="chat" lang={view.language === 'hinglish' ? 'hi-Latn' : view.language}>
      <header className="chat-head">
        <span className="avatar" aria-hidden>D</span>
        <div>
          <h1>Dellivery</h1>
          <p>{view.with_person ? 'You are chatting with our team' : `About your ${view.brand} order`}</p>
        </div>
        <a className="chat-call" href={`/call/${token}`}>Call</a>
      </header>
      <div className="chat-log" role="log" aria-live="polite">
        <div className="chat-inner">
          {seen.map((m) => <Bubble key={m.id} mine={m.role === 'customer'} text={m.text} at={m.created_at} />)}
          {pending && <Bubble mine text={sending!} />}
          {sending && <div className="typing" aria-label="Dellivery is typing"><i /><i /><i /></div>}
          <div ref={end} />
        </div>
      </div>
      {error && <p className="chat-error" role="alert">{error}</p>}
      <form className="chat-box" onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={PLACEHOLDER[view.language]} aria-label="Message" maxLength={2000} autoFocus autoComplete="off" enterKeyHint="send" />
        <button disabled={!text.trim() || !!sending}>Send</button>
      </form>
    </main>
  );
}

function Bubble({ mine, text, at }: { mine: boolean; text: string; at?: string }) {
  return <div className={`bubble ${mine ? 'mine' : ''}`}><span><Text text={text} /></span>{at && <time>{clock(at)}</time>}</div>;
}
