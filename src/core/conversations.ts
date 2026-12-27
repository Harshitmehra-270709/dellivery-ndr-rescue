import type { ModelCall } from '../agent/llm.js';
import type { PersonalData } from '../agent/mask.js';
import { currentQuestion, initialState, takeTurn, templateFacts, type Effects, type ShipmentFacts } from '../agent/policy.js';
import * as T from '../agent/templates.js';
import type { AgentState, Lang, Outcome } from '../agent/types.js';
import { understand } from '../agent/understand.js';
import type { Config } from '../config.js';
import type { Db, Row } from '../db/index.js';
import { TmsRejected } from '../tms/client.js';
import type { NdrEvent, Shipment, WriteAction } from '../tms/types.js';
import type { Brands } from './brands.js';
import type { Bus } from './bus.js';
import { newId, sha } from './crypto.js';
import { KeyedLock } from './lock.js';
import type { Tenants } from './tenants.js';
import { addEvent, WriteGate } from './writeGate.js';

export class NotFound extends Error {}
export class Conflict extends Error {}

export interface EngineDeps {
  db: Db;
  cfg: Config;
  tenants: Tenants;
  brands: Brands;
  bus: Bus;
  model?: ModelCall;
  now?: () => Date;
}
type Mode = 'live' | 'eval' | 'demo';

const NORTH = new Set(['Delhi', 'Lucknow', 'Patna', 'Jaipur', 'Mumbai']);
const TAMIL = new Set(['Chennai', 'Coimbatore']);

/** Best first guess. The customer's own first message decides from then on. */
export function openingLanguage(preferred: string | null | undefined, city: string | null | undefined, offered: Lang[]): Lang {
  const p = (preferred ?? '').toLowerCase();
  const guess: Lang =
    p === 'hinglish' || p === 'hi-latn' ? 'hinglish' : p.startsWith('hi') ? 'hi' : p.startsWith('ta') ? 'ta' : p.startsWith('en') ? 'en' : NORTH.has(city ?? '') ? 'hinglish' : TAMIL.has(city ?? '') ? 'ta' : 'en';
  return offered.includes(guess) ? guess : offered[0]!;
}

export class Engine {
  readonly gate: WriteGate;
  private readonly locks = new KeyedLock();
  readonly now: () => Date;

  constructor(readonly d: EngineDeps) {
    this.now = d.now ?? (() => new Date());
    this.gate = new WriteGate(d.db, d.tenants, d.bus, () => d.cfg.tmsTurnBudgetMs);
  }

  // ---------------------------------------------------------------- shipments

  async saveNdr(tenantId: string, n: NdrEvent): Promise<{ id: string; created: boolean }> {
    const id = `${tenantId}:${n.awb}`;
    const phone = n.customer?.phone ?? null;
    const rows = await this.d.db.query(
      `insert into shipments (id, tenant_id, awb, ndr_id, brand, reason_code, courier_remark, attempt_no, attempted_at, cod_amount, item,
         customer_name, phone, phone_hash, preferred_language, address, payment_mode)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) on conflict (id) do nothing returning id`,
      [id, tenantId, n.awb, n.ndr_id, n.brand, n.reason_code, n.courier_remark ?? null, n.attempt_no ?? null, n.attempted_at ?? null, n.cod_amount ?? null,
        n.items?.map((i) => i.name).filter(Boolean).join(', ') || 'parcel', n.customer?.name ?? null, phone, phone ? sha(`${tenantId}:${phone}`) : null,
        n.customer?.preferred_language ?? null, JSON.stringify(n.address ?? {}), n.payment_mode ?? 'COD'],
    );
    if (rows.length) await addEvent(this.d.db, id, null, 'ndr_received', { reason: n.reason_code, remark: n.courier_remark, attempt: n.attempt_no, attempted_at: n.attempted_at });
    return { id, created: rows.length > 0 };
  }

  private async syncShipment(id: string, s: Shipment) {
    await this.d.db.query(
      `update shipments set tms_status = $2, next_attempt = $3, address = coalesce($4, address), payment_mode = coalesce($5, payment_mode), opted_out = opted_out or $6, updated_at = now() where id = $1`,
      [id, s.status, s.next_attempt && s.status !== 'RTO_CONFIRMED' ? JSON.stringify(s.next_attempt) : null, s.address ? JSON.stringify(s.address) : null, s.payment_mode ?? null, s.opted_out ?? false],
    );
  }

