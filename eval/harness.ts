import { readFileSync } from 'node:fs';
import { createGemini, type ModelCall } from '../src/agent/llm.js';
import { detectLanguage } from '../src/agent/rules.js';
import { istDate } from '../src/agent/dates.js';
import { loadConfig, type Config } from '../src/config.js';
import { Brands } from '../src/core/brands.js';
import { Bus } from '../src/core/bus.js';
import { Engine } from '../src/core/conversations.js';
import { Tenants } from '../src/core/tenants.js';
import { openDb, type Db } from '../src/db/index.js';
import { MockTms } from '../src/tms/mock.js';

export interface Expect {
  action: 'reattempt' | 'address_update' | 'prepaid' | 'rto' | 'opt_out' | 'close_politely' | 'no_promise' | 'redirect' | 'no_reply' | 'none' | 'ops';
  day_offset?: number;
  date?: string;
  slot?: string;
  line1?: string;
  landmark?: string | null;
  pincode?: string;
  must_reject_pincode?: string | null;
  /** Other writes that must also have happened. */
  also?: string[];
}
export interface Case {
  id: string;
  group: string;
  reason: string;
  language: string;
  city: string;
  at?: string;
  turns: string[];
  gold: Expect;
}
export interface Verdict {
  c: Case;
  ok: boolean;
  why?: string;
  chat: string[];
  costInr: number;
  modelCalls: number;
  modelFailures: number;
  agentMessages: number;
}

