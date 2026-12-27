import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError, LANGS, REASONS, STATUSES, useStream, when } from './api';
import { Brands } from './Brands';
import { Detail } from './Detail';
import { Numbers } from './Numbers';

interface Me { name: string; live: boolean; brands: string[]; last_poll?: { at: string; open: number; new: number; error?: string } }
type Filters = { status: string; reason: string; brand: string; language: string; mode: string; q: string };
const NONE: Filters = { status: '', reason: '', brand: '', language: '', mode: '', q: '' };

/** The address holds the view, so a chat can be shared as a link and Back works. */
const readPath = () => {
  const [, , view = 'chats', id] = location.pathname.split('/');
  return { view, id };
};

export function Ops() {
  const [me, setMe] = useState<Me | null>();
  const [path, setPath] = useState(readPath);
  const [tick, setTick] = useState(0);
  const changed = useRef(new Set<string>());
  const timer = useRef<number>(undefined);
  const loadMe = useCallback(() => api<Me>('/api/ops/me').then(setMe, (e: ApiError) => setMe(e.status === 401 ? null : undefined)), []);
  useEffect(() => {
    document.title = 'NDR Rescue console';
    void loadMe();
    const back = () => setPath(readPath());
    const out = () => setMe(null); // the session ran out: ask to sign in again, on the same page
    addEventListener('popstate', back);
    addEventListener('signed-out', out);
    return () => { removeEventListener('popstate', back); removeEventListener('signed-out', out); };
  }, [loadMe]);
  // Many chats can change at once; refresh the screen at most twice a second.
  const live = useStream(me ? '/api/ops/stream' : null, (id) => {
    changed.current.add(id);
    timer.current ??= window.setTimeout(() => { timer.current = undefined; setTick((t) => t + 1); }, 500);
  });
  const go = (view: string, id?: string) => {
    history.pushState(null, '', `/ops/${view}${id ? `/${id}` : ''}`);
    setPath({ view, id });
  };

  if (me === undefined) return <div className="center">Loading…</div>;
  if (me === null) return <Login onDone={loadMe} />;
  const tabs = [['chats', 'Chats'], ['numbers', 'Numbers'], ['brands', 'Brand rules']] as const;
  return (
    <div className="ops">
      <header className="bar">
        <strong className="logo"><img src="/icon.svg" alt="" width="24" height="24" />NDR Rescue</strong>
        <nav>{tabs.map(([v, label]) => <button key={v} aria-current={path.view === v ? 'page' : undefined} onClick={() => go(v)}>{label}</button>)}</nav>
        <span className={`live ${live ? 'on' : ''}`}>{live ? 'Live' : 'Reconnecting'}</span>
        <span className="who">{me.name}</span>
        <button className="quiet" onClick={() => void api('/api/ops/logout', { method: 'POST' }).then(() => setMe(null))}>Sign out</button>
      </header>
      {path.view === 'numbers' ? <Numbers tick={tick} /> : path.view === 'brands' ? <Brands /> : (
        <Chats me={me} tick={tick} selected={path.id} open={(id) => go('chats', id)} />
      )}
    </div>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    try { await api('/api/ops/login', { body: { name, password } }); onDone(); } catch (err) { setError((err as Error).message); }
  };
  return (
    <main className="login">
      <form onSubmit={submit}>
        <img src="/icon.svg" alt="" width="44" height="44" />
        <h1>NDR Rescue</h1>
        <p>Failed deliveries, the chats that rescue them, and what the TMS says about each one.</p>
        <label>Your name<input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={40} autoFocus autoComplete="name" /></label>
        <label>Team password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary">Sign in</button>
      </form>
    </main>
  );
}

