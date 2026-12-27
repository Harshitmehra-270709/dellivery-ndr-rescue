import type { WriteResult } from '../agent/policy.js';
import type { Db, Row } from '../db/index.js';
import { TmsRejected, TmsUnavailable, type AttemptInfo } from '../tms/client.js';
import type { Shipment, WriteAction } from '../tms/types.js';
import type { Bus } from './bus.js';
import { sha } from './crypto.js';
import type { Tenants } from './tenants.js';

export interface WriteRequest {
  shipmentId: string;
  conversationId?: string;
  action: WriteAction;
  payload: Record<string, unknown>;
  actor: 'agent' | `human:${string}`;
}

export async function addEvent(db: Db, shipmentId: string, conversationId: string | null | undefined, type: string, detail: object = {}) {
  await db.query('insert into events (shipment_id, conversation_id, type, detail) values ($1, $2, $3, $4)', [shipmentId, conversationId ?? null, type, JSON.stringify(detail)]);
}

/** Does the TMS state show what we asked for? A 200 alone is not proof: a reused key returns 200 with old data. */
export function matchesIntent(s: Shipment, awb: string, action: WriteAction, p: Record<string, any>): boolean {
  if (s.awb !== awb) return false;
  switch (action) {
    case 'reattempt': return s.next_attempt?.date === p.date && s.next_attempt?.slot === p.slot && s.status !== 'RTO_CONFIRMED';
    case 'address': return s.address?.pincode === p.pincode && s.address?.line1 === p.line1 && (s.address?.landmark ?? null) === (p.landmark ?? null);
    case 'payment-mode': return (s.payment_mode ?? '').startsWith('PREPAID');
    case 'rto': return s.status === 'RTO_CONFIRMED';
    case 'opt-out': return s.opted_out === true;
  }
}

/**
 * The only way anything is written to the TMS, for the agent and for people.
 *  1. Save the intent and its key before the first send, so a crash cannot forget it.
 *  2. Retry with the same key, so a lost response cannot book twice.
 *  3. Compare the answer with the intent before calling it done.
 * Callers hold the shipment lock, so two writes for one shipment never overlap.
 */
export class WriteGate {
  constructor(
    private readonly db: Db,
    private readonly tenants: Tenants,
    private readonly bus: Bus,
    private readonly turnBudgetMs: () => number,
  ) {}

  async write(r: WriteRequest): Promise<WriteResult> {
    const ship = (await this.db.one('select * from shipments where id = $1', [r.shipmentId]))!;
    const known: Shipment = { awb: ship.awb, status: ship.tms_status, next_attempt: ship.next_attempt, address: ship.address, payment_mode: ship.payment_mode, opted_out: ship.opted_out };
    if (matchesIntent(known, ship.awb, r.action, r.payload)) {
      await addEvent(this.db, r.shipmentId, r.conversationId, 'write_skipped', { action: r.action, why: 'TMS already shows this', actor: r.actor });
      return { status: 'confirmed', paymentLink: null };
    }
    // An unfinished write with the same content keeps its key. A new decision gets a new one, because the
    // TMS answers a reused key with the first result: Monday, Tuesday, then Monday would stay on Tuesday.
    const open = await this.db.one("select * from write_intents where shipment_id = $1 and status = 'pending' and action = $2 order by decision_no desc limit 1", [r.shipmentId, r.action]);
    if (open && JSON.stringify(sorted(open.payload)) === JSON.stringify(sorted(r.payload))) return this.send(open, ship, this.turnBudgetMs());
    if (open) await this.db.query("update write_intents set status = 'rejected', last_error = 'superseded by a newer decision', updated_at = now() where key = $1", [open.key]);

    const n = (await this.db.one('select coalesce(max(decision_no), 0)::int + 1 as n from write_intents where shipment_id = $1', [r.shipmentId]))!.n;
    // The database part of the key keeps two deployments that share a TMS key from colliding.
    const key = `ndr:${ship.awb}:${r.action}:${n}:${sha(JSON.stringify(sorted(r.payload)), 10)}:${sha(ship.created_at.toString() + (r.conversationId ?? ''), 8)}`;
    const intent = (await this.db.one(
      `insert into write_intents (key, tenant_id, shipment_id, conversation_id, action, payload, decision_no, actor, status)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'pending') returning *`,
      [key, ship.tenant_id, r.shipmentId, r.conversationId ?? null, r.action, JSON.stringify(r.payload), n, r.actor],
    ))!;
    await addEvent(this.db, r.shipmentId, r.conversationId, 'write_decided', { action: r.action, payload: r.payload, actor: r.actor, key });
    if (r.action === 'opt-out') await this.db.query('update shipments set opted_out = true, updated_at = now() where id = $1', [r.shipmentId]);
    return this.send(intent, ship, this.turnBudgetMs());
  }