  // ---------------------------------------------------------------- start

  /** Eval hook: read this shipment's NDR with the tester's key and start talking. */
  async startFromTms(awb: string, apiKey: string) {
    const tenantId = await this.d.tenants.ensure(apiKey, 'eval');
    const tms = await this.d.tenants.client(tenantId);
    const ndr = await tms.ndrByAwb(awb, { priority: 1, budgetMs: 45_000 });
    if (!ndr) throw new NotFound('No NDR for this AWB');
    const { id } = await this.saveNdr(tenantId, ndr);
    return this.start(id, 'eval');
  }

  async start(shipmentId: string, mode: Mode): Promise<{ id: string; token: string; messages: string[] }> {
    return this.locks.run(shipmentId, async () => {
      const { db } = this.d;
      let ship = await db.one('select * from shipments where id = $1', [shipmentId]);
      if (!ship) throw new NotFound('Unknown shipment');
      // One read before the first message: someone who opted out elsewhere must not hear from us.
      const tms = await this.d.tenants.client(ship.tenant_id);
      const current = await tms.shipment(ship.awb, mode === 'live' ? { priority: 8, budgetMs: 180_000 } : { priority: 1, budgetMs: 45_000 });
      await this.syncShipment(shipmentId, current);
      ship = (await db.one('select * from shipments where id = $1', [shipmentId]))!;

      const brand = this.d.brands.get(ship.brand);
      const lang = openingLanguage(ship.preferred_language, ship.address?.city, brand.languages);
      const state = initialState(ship.reason_code);
      const id = newId('conv');
      const token = newId('c');
      // All sandbox test NDRs share one phone number, so test chats honour opt-out per shipment, live chats per person.
      const blocked = ship.opted_out || (mode === 'live' && !!(await db.one('select 1 from opt_outs where tenant_id = $1 and phone_hash = $2', [ship.tenant_id, ship.phone_hash])));
      let text: string | undefined;
      let status = 'waiting_customer';
      if (blocked) {
        state.stage = 'opted_out';
        status = 'opted_out';
      } else if (ship.next_attempt) {
        state.stage = 'done';
        state.addressNeeded = false;
        state.done.reattempt = ship.next_attempt;
        status = 'resolved';
        text = T.alreadyBooked(lang, ship.next_attempt, this.now());
      } else if (ship.tms_status === 'RTO_CONFIRMED') {
        state.stage = 'done';
        state.done.rto = true;
        status = 'resolved';
        text = T.saved(lang, { rto: true }, this.now());
      } else {
        text = T.opening(lang, ship.reason_code, templateFacts(this.facts(ship), brand));
      }
      await db.query(
        `insert into conversations (id, shipment_id, token, mode, status, language, state, first_contact_at, last_agent_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$8)`,
        [id, shipmentId, token, mode, status, lang, JSON.stringify(state), text ? this.now() : null],
      );
      await addEvent(db, shipmentId, id, blocked ? 'not_contacted_opted_out' : 'conversation_started', { mode, language: lang, reason: ship.reason_code });
      if (text) await this.say(id, 'agent', text);
      this.d.bus.changed(id);
      return { id, token, messages: text ? [text] : [] };
    });
  }

  // ---------------------------------------------------------------- customer turn