function Chats({ me, tick, selected, open }: { me: Me; tick: number; selected?: string; open: (id?: string) => void }) {
  const [f, setF] = useState<Filters>(NONE);
  const [data, setData] = useState<{ total: number; rows: any[] }>();
  const [limit, setLimit] = useState(1);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const run = useRef(0);
  useEffect(() => {
    const mine = ++run.current;
    const load = async () => {
      try {
        const base = Object.entries(f).filter(([, v]) => v);
        const pages = await Promise.all(Array.from({ length: limit }, (_, i) => api(`/api/ops/conversations?${new URLSearchParams([...base, ['offset', String(i * 50)]])}`)));
        if (run.current !== mine) return;
        setData({ total: pages[0].total, rows: pages.flatMap((p) => p.rows) });
        setError('');
      } catch (e) { if (run.current === mine) setError((e as Error).message); }
    };
    const t = setTimeout(load, f.q ? 200 : 0);
    return () => clearTimeout(t);
  }, [f, tick, limit]);
  const set = (k: keyof Filters) => (v: string) => { setLimit(1); setF({ ...f, [k]: v }); };
  const filtered = Object.values(f).some(Boolean);

  return (
    <div className={`desk ${selected ? 'has-chat' : ''}`}>
      <section className="list" aria-label="Chats">
        <div className="filters">
          <input type="search" placeholder="AWB or customer name" aria-label="Search" value={f.q} onChange={(e) => set('q')(e.target.value)} />
          <Pick label="Status" value={f.status} set={set('status')} options={STATUSES} />
          <Pick label="Reason" value={f.reason} set={set('reason')} options={REASONS} />
          <Pick label="Brand" value={f.brand} set={set('brand')} options={Object.fromEntries(me.brands.map((b) => [b, b]))} />
          <Pick label="Language" value={f.language} set={set('language')} options={LANGS} />
          <Pick label="Source" value={f.mode} set={set('mode')} options={{ live: 'Live', demo: 'Test shipments', eval: 'Automated tests' }} />
        </div>
        <div className="list-head">
          <span>{data ? `${data.total} ${data.total === 1 ? 'chat' : 'chats'}` : 'Loading…'}</span>
          {filtered && <button className="link" onClick={() => setF(NONE)}>Clear filters</button>}
          {me.live && <button className="link push" onClick={() => setCreating(true)}>New test shipment</button>}
        </div>
        {error && <p className="error pad" role="alert">{error}</p>}
        <ul>
          {data?.rows.map((r) => (
            <li key={r.id}>
              <button className={`row ${r.status}`} aria-current={r.id === selected ? 'true' : undefined} onClick={() => open(r.id)}>
                <span className="row-top"><b>{r.customer_name ?? 'Customer'}</b><time>{when(r.updated_at)}</time></span>
                <span className="row-mid">{REASONS[r.reason_code] ?? r.reason_code} · {r.brand} · {LANGS[r.language]}</span>
                <span className="row-last">{r.last_role === 'customer' ? '' : r.last_role === 'human' ? 'Team: ' : 'Agent: '}{r.last_message ?? 'Not contacted'}</span>
                <span className="row-foot"><Status s={r.status} />{r.handler === 'human' && <span className="held">{r.assigned_to} has this chat</span>}<code>{r.awb}</code></span>
              </button>
            </li>
          ))}
        </ul>
        {data && !data.rows.length && <p className="empty">{filtered ? 'No chats match these filters.' : me.live ? 'No chats yet. They appear here when the TMS reports a failed delivery.' : 'The TMS is not connected. Set TMS_API_KEY to bring in failed deliveries.'}</p>}
        {data && data.rows.length < data.total && <button className="more" onClick={() => setLimit(limit + 1)}>Show more</button>}
        {me.last_poll && <p className="poll">{me.last_poll.error ? `The last TMS check failed: ${me.last_poll.error}` : `TMS checked at ${when(me.last_poll.at)}: ${me.last_poll.open} open, ${me.last_poll.new} new`}</p>}
      </section>
      {selected ? <Detail key={selected} id={selected} tick={tick} me={me.name} close={() => open()} /> : <div className="nothing"><p>Choose a chat to read it, see what the TMS recorded, or take over.</p></div>}
      {creating && <NewTest close={() => setCreating(false)} done={(id) => { setCreating(false); open(id); }} />}
    </div>
  );
}

export function Pick({ label, value, set, options }: { label: string; value: string; set: (v: string) => void; options: Record<string, string> }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => set(e.target.value)} className={value ? 'on' : ''}>
      <option value="">{label}: all</option>
      {Object.entries(options).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select>
  );
}
export const Status = ({ s }: { s: string }) => <span className={`status ${s}`}>{STATUSES[s] ?? s}</span>;

export function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} onClose={close} onClick={(e) => e.target === ref.current && close()}><div className="dialog"><h2>{title}</h2>{children}</div></dialog>;
}

function NewTest({ close, done }: { close: () => void; done: (id: string) => void }) {
  const [b, setB] = useState({ reason_code: 'CUSTOMER_NOT_REACHABLE', language: 'hinglish', customer_name: 'Asha' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { done((await api('/api/ops/test-ndr', { body: b })).conversation_id); } catch (err) { setError((err as Error).message); setBusy(false); }
  };
  return (
    <Dialog title="New test shipment" close={close}>
      <form onSubmit={submit} className="form">
        <p>This creates a failed delivery in the TMS sandbox and starts the chat. You then reply as the customer.</p>
        <label>Reason<select value={b.reason_code} onChange={(e) => setB({ ...b, reason_code: e.target.value })}>{Object.entries(REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Language<select value={b.language} onChange={(e) => setB({ ...b, language: e.target.value })}>{Object.entries(LANGS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label>Customer name<input value={b.customer_name} onChange={(e) => setB({ ...b, customer_name: e.target.value })} required maxLength={40} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions"><button type="button" onClick={close}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Creating…' : 'Create and start chat'}</button></div>
      </form>
    </Dialog>
  );
}
