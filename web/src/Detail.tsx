import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ACTIONS, api, clock, clockS, day, inr, LANGS, REASONS, TMS } from './api';
import { Text } from './Chat';
import { Dialog, Status } from './Ops';

const SLOTS: Record<string, string> = { morning: 'morning', afternoon: 'afternoon', evening: 'evening' };
const dateText = (d?: string) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) : '');
function describe(action: string, p: any): string {
  if (action === 'reattempt') return `${dateText(p?.date)}, ${SLOTS[p?.slot] ?? p?.slot}`;
  if (action === 'address') return [p?.line1, p?.landmark, p?.city, p?.pincode].filter(Boolean).join(', ');
  if (action === 'rto') return p?.reason ?? '';
  return '';
}
const INTENTS: Record<string, string> = { yes: 'yes', no: 'no', stop: 'stop messages', want: 'wants it', refuse: 'does not want it', prepaid: 'pay online', cash: 'has cash', human: 'wants a person', promise: 'asked for money off', abuse: 'angry', order_info: 'asked about the order', received: 'already received', paid: 'already paid' };
const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dateRef = (d: any) => (!d ? '' : d.kind === 'offset' ? ['today', 'tomorrow', 'day after tomorrow'][d.days] ?? `in ${d.days} days` : d.kind === 'weekday' ? WEEK[d.day] : d.kind === 'date' ? `date ${d.day}${d.month ? `/${d.month}` : ''}` : d.kind === 'asap' ? 'as soon as possible' : 'a later week');
const actor = (a?: string) => (!a || a === 'agent' ? 'the agent' : a.replace(/^human:/, ''));

/** One plain sentence per event, so a person can explain any booking from this list alone. */
function explain(e: any): { text: string; note?: string; tone?: 'good' | 'warn' | 'bad' } {
  const d = e.detail ?? {};
  const a = ACTIONS[d.action] ?? d.action;
  switch (e.type) {
    case 'ndr_received': return { text: `Delivery failed: ${REASONS[d.reason] ?? d.reason}`, note: d.remark ? `Courier wrote: ${d.remark}` : undefined };
    case 'conversation_started': return { text: `Agent sent the first message in ${LANGS[d.language] ?? d.language}` };
    case 'not_contacted_opted_out': return { text: 'Not contacted, because this customer opted out earlier', tone: 'warn' };
    case 'customer_understood': {
      const said = [...(d.intents ?? []).map((i: string) => INTENTS[i] ?? i.replaceAll('_', ' ')), dateRef(d.date), d.slot].filter(Boolean).join(', ');
      return { text: `Customer said: ${said || 'something we could not read'}`, note: d.by === 'rules' ? undefined : 'Read by the language model from masked text' };
    }
    case 'confirmation_asked': {
      const p = d.proposal ?? {};
      return { text: 'Agent asked the customer to confirm', note: [p.address && `Address: ${describe('address', p.address)}`, p.prepaid && 'Online payment', p.reattempt && describe('reattempt', p.reattempt), p.rto && 'Return to seller'].filter(Boolean).join('. ') };
    }
    case 'pincode_checked': return { text: `Pincode ${d.pincode} ${d.serviceable ? 'can be delivered to' : 'cannot be delivered to'}`, tone: d.serviceable ? undefined : 'warn' };
    case 'write_decided': return { text: `${a} decided by ${actor(d.actor)}`, note: describe(d.action, d.payload) };
    case 'write_skipped': return { text: `${a} not sent again`, note: 'The TMS already shows it' };
    case 'write_response_lost': return { text: 'The TMS did not answer', note: `Try ${d.attempt}. Retrying with the same key, so it cannot book twice.`, tone: 'warn' };
    case 'write_failed_try': return { text: `The TMS returned an error (${d.status})`, note: `Try ${d.attempt}. Retrying with the same key.`, tone: 'warn' };
    case 'write_rate_limited': return { text: 'The TMS asked us to slow down', note: 'Waiting, then trying again' };
    case 'write_replayed': return { text: 'The earlier try had gone through', note: 'Nothing was booked twice', tone: 'good' };
    case 'write_mismatch': return { text: 'The TMS answer did not match what we asked', note: 'Reading the shipment to check', tone: 'warn' };
    case 'write_not_applied': return { text: 'The TMS had not applied the change', tone: 'warn' };
    case 'write_confirmed': return { text: `${a} saved in the TMS`, note: describe(d.action, d.payload), tone: 'good' };
    case 'write_rejected': return { text: `${a} refused by the TMS`, note: d.message ?? d.code, tone: 'bad' };
    case 'write_unconfirmed': return { text: 'Still not confirmed', note: 'Retrying in the background', tone: 'warn' };
    case 'reminder_sent': return { text: 'One reminder sent' };
    case 'handed_to_ops': return { text: 'Handed to the team', note: d.why, tone: 'warn' };
    case 'human_took_over': return { text: `${d.who} took over the chat` };
    case 'handed_back_to_agent': return { text: `${d.who} handed the chat back to the agent` };
    case 'voice_call_placed': return { text: d.by === 'phone' ? 'Phone call placed' : 'Voice call offered in the browser' };
    case 'voice_call_failed': return { text: 'The phone call could not be placed', tone: 'bad' };
    case 'outcome': return { text: `Outcome recorded: ${String(d.outcome).replaceAll('_', ' ')}`, note: d.by ? `By ${d.by}` : undefined };
    default: return { text: e.type.replaceAll('_', ' ') };
  }
}