  async customerMessage(conversationId: string, raw: string): Promise<string[]> {
    const text = raw.slice(0, 2000).trim();
    const first = await this.d.db.one('select shipment_id from conversations where id = $1', [conversationId]);
    if (!first) throw new NotFound('Unknown conversation');
    if (!text) return [];
    return this.locks.run(first.shipment_id, async () => {
      const { db } = this.d;
      const conv = (await db.one('select * from conversations where id = $1', [conversationId]))!;
      const ship = (await db.one('select * from shipments where id = $1', [conv.shipment_id]))!;
      await this.say(conversationId, 'customer', text);
      await db.query('update conversations set last_customer_at = $2, reminded_at = null, updated_at = now() where id = $1', [conversationId, this.now()]);
      const state: AgentState = conv.state;
      if (ship.opted_out) state.stage = 'opted_out';

      const u = await understand(
        text,
        { state, reason: ship.reason_code, known: this.personal(ship) },
        { model: (await this.modelAllowed(conversationId)) ? this.d.model : undefined, onUsage: (x) => this.logUsage(conversationId, x) },
      );
      // With a person in charge the agent stays quiet. STOP still works.
      if (conv.handler === 'human' && !u.intents.has('stop')) {
        this.d.bus.changed(conversationId);
        return [];
      }
      const brand = this.d.brands.get(ship.brand);
      const lang: Lang = u.language && brand.languages.includes(u.language) ? u.language : conv.language;

      const fx: Effects = {
        write: async (action, payload) => this.gate.write({ shipmentId: ship.id, conversationId, action, payload, actor: 'agent' }),
        checkPincode: async (pin) => {
          try {
            const r = await (await this.d.tenants.client(ship.tenant_id)).pincode(pin, { priority: 1, budgetMs: 15_000 });
            await addEvent(db, ship.id, conversationId, 'pincode_checked', { pincode: pin, valid: r.valid, serviceable: r.serviceable });
            return r;
          } catch (e) {
            if (e instanceof TmsRejected) return { pincode: pin, valid: false, serviceable: false };
            return undefined;
          }
        },
      };
      // In the order things happen, so the timeline explains a booking: what was read, what was written, what was offered.
      await addEvent(db, ship.id, conversationId, 'customer_understood', { by: u.source, intents: [...u.intents], date: u.date, slot: u.slot, language: lang });
      const offered = JSON.stringify(state.proposal);
      const r = await takeTurn({ state, lang, facts: this.facts(ship), brand, now: this.now(), fx }, u);
      if (r.state.proposal && JSON.stringify(r.state.proposal) !== offered) await addEvent(db, ship.id, conversationId, 'confirmation_asked', { proposal: r.state.proposal });

      // The customer agreed but the TMS has not confirmed yet: that is not resolved, whatever the chat says.
      const saving = r.status === 'resolved' && (await this.unsaved(ship.id));
      const status = saving ? 'saving' : r.status;
      const resolved = ['resolved', 'closed', 'opted_out'].includes(status);
      await db.query(
        `update conversations set state = $2, status = $3, language = $4, outcome = coalesce($5, outcome),
           escalation_reason = $6, resolved_at = case when $7 then coalesce(resolved_at, $8) else null end, last_agent_at = $8, updated_at = now() where id = $1`,
        [conversationId, JSON.stringify(r.state), status, lang, r.outcome ?? null, r.escalate ?? null, resolved, this.now()],
      );
      if (r.outcome === 'opt_out' && ship.phone_hash) await db.query('insert into opt_outs (tenant_id, phone_hash) values ($1, $2) on conflict do nothing', [ship.tenant_id, ship.phone_hash]);
      if (r.outcome) await addEvent(db, ship.id, conversationId, 'outcome', { outcome: r.outcome });
      if (r.escalate) await addEvent(db, ship.id, conversationId, 'handed_to_ops', { why: r.escalate });
      for (const m of r.replies) await this.say(conversationId, 'agent', m);
      this.d.bus.changed(conversationId);
      return r.replies;
    });
  }

  // ---------------------------------------------------------------- reminder and escalation

  /** One reminder, then a person. Never a second reminder. */
  async remind(conversationId: string): Promise<boolean> {
    return this.withConversation(conversationId, async (conv, ship) => {
      if (conv.status !== 'waiting_customer' || conv.handler !== 'agent' || conv.reminded_at || ship.opted_out) return false;
      const brand = this.d.brands.get(ship.brand);
      const text = T.reminder(conv.language, templateFacts(this.facts(ship), brand), currentQuestion(conv.state, conv.language, this.now()));
      await this.d.db.query('update conversations set reminded_at = $2, last_agent_at = $2, updated_at = now() where id = $1', [conv.id, this.now()]);
      await this.say(conv.id, 'agent', text);
      await addEvent(this.d.db, ship.id, conv.id, 'reminder_sent', {});
      return true;
    });
  }

