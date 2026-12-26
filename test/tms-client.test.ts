import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TmsClient, TmsRejected, TmsUnavailable } from '../src/tms/client.js';
import { RateLimiter } from '../src/tms/limiter.js';
import { MockTms } from '../src/tms/mock.js';

const MON = new Date('2026-12-28T04:30:00Z');
let tms: MockTms;
let n = 0;
const client = (over = {}) => new TmsClient({ baseUrl: tms.url, apiKey: `k${++n}`, rpm: 1e6, timeoutMs: 1000, backoffMs: 1, ...over });
beforeEach(async () => { tms = await new MockTms(() => MON).start(); });
afterEach(() => tms.stop());
const slot = { date: '2026-12-29', slot: 'morning' };

describe('TMS client', () => {
  it('books once when the response to a successful write is lost', async () => {
    const { awb } = tms.add({ reason_code: 'CUSTOMER_NOT_REACHABLE' });
    tms.script = ['lose', '500_after', 'ok'];
    const seen: string[] = [];
    const s = await client().write(awb, 'reattempt', slot, 'key-1', { onAttempt: (a) => void seen.push(a.result) });
    expect(s.next_attempt).toEqual(slot);
    expect(seen).toEqual(['no_response', 'server_error', 'replayed']);
    expect(tms.events(awb, 'REATTEMPT_SCHEDULED')).toHaveLength(1);
    expect(new Set(tms.requests.map((r) => r.key)).size).toBe(1);
  });

  it('does not retry a request the TMS refused', async () => {
    const { awb } = tms.add({ reason_code: 'X' });
    await expect(client().write(awb, 'reattempt', { date: '2027-01-03', slot: 'morning' }, 'k')).rejects.toBeInstanceOf(TmsRejected);
    expect(tms.requests).toHaveLength(1);
  });

  it('gives up with TmsUnavailable, not a false failure', async () => {
    const { awb } = tms.add({ reason_code: 'X' });
    tms.faults.errorBefore = 1;
    await expect(client().write(awb, 'rto', { reason: 'x' }, 'k', { budgetMs: 200 })).rejects.toBeInstanceOf(TmsUnavailable);
  });

  it('waits for Retry-After on 429', async () => {
    const { awb } = tms.add({ reason_code: 'X' });
    tms.faults.rpm = 1;
    const c = client();
    await c.shipment(awb);
    setTimeout(() => (tms.faults.rpm = 100), 200);
    const t = Date.now();
    await c.shipment(awb);
    expect(Date.now() - t).toBeGreaterThanOrEqual(1000);
  });

  it('reads every page once', async () => {
    for (let i = 0; i < 120; i++) tms.add({ reason_code: 'X' });
    const ids = new Set<string>();
    let pages = 0;
    for await (const p of client().openNdrs()) {
      pages++;
      p.data.forEach((d) => ids.add(d.ndr_id));
    }
    expect([pages, ids.size]).toEqual([3, 120]);
  });
});

describe('rate limiter', () => {
  it('never exceeds the limit in a window and lets urgent calls overtake', async () => {
    const l = new RateLimiter(3, 150);
    const order: string[] = [];
    const t0 = Date.now();
    const times: number[] = [];
    const go = (name: string, p: number) => l.acquire(p).then(() => { order.push(name); times.push(Date.now() - t0); });
    await Promise.all([go('a', 5), go('b', 5), go('c', 5), go('poll', 9), go('customer', 0)]);
    expect(order).toEqual(['a', 'b', 'c', 'customer', 'poll']);
    expect(times[3]).toBeGreaterThanOrEqual(145);
  });
  it('rejects a waiter at its deadline', async () => {
    const l = new RateLimiter(1, 5000);
    await l.acquire();
    await expect(l.acquire(0, Date.now() + 30)).rejects.toThrow('deadline');
  });
});