export function Detail({ id, tick, me, close }: { id: string; tick: number; me: string; close: () => void }) {
  const [d, setD] = useState<any>();
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [act, setAct] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const load = () => api(`/api/ops/conversations/${id}`).then(setD, (e) => setError(e.message));
  useEffect(() => void load(), [id, tick]);
  useLayoutEffect(() => void end.current?.scrollIntoView({ block: 'nearest' }), [d?.messages.length]);

  async function doIt(path: string, body: unknown = {}) {
    setBusy(true);
    setError('');
    try {
      const r = await api(`/api/ops/conversations/${id}/${path}`, { body });
      await load();
      return r;
    } catch (e) { setError((e as Error).message); return undefined; } finally { setBusy(false); }
  }
  if (!d) return <div className="nothing"><p>{error || 'Loading…'}</p></div>;
  const { conversation: c, shipment: s } = d;
  const mine = c.handler === 'human' && c.assigned_to === me;
  const send = async (e: FormEvent) => { e.preventDefault(); if (text.trim() && (await doIt('messages', { text }))) setText(''); };

  return (
    <>
      <section className="talk" aria-label="Conversation">
        <header>
          <button className="back" onClick={close}>Back</button>
          <div><h2>{s.customer_name ?? 'Customer'}</h2><Status s={c.status} /></div>
          {c.handler === 'agent'
            ? <button disabled={busy || s.opted_out} onClick={() => void doIt('takeover')}>Take over</button>
            : mine ? <button disabled={busy} onClick={() => void doIt('handback')}>Hand back to agent</button> : <span className="held">{c.assigned_to} has this chat</span>}
        </header>
        {c.escalation_reason && <p className="why">{c.escalation_reason}</p>}
        <div className="log">
          {d.messages.map((m: any, i: number) => (
            <div key={m.id} className="line">
              {(i === 0 || day(m.created_at) !== day(d.messages[i - 1].created_at)) && <span className="daymark">{day(m.created_at)}</span>}
              <div className={`msg ${m.role}`}><span><Text text={m.text} /></span><small>{m.role === 'customer' ? s.customer_name ?? 'Customer' : m.role === 'human' ? 'Team' : 'Agent'}, {clock(m.created_at)}</small></div>
            </div>
          ))}
          <div ref={end} />
        </div>
        {error && <p className="error pad" role="alert">{error}</p>}
        {mine && !s.opted_out ? (
          <form className="reply" onSubmit={send}>
            <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} placeholder={`Reply in ${LANGS[c.language]}`} aria-label="Reply" rows={2} maxLength={2000} />
            <button className="primary" disabled={busy || !text.trim()}>Send</button>
          </form>
        ) : <p className="foot">{s.opted_out ? 'This customer opted out. Nobody can message them.' : c.handler === 'human' ? `${c.assigned_to} is replying.` : 'The agent is replying. Take over to write yourself.'}</p>}
      </section>

      <aside className="facts" aria-label="Shipment">
        <section className="slip">
          <div className="slip-top"><code>{s.awb}</code><span>{s.brand}</span></div>
          <p className="slip-state">{TMS[s.tms_status] ?? s.tms_status}</p>
          {s.next_attempt && s.tms_status === 'REATTEMPT_SCHEDULED' && <p className="slip-when">{describe('reattempt', s.next_attempt)}</p>}
          <dl>
            <div><dt>Reason</dt><dd>{REASONS[s.reason_code] ?? s.reason_code}</dd></div>
            <div><dt>Item</dt><dd>{s.item}</dd></div>
            <div><dt>Payment</dt><dd>{s.payment_mode === 'COD' ? `Cash, ₹${s.cod_amount}` : String(s.payment_mode).replaceAll('_', ' ').toLowerCase()}</dd></div>
            <div><dt>Address</dt><dd>{describe('address', s.address)}</dd></div>
            <div><dt>Phone</dt><dd>{s.phone ?? '–'}</dd></div>
            <div><dt>Model cost</dt><dd>{d.cost.calls ? `${inr(d.cost.inr)} for ${d.cost.calls} ${d.cost.calls === 1 ? 'message' : 'messages'}` : 'None used'}</dd></div>
          </dl>
        </section>
        {mine && !s.opted_out && (
          <div className="tools"><h3>Change the shipment</h3>
            <button onClick={() => setAct('reattempt')}>Book re-attempt</button><button onClick={() => setAct('address')}>Change address</button>
            <button onClick={() => setAct('payment-mode')}>Switch to online payment</button><button onClick={() => setAct('rto')}>Return to seller</button>
          </div>
        )}
        <div className="tools"><h3>Customer side</h3>
          <a href={c.chat_url} target="_blank" rel="noreferrer">Open customer chat</a>
          {!s.opted_out && <a href={c.call_url} target="_blank" rel="noreferrer" onClick={() => void doIt('call')}>Call customer</a>}
          {c.status === 'waiting_customer' && c.handler === 'agent' && (c.reminded_at
            ? <button disabled={busy} onClick={() => void doIt('escalate')}>Skip the wait: hand to team</button>
            : <button disabled={busy} onClick={() => void doIt('remind')}>Skip the wait: send reminder</button>)}
        </div>
        <section className="timeline">
          <h3>What happened</h3>
          <ol>
            {d.timeline.map((e: any) => {
              const x = explain(e);
              return <li key={e.id} className={x.tone}><time title={day(e.at)}>{clockS(e.at)}</time><p>{x.text}{x.note && <small>{x.note}</small>}</p></li>;
            })}
          </ol>
        </section>
      </aside>
      {act && <Change action={act} s={s} close={() => setAct('')} save={async (payload) => {
        const r = await doIt('write', { action: act, payload });
        if (r?.status === 'rejected') setError(`The TMS refused this change (${r.code}).`);
        setAct('');
      }} />}
    </>
  );
}