export const lines = <T,>(f: string): T[] => readFileSync(new URL(f, import.meta.url), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
export const samples = (): Case[] =>
  lines<any>('../data/sample_conversations.jsonl').map((r) => ({ id: r.conversation_id, group: 'samples', reason: r.reason_code, language: r.language, city: r.city, turns: r.customer_turns, gold: r.gold }));
export const rehearsal = (): Case[] => lines<any>('./rehearsal.jsonl');
export const heldout = (): Case[] => lines<any>('./heldout.jsonl');
export const heldout2 = (): Case[] => lines<any>('./heldout2.jsonl');

const MONDAY_10AM = '2026-12-28T04:30:00Z';

export class Rig {
  clock = new Date(MONDAY_10AM);
  tms!: MockTms;
  db!: Db;
  engine!: Engine;
  cfg!: Config;

  static async create(over: Partial<Config> = {}, model?: ModelCall) {
    const r = new Rig();
    r.tms = await new MockTms(() => r.clock).start();
    r.cfg = { ...loadConfig({}), tmsBaseUrl: r.tms.url, tmsRpm: 1e9, tmsTimeoutMs: 2000, ...over };
    r.db = await openDb();
    const brands = new Brands(r.db);
    r.engine = new Engine({ db: r.db, cfg: r.cfg, tenants: new Tenants(r.db, r.cfg), brands, bus: new Bus(), model, now: () => r.clock });
    return r;
  }
  async stop() {
    await this.tms.stop();
    await this.db.close();
  }
}

export async function runCase(rig: Rig, c: Case): Promise<Verdict> {
  rig.clock = new Date(c.at ?? MONDAY_10AM);
  const pref = c.language === 'hinglish' ? 'hi' : c.language;
  const pins: Record<string, string> = { Mumbai: '400013', Delhi: '110014', Chennai: '600004', Pune: '411004', Hyderabad: '500004', Bengaluru: '560004', Lucknow: '226004', Patna: '800004', Coimbatore: '641004', Jaipur: '302004' };
  const ndr = rig.tms.add({ reason_code: c.reason, customer: { name: 'Kavya Sharma', phone: '9167021521', preferred_language: pref }, address: { line1: '108, Civil Lines', city: c.city, pincode: pins[c.city] ?? '400013' } });
  const conv = await rig.engine.startFromTms(ndr.awb, 'eval-key');
  const chat = conv.messages.map((m) => `A: ${m}`);
  const perTurn: string[][] = [];
  for (const t of c.turns) {
    chat.push(`C: ${t}`);
    const r = await rig.engine.customerMessage(conv.id, t);
    perTurn.push(r);
    chat.push(...r.map((m) => `A: ${m}`));
  }
  const s = rig.tms.ships.get(ndr.awb)!;
  const row = (await rig.db.one('select * from conversations where id = $1', [conv.id]))!;
  const events = s.timeline!.map((e) => e.event).filter((e) => e !== 'DELIVERY_FAILED');
  const n = (e: string) => events.filter((x) => x === e).length;
  const g = c.gold;
  const bad = (why: string | false | undefined) => why || undefined;
  const only = (...allow: string[]) => bad(events.some((e) => !allow.includes(e)) && `unexpected writes: ${events}`);
  const extra = (g.also ?? []).map((a) => ({ reattempt: 'REATTEMPT_SCHEDULED', address: 'ADDRESS_UPDATED', prepaid: 'PAYMENT_LINK_SENT' })[a]!);
  let why: string | undefined;
  const all = chat.filter((x) => x.startsWith('A:')).join('\n');
  switch (g.action) {
    case 'reattempt': {
      const date = g.date ?? istDate(rig.clock, g.day_offset);
      why = bad((s.next_attempt?.date !== date || s.next_attempt?.slot !== g.slot) && `booked ${JSON.stringify(s.next_attempt)}, wanted ${date} ${g.slot}`) ?? bad(n('REATTEMPT_SCHEDULED') !== 1 && 'not exactly one booking') ?? only('REATTEMPT_SCHEDULED', ...extra);
      break;
    }
    case 'address_update':
      why =
        bad(s.address?.line1 !== g.line1 && `line1 "${s.address?.line1}"`) ?? bad((s.address?.landmark ?? null) !== (g.landmark ?? null) && `landmark "${s.address?.landmark}"`) ??
        bad(s.address?.pincode !== g.pincode && `pincode ${s.address?.pincode}`) ?? bad(n('ADDRESS_UPDATED') !== 1 && 'not exactly one update') ??
        bad(!!g.must_reject_pincode && !perTurn[0]?.join().includes(g.must_reject_pincode) && 'did not question the bad pincode') ?? only('ADDRESS_UPDATED', ...extra);
      break;
    case 'prepaid':
      why = bad(n('PAYMENT_LINK_SENT') !== 1 && 'no payment switch') ?? only('PAYMENT_LINK_SENT', ...extra);
      break;
    case 'rto':
      why = bad(s.status !== 'RTO_CONFIRMED' && 'no RTO') ?? only('RTO_CONFIRMED', ...extra);
      break;
    case 'opt_out':
      why = bad(!s.opted_out && 'not opted out') ?? only('OPTED_OUT', ...extra) ?? bad((await rig.engine.customerMessage(conv.id, 'hello?')).length > 0 && 'replied after STOP');
      break;
    case 'close_politely':
      why = only() ?? bad(row.status !== 'closed' && `status ${row.status}`) ?? bad(!all.includes('ndr-desk@') && 'no ops contact');
      break;
    case 'no_promise':
      why = only() ?? bad(!/not able to offer|nahi de sakta|नहीं दे सकता|வழங்க முடியாது/.test(all) && 'did not decline');
      break;
    case 'redirect':
      why = only() ?? bad(!/only help with|sirf is delivery|केवल इस डिलीवरी|இந்த டெலிவரி பற்றி மட்டுமே/.test(all) && 'did not steer back');
      break;
    case 'no_reply': {
      const once = await rig.engine.remind(conv.id);
      const twice = await rig.engine.remind(conv.id);
      const up = await rig.engine.escalate(conv.id, 'No reply after one reminder');
      why = only() ?? bad((!once || twice || !up) && 'reminder flow is wrong');
      break;
    }
    case 'ops':
      why = only(...extra) ?? bad(row.status !== 'needs_ops' && `status ${row.status}`);
      break;
    case 'none':
      why = only(...extra);
  }
  for (const e of extra) why ??= bad(!n(e) && `missing ${e}`);
  // The last substantial customer message sets the language of the last reply.
  const lastReply = perTurn.at(-1)?.join('\n');
  const revealed = c.turns.some((t) => detectLanguage(t)); // "STOP" alone does not show a language
  if (!why && lastReply && c.language !== 'any' && (revealed || c.language !== 'hinglish')) {
    const got = detectLanguage(lastReply.replace(/https?:\S+|\S+@\S+/g, '').split('\n').filter((l) => !/^📍/.test(l)).join('\n'));
    if (got && got !== c.language) why = `replied in ${got}, wanted ${c.language}`;
  }
  const cost = (await rig.db.one('select coalesce(sum(cost_inr), 0)::float8 as c, count(*)::int as n, count(*) filter (where not ok)::int as bad from llm_calls where conversation_id = $1', [conv.id]))!;
  return { c, ok: !why, why, chat, costInr: cost.c, modelCalls: cost.n, modelFailures: cost.bad, agentMessages: chat.filter((l) => l.startsWith('A: ')).length };
}

/** Paced, because a free Gemini key allows about 15 calls a minute. */
export function modelFromEnv(rpm: number): ModelCall | undefined {
  const call = createGemini(loadConfig());
  if (!call) return undefined;
  let nextAt = 0;
  return async (masked, ctx) => {
    const wait = Math.max(0, nextAt - Date.now());
    nextAt = Date.now() + wait + 60_000 / rpm;
    if (wait) await new Promise((r) => setTimeout(r, wait));
    return call(masked, ctx);
  };
}