  /** Unfinished writes, oldest first. Called on start-up and on a timer. */
  pending() {
    return this.db.query("select * from write_intents where status = 'pending' order by created_at limit 50");
  }

  async resume(intent: Row) {
    const fresh = await this.db.one("select * from write_intents where key = $1 and status = 'pending'", [intent.key]);
    if (!fresh) return;
    const ship = (await this.db.one('select * from shipments where id = $1', [fresh.shipment_id]))!;
    return this.send(fresh, ship, 60_000);
  }

  private async send(intent: Row, ship: Row, budgetMs: number): Promise<WriteResult> {
    const tms = await this.tenants.client(intent.tenant_id);
    const log = (type: string, detail: object) => addEvent(this.db, intent.shipment_id, intent.conversation_id, type, { action: intent.action, ...detail });
    const onAttempt = async (a: AttemptInfo) => {
      await this.db.query('update write_intents set attempts = attempts + 1, updated_at = now() where key = $1', [intent.key]);
      if (a.result === 'no_response') await log('write_response_lost', { attempt: a.attempt, ms: a.ms, next: 'retry with the same key' });
      else if (a.result === 'server_error') await log('write_failed_try', { attempt: a.attempt, status: a.status, next: 'retry with the same key' });
      else if (a.result === 'rate_limited') await log('write_rate_limited', { attempt: a.attempt });
      else if (a.result === 'replayed') await log('write_replayed', { attempt: a.attempt, meaning: 'an earlier try had already been applied, so nothing was booked twice' });
    };
    try {
      let result = await tms.write(ship.awb, intent.action, intent.payload, intent.key, { priority: 0, budgetMs, onAttempt });
      if (!matchesIntent(result, ship.awb, intent.action, intent.payload)) {
        await log('write_mismatch', { meaning: 'the TMS answered 200 with different data, so we are reading the shipment' });
        result = await tms.shipment(ship.awb, { priority: 0, budgetMs });
        if (!matchesIntent(result, ship.awb, intent.action, intent.payload)) {
          await this.finish(intent, 'rejected', 'the TMS does not show the requested change');
          await log('write_not_applied', {});
          return { status: 'rejected', code: 'NOT_APPLIED' };
        }
      }
      await this.apply(ship, result);
      await this.finish(intent, 'confirmed');
      await log('write_confirmed', { payload: intent.payload, actor: intent.actor });
      return { status: 'confirmed', paymentLink: result.payment_link };
    } catch (e) {
      if (e instanceof TmsRejected) {
        // Already opted out is what an opt-out wants.
        if (intent.action === 'opt-out' && e.code === 'OPTED_OUT') {
          await this.finish(intent, 'confirmed');
          return { status: 'confirmed' };
        }
        await this.finish(intent, 'rejected', `${e.code}: ${e.message}`);
        await log('write_rejected', { code: e.code, message: e.message });
        if (e.code === 'OPTED_OUT') await this.db.query('update shipments set opted_out = true where id = $1', [ship.id]);
        return { status: 'rejected', code: e.code };
      }
      if (!(e instanceof TmsUnavailable)) throw e;
      await this.db.query('update write_intents set last_error = $2, updated_at = now() where key = $1', [intent.key, e.message]);
      await log('write_unconfirmed', { next: 'retrying in the background with the same key' });
      return { status: 'pending' };
    } finally {
      if (intent.conversation_id) this.bus.changed(intent.conversation_id);
    }
  }

  private async apply(ship: Row, s: Shipment) {
    await this.db.query(
      `update shipments set tms_status = $2, next_attempt = $3, address = $4, payment_mode = $5, opted_out = opted_out or $6, updated_at = now() where id = $1`,
      [ship.id, s.status, s.next_attempt ? JSON.stringify(s.next_attempt) : null, JSON.stringify(s.address ?? ship.address), s.payment_mode ?? ship.payment_mode, s.opted_out ?? false],
    );
  }
  private finish(intent: Row, status: 'confirmed' | 'rejected', error?: string) {
    return this.db.query('update write_intents set status = $2, last_error = $3, updated_at = now() where key = $1', [intent.key, status, error ?? null]);
  }
}

const sorted = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