  async escalate(conversationId: string, why: string): Promise<boolean> {
    return this.withConversation(conversationId, async (conv, ship) => {
      if (conv.status !== 'waiting_customer') return false;
      await this.d.db.query("update conversations set status = 'needs_ops', escalation_reason = $2, updated_at = now() where id = $1", [conv.id, why]);
      await addEvent(this.d.db, ship.id, conv.id, 'handed_to_ops', { why });
      return true;
    });
  }

  // ---------------------------------------------------------------- people

  takeOver(id: string, who: string) {
    return this.withConversation(id, async (conv, ship) => {
      if (conv.handler === 'human' && conv.assigned_to !== who) throw new Conflict(`${conv.assigned_to} is already handling this chat`);
      await this.d.db.query("update conversations set handler = 'human', assigned_to = $2, updated_at = now() where id = $1", [id, who]);
      await addEvent(this.d.db, ship.id, id, 'human_took_over', { who });
      return true;
    });
  }

  handBack(id: string, who: string) {
    return this.withConversation(id, async (conv, ship) => {
      const status = conv.status === 'needs_ops' ? 'waiting_customer' : conv.status;
      const state: AgentState = { ...conv.state, confused: 0, proposal: undefined, stage: conv.state.stage === 'confirm' ? 'collect' : conv.state.stage };
      if (state.ask === 'none' && state.stage === 'collect') state.ask = 'when';
      await this.d.db.query("update conversations set handler = 'agent', assigned_to = null, status = $2, state = $3, escalation_reason = null, updated_at = now() where id = $1", [id, status, JSON.stringify(state)]);
      await addEvent(this.d.db, ship.id, id, 'handed_back_to_agent', { who });
      return true;
    });
  }

  humanMessage(id: string, who: string, text: string) {
    return this.withConversation(id, async (conv, ship) => {
      if (ship.opted_out) throw new Conflict('This customer has opted out and cannot be messaged');
      if (conv.handler !== 'human' || conv.assigned_to !== who) throw new Conflict('Take over the chat before replying');
      await this.say(id, 'human', text.slice(0, 2000));
      await this.d.db.query('update conversations set last_agent_at = $2, updated_at = now() where id = $1', [id, this.now()]);
      return true;
    });
  }

  /** People write through the same gate, with the same key scheme and checks. */
  humanWrite(id: string, who: string, action: WriteAction, payload: Record<string, unknown>) {
    return this.withConversation(id, async (conv, ship) => {
      if (conv.handler !== 'human' || conv.assigned_to !== who) throw new Conflict('Take over the chat before changing the shipment');
      const r = await this.gate.write({ shipmentId: ship.id, conversationId: id, action, payload, actor: `human:${who}` });
      if (r.status === 'rejected') return r;
      const state: AgentState = conv.state;
      const outcome = ({ reattempt: 'reattempt', address: 'address_update', 'payment-mode': 'prepaid', rto: 'rto', 'opt-out': 'opt_out' } as Record<WriteAction, Outcome>)[action];
      state.proposal = undefined;
      if (action === 'reattempt') {
        state.stage = 'done';
        state.done.reattempt = payload as any;
      } else if (action === 'rto') {
        state.stage = 'done';
        state.done = { ...state.done, rto: true, reattempt: undefined };
      } else if (action === 'address') {
        state.done.address = true;
        state.addressNeeded = false;
      } else if (action === 'payment-mode') state.done.prepaid = true;
      else state.stage = 'opted_out';
      const saving = r.status === 'pending' && action !== 'opt-out';
      const final = !saving && (action === 'reattempt' || action === 'rto' || action === 'opt-out');
      await this.d.db.query(
        `update conversations set state = $2, outcome = $3, status = case when $4 or $7 then $5 else status end, resolved_at = case when $4 then coalesce(resolved_at, $6) else resolved_at end, updated_at = now() where id = $1`,
        [id, JSON.stringify(state), outcome, final, action === 'opt-out' ? 'opted_out' : saving ? 'saving' : 'resolved', this.now(), saving],
      );
      await addEvent(this.d.db, ship.id, id, 'outcome', { outcome, by: who });
      return r;
    });
  }

