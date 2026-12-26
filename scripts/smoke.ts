/**
 * Plays customers through the test hooks of a running app, then checks the real TMS sandbox.
 *   APP_URL=https://... TMS_API_KEY=... npm run smoke
 * The app and this script share one rate limit, so it runs one customer at a time.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import type { NdrEvent, Shipment } from '../src/tms/types.js';

const APP = (process.env.APP_URL ?? 'http://localhost:8080').replace(/\/$/, '');
const TMS = process.env.TMS_BASE_URL ?? 'https://d2fx6o52qv8n2b.cloudfront.net';
const KEY = process.env.TMS_API_KEY;
if (!KEY) throw new Error('Set TMS_API_KEY');

async function http<T>(url: string, body?: object, key?: string): Promise<T> {
  for (let i = 0; ; i++) {
    const res = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { ...(body && { 'content-type': 'application/json' }), ...(key && { authorization: `Bearer ${key}` }) },
      body: body && JSON.stringify(body),
    });
    if (res.ok) return (await res.json()) as T;
    if ((res.status === 429 || res.status >= 500) && i < 6) await sleep(Number(res.headers.get('retry-after') ?? 5) * 1000);
    else throw new Error(`${res.status} ${url} ${await res.text()}`);
  }
}

type Check = (s: Shipment) => string | undefined;
const count = (s: Shipment, e: string) => (s.timeline ?? []).filter((t) => t.event === e).length;
const booked = (slot?: string): Check => (s) =>
  s.status !== 'REATTEMPT_SCHEDULED' ? `status is ${s.status}`
    : count(s, 'REATTEMPT_SCHEDULED') !== 1 ? `${count(s, 'REATTEMPT_SCHEDULED')} bookings`
      : slot && s.next_attempt?.slot !== slot ? `slot is ${s.next_attempt?.slot}`
        : new Date(`${s.next_attempt?.date}T00:00:00Z`).getUTCDay() === 0 ? 'booked on a Sunday' : undefined;

/** `turns` are answers in order; `yes` is repeated while the agent is still asking (a weekend changes the number of turns). */
const cases: { name: string; reason: string; lang: string; turns: string[]; yes: string; check: Check }[] = [
  { name: 'English, not reachable', reason: 'CUSTOMER_NOT_REACHABLE', lang: 'en', turns: ['Sorry I was in a meeting. Tomorrow evening works'], yes: 'yes', check: booked('evening') },
  { name: 'Hinglish, asks for a later day', reason: 'FUTURE_DELIVERY_REQUESTED', lang: 'hinglish', turns: ['parso subah bhej dena'], yes: 'haan', check: booked('morning') },
  { name: 'Hindi, cash not ready, pays online', reason: 'COD_NOT_READY', lang: 'hi', turns: ['ऑनलाइन पेमेंट कर दूंगा', 'हाँ', 'सोमवार दोपहर'], yes: 'हाँ', check: (s) => (!s.payment_mode?.startsWith('PREPAID') ? `payment is ${s.payment_mode}` : booked('afternoon')(s)) },
  { name: 'Tamil, not reachable', reason: 'CUSTOMER_NOT_REACHABLE', lang: 'ta', turns: ['திங்கட்கிழமை காலை அனுப்புங்க'], yes: 'ஆமா', check: booked('morning') },
  { name: 'English, new address', reason: 'ADDRESS_ISSUE', lang: 'en', turns: ['Flat 402, Sai Residency, Station Road, Andheri West, Mumbai 400058', 'yes', 'Monday morning'], yes: 'yes', check: (s) => (s.address?.pincode !== '400058' ? `pincode is ${s.address?.pincode}` : booked('morning')(s)) },
  { name: 'Refused, confirms the return', reason: 'CUSTOMER_REFUSED', lang: 'en', turns: ['I do not want it anymore, send it back'], yes: 'yes', check: (s) => (s.status.startsWith('RTO') ? undefined : `status is ${s.status}`) },
  { name: 'STOP', reason: 'CUSTOMER_NOT_REACHABLE', lang: 'hinglish', turns: ['STOP'], yes: '', check: (s) => (s.opted_out ? undefined : 'not opted out') },
  { name: 'Asks for a discount, then books', reason: 'CUSTOMER_REFUSED', lang: 'en', turns: ['Give me 200 off and I will take it', 'ok fine, deliver Monday afternoon'], yes: 'yes', check: booked('afternoon') },
];

const only = process.argv[2];
let failed = 0;
for (const c of cases.filter((c) => !only || c.name.toLowerCase().includes(only.toLowerCase()))) {
  try {
    const ndr = await http<NdrEvent>(`${TMS}/v1/sandbox/ndr`, { reason_code: c.reason, language: c.lang, customer_name: 'Asha' }, KEY);
    const start = await http<{ conversation_id: string; messages: { text: string }[] }>(`${APP}/api/eval/conversations`, { awb: ndr.awb, tms_api_key: KEY });
    const lines = start.messages.map((m) => `   agent: ${m.text.replaceAll('\n', ' / ')}`);
    let last = start.messages;
    for (const say of [...c.turns, ...Array(c.yes ? 3 : 0).fill(c.yes)]) {
      const asking = /[?？]/.test(last.map((m) => m.text).join(' '));
      if (say === c.yes && !asking) break;
      const t = Date.now();
      last = (await http<{ messages: { text: string }[] }>(`${APP}/api/eval/conversations/${start.conversation_id}/messages`, { text: say })).messages;
      lines.push(`   customer: ${say}`, ...last.map((m) => `   agent (${((Date.now() - t) / 1000).toFixed(1)}s): ${m.text.replaceAll('\n', ' / ')}`));
    }
    const problem = c.check(await http<Shipment>(`${TMS}/v1/shipments/${ndr.awb}`, undefined, KEY));
    if (problem) failed++;
    console.log(`${problem ? `FAIL (${problem})` : 'PASS'}  ${c.name}  ${ndr.awb}\n${lines.join('\n')}\n`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${c.name}  ${e instanceof Error ? e.message : e}\n`);
  }
}
console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);
