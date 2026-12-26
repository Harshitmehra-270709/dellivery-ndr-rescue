import type { Db } from '../db/index.js';

/**
 * Definitions, also shown in the console:
 *  contacted  first message sent
 *  replied    the customer wrote at least once
 *  resolved   a confirmed outcome of any kind: booking, return, opt-out or polite close
 *  rescued    a re-attempt is booked in the TMS now. It is a booking, not yet a delivery.
 */
export async function metrics(db: Db, mode: string | undefined, inrPerMessage: number) {
  const where = mode ? 'c.mode = $1' : "c.mode <> 'eval'";
  const params = mode ? [mode] : [];
  const m = (await db.one(
    `select count(*) filter (where first_contact_at is not null)::int as contacted,
       count(*) filter (where last_customer_at is not null)::int as replied,
       count(*) filter (where resolved_at is not null)::int as resolved,
       count(*) filter (where s.tms_status = 'REATTEMPT_SCHEDULED')::int as rescued,
       count(*) filter (where s.tms_status = 'RTO_CONFIRMED')::int as rto,
       count(*) filter (where c.status = 'needs_ops')::int as needs_ops,
       count(*) filter (where c.status = 'opted_out')::int as opted_out,
       count(*) filter (where c.handler = 'human')::int as with_person,
       percentile_cont(0.5) within group (order by extract(epoch from c.resolved_at - c.first_contact_at)) filter (where c.resolved_at is not null and c.first_contact_at is not null) as median_resolve_s,
       percentile_cont(0.5) within group (order by extract(epoch from c.first_contact_at - s.attempted_at)) filter (where c.first_contact_at is not null) as median_contact_s,
       count(*) filter (where c.first_contact_at - s.attempted_at <= interval '30 minutes')::int as within_30m
     from conversations c join shipments s on s.id = c.shipment_id where ${where}`,
    params,
  ))!;
  const cost = (await db.one(`select coalesce(sum(l.cost_inr), 0)::float8 as inr, count(l.id)::int as calls from llm_calls l join conversations c on c.id = l.conversation_id where ${where}`, params))!;
  const sent = (await db.one(`select count(*)::int as n from messages m join conversations c on c.id = m.conversation_id where m.role <> 'customer' and ${where}`, params))!.n;
  const by = async (col: string) => db.query(
    `select ${col} as key, count(*)::int as total, count(*) filter (where s.tms_status = 'REATTEMPT_SCHEDULED')::int as rescued
     from conversations c join shipments s on s.id = c.shipment_id where ${where} group by 1 order by 2 desc`, params);
  const w = (await db.one(
    `select count(*) filter (where w.status = 'confirmed')::int as confirmed, count(*) filter (where w.status = 'pending')::int as pending,
       (select count(*)::int from events e join conversations c on c.id = e.conversation_id where e.type in ('write_response_lost', 'write_failed_try') and ${where}) as retried,
       (select count(*)::int from events e join conversations c on c.id = e.conversation_id where e.type = 'write_replayed' and ${where}) as saved_duplicates
     from write_intents w join conversations c on c.id = w.conversation_id where ${where}`, params))!;
  const messaging = inrPerMessage * sent;
  return {
    ...m,
    rescued_pct: m.contacted ? (100 * m.rescued) / m.contacted : null,
    resolved_pct: m.contacted ? (100 * m.resolved) / m.contacted : null,
    model_calls: cost.calls,
    model_cost_inr: cost.inr,
    messages_sent: sent,
    messaging_cost_inr: messaging,
    cost_per_rescue_inr: m.rescued ? (cost.inr + messaging) / m.rescued : null,
    writes: w,
    by_reason: await by('s.reason_code'),
    by_language: await by('c.language'),
    by_brand: await by('s.brand'),
  };
}