function Change({ action, s, close, save }: { action: string; s: any; close: () => void; save: (p: any) => Promise<void> }) {
  const dates = Array.from({ length: 4 }, (_, i) => new Date(Date.now() + 5.5 * 3600_000 + i * 86400_000).toISOString().slice(0, 10)).filter((d) => new Date(`${d}T00:00:00Z`).getUTCDay() !== 0);
  const [p, setP] = useState<any>(action === 'reattempt' ? { date: dates[1] ?? dates[0], slot: 'morning' } : action === 'address' ? { line1: s.address?.line1 ?? '', landmark: s.address?.landmark ?? '', city: s.address?.city ?? '', pincode: s.address?.pincode ?? '' } : action === 'rto' ? { reason: 'Customer refused' } : { mode: 'prepaid' });
  const [busy, setBusy] = useState(false);
  const field = (k: string, label: string, extra = {}) => <label>{label}<input value={p[k]} onChange={(e) => setP({ ...p, [k]: e.target.value })} {...extra} /></label>;
  return (
    <Dialog title={ACTIONS[action]!} close={close}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); setBusy(true); void save(action === 'address' ? { ...p, landmark: p.landmark || null } : p); }}>
        <p>This is saved in the TMS for {s.awb}. Agree it with the customer first.</p>
        {action === 'reattempt' && <>
          <label>Day<select value={p.date} onChange={(e) => setP({ ...p, date: e.target.value })}>{dates.map((d) => <option key={d} value={d}>{dateText(d)}</option>)}</select></label>
          <label>Time<select value={p.slot} onChange={(e) => setP({ ...p, slot: e.target.value })}><option value="morning">Morning</option><option value="afternoon">Afternoon</option><option value="evening">Evening</option></select></label>
        </>}
        {action === 'address' && <>{field('line1', 'House and street', { required: true, minLength: 5 })}{field('landmark', 'Landmark (optional)')}{field('city', 'City', { required: true })}{field('pincode', 'Pincode', { required: true, pattern: '\\d{6}', inputMode: 'numeric' })}</>}
        {action === 'rto' && <>{field('reason', 'Reason', { required: true, minLength: 3 })}<p className="warn">The seller pays for the return, and the customer will not get this parcel.</p></>}
        {action === 'payment-mode' && <p>The customer pays through a link instead of cash.</p>}
        <div className="actions"><button type="button" onClick={close}>Cancel</button><button className="primary" disabled={busy}>{busy ? 'Saving…' : action === 'rto' ? 'Confirm return' : 'Save in TMS'}</button></div>
      </form>
    </Dialog>
  );
}