  /** Finishes a write that outlasted its chat turn, then tells the customer how it ended. */
  resumeWrite(intent: Row) {
    return this.locks.run(intent.shipment_id, async () => {
      const r = await this.gate.resume(intent);
      if (!r || r.status === 'pending' || !intent.conversation_id || intent.action === 'opt-out') return r;
      const { db } = this.d;
      const conv = (await db.one('select * from conversations where id = $1', [intent.conversation_id]))!;
      const ship = (await db.one('select * from shipments where id = $1', [intent.shipment_id]))!;
      if (ship.opted_out) {
        await db.query("update conversations set status = 'opted_out', updated_at = now() where id = $1", [conv.id]);
      } else if (r.status === 'rejected') {
        const why = `TMS rejected ${intent.action}: ${r.code}`;
        await db.query("update conversations set status = 'needs_ops', escalation_reason = $2, resolved_at = null, updated_at = now() where id = $1", [conv.id, why]);
        await addEvent(db, ship.id, conv.id, 'handed_to_ops', { why });
        if (conv.handler === 'agent') await this.say(conv.id, 'agent', T.say(conv.language, 'handover'));
      } else {
        if (conv.status === 'saving' && !(await this.unsaved(ship.id)))
          await db.query("update conversations set status = 'resolved', resolved_at = $2, updated_at = now() where id = $1", [conv.id, this.now()]);
        const part = ({ reattempt: { reattempt: intent.payload }, address: { address: intent.payload }, 'payment-mode': { prepaid: true }, rto: { rto: true } } as Record<string, object>)[intent.action]!;
        if (conv.handler === 'agent') await this.say(conv.id, 'agent', T.saved(conv.language, part, this.now(), r.paymentLink));
      }
      this.d.bus.changed(conv.id);
      return r;
    });
  }

  private async unsaved(shipmentId: string) {
    return !!(await this.d.db.one("select 1 from write_intents where shipment_id = $1 and status = 'pending'", [shipmentId]));
  }

  // ---------------------------------------------------------------- helpers

  private async withConversation<R>(id: string, fn: (conv: Row, ship: Row) => Promise<R>): Promise<R> {
    const first = await this.d.db.one('select shipment_id from conversations where id = $1', [id]);
    if (!first) throw new NotFound('Unknown conversation');
    return this.locks.run(first.shipment_id, async () => {
      const conv = (await this.d.db.one('select * from conversations where id = $1', [id]))!;
      const ship = (await this.d.db.one('select * from shipments where id = $1', [conv.shipment_id]))!;
      const r = await fn(conv, ship);
      this.d.bus.changed(id);
      return r;
    });
  }

  private facts(ship: Row): ShipmentFacts {
    return { reasonCode: ship.reason_code, brand: ship.brand, item: ship.item, customerName: ship.customer_name ?? undefined, amount: ship.cod_amount ?? undefined, address: ship.address ?? {}, paymentMode: ship.payment_mode };
  }
  private personal(ship: Row): PersonalData {
    return { name: ship.customer_name, phone: ship.phone, address: ship.address };
  }
  private say(id: string, role: 'customer' | 'agent' | 'human', text: string) {
    return this.d.db.query('insert into messages (conversation_id, role, text) values ($1, $2, $3)', [id, role, text]);
  }
  /** Caps what a flood of messages can spend. */
  private async modelAllowed(id: string) {
    if (!this.d.model) return false;
    const n = (await this.d.db.one("select count(*)::int as today, count(*) filter (where conversation_id = $1)::int as here from llm_calls where at > now() - interval '24 hours'", [id]))!;
    return n.today < this.d.cfg.llmDailyLimit && n.here < this.d.cfg.llmPerConversation;
  }

  private async logUsage(id: string, u: { model: string; maskedInput: string; output?: string; inputTokens: number; outputTokens: number; ms: number; ok: boolean }) {
    const { cfg } = this.d;
    const cost = ((u.inputTokens * cfg.llmInputUsdPerM + u.outputTokens * cfg.llmOutputUsdPerM) / 1e6) * cfg.inrPerUsd;
    await this.d.db.query(
      'insert into llm_calls (conversation_id, model, masked_input, output, input_tokens, output_tokens, cost_inr, ms, ok) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [id, u.model, u.maskedInput, u.output ?? null, u.inputTokens, u.outputTokens, cost, u.ms, u.ok],
    );
  }
}
