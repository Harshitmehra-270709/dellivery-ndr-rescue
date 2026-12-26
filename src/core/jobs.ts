import type { Config } from '../config.js';
import type { Db } from '../db/index.js';
import type { Engine } from './conversations.js';
import type { Tenants } from './tenants.js';
import type { Voice } from './voice.js';

const log = (msg: string, extra: object = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), msg, ...extra }));

/** Polling, reminders, escalation and unfinished writes. Each job skips a run if the last one is still going. */
export class Jobs {
  private timers: NodeJS.Timeout[] = [];
  private busy = new Set<string>();
  lastPoll?: { at: string; open: number; new: number; error?: string };

  constructor(
    private readonly db: Db,
    private readonly cfg: Config,
    private readonly engine: Engine,
    private readonly tenants: Tenants,
    private readonly voice: Voice,
  ) {}

  start() {
    const every = (name: string, ms: number, fn: () => Promise<unknown>, now = false) => {
      const run = () => void this.once(name, fn);
      if (now) run();
      this.timers.push(setInterval(run, ms));
    };
    every('writes', 15_000, () => this.finishWrites(), true);
    every('follow-ups', 20_000, () => this.followUps());
    if (this.cfg.keepAwake && this.cfg.publicUrl.startsWith('https')) every('keep-awake', 10 * 60_000, () => fetch(`${this.cfg.publicUrl}/healthz`, { signal: AbortSignal.timeout(20_000) }));
    if (this.cfg.tmsApiKey) every('poll', this.cfg.pollIntervalMs, () => this.poll(), true);
  }
  stop() {
    this.timers.forEach(clearInterval);
  }

  async once(name: string, fn: () => Promise<unknown>) {
    if (this.busy.has(name)) return false;
    this.busy.add(name);
    try {
      await fn();
    } catch (e) {
      log(`${name} failed`, { error: e instanceof Error ? e.message : String(e) });
    } finally {
      this.busy.delete(name);
    }
    return true;
  }

  async finishWrites() {
    // Leave a few seconds for the request that owns the write to finish it first.
    for (const i of await this.engine.gate.pending()) if (Date.now() - +new Date(i.updated_at) > 10_000) await this.engine.resumeWrite(i);
  }

  /**
   * Reads every page before starting any chat. Booking closes an NDR and shifts later pages,
   * so acting while paging would skip events.
   */
  async poll() {
    if (!this.cfg.tmsApiKey) return;
    const tenant = await this.tenants.ensure(this.cfg.tmsApiKey, 'live');
    const tms = await this.tenants.client(tenant);
    let open = 0;
    let fresh = 0;
    try {
      for await (const page of tms.openNdrs({ priority: 9, budgetMs: 180_000 })) {
        for (const n of page.data) {
          open++;
          if ((await this.engine.saveNdr(tenant, n)).created) fresh++;
        }
      }
      this.lastPoll = { at: new Date().toISOString(), open, new: fresh };
      log('poll done', { open, new: fresh });
    } catch (e) {
      this.lastPoll = { at: new Date().toISOString(), open, new: fresh, error: e instanceof Error ? e.message : 'failed' };
      throw e;
    }
    await this.startWaiting(tenant);
  }

  /** Newest failures first: those customers can still be reached within 30 minutes. */
  async startWaiting(tenant: string) {
    const rows = await this.db.query(
      `select s.id from shipments s where s.tenant_id = $1 and s.tms_status = 'NDR' and not s.opted_out
         and not exists (select 1 from conversations c where c.shipment_id = s.id)
       order by s.attempted_at desc nulls last limit $2`,
      [tenant, this.cfg.maxNewConversationsPerPoll],
    );
    for (const r of rows) {
      // One shipment that cannot be read must not hold up the others. The next poll tries it again.
      await this.engine.start(r.id, 'live').catch((e) => log('could not start chat', { shipment: r.id, error: e instanceof Error ? e.message : 'failed' }));
    }
  }

  async followUps() {
    const now = Date.now();
    const quiet = await this.db.query(
      `select c.id, c.reminded_at, c.last_agent_at, s.brand from conversations c join shipments s on s.id = c.shipment_id
       where c.status = 'waiting_customer' and c.handler = 'agent' and c.mode <> 'eval' and c.last_agent_at < $1`,
      [new Date(now - Math.min(this.cfg.reminderAfterMs, this.cfg.escalateAfterMs))],
    );
    for (const c of quiet) {
      if (!c.reminded_at) {
        if (now - +new Date(c.last_agent_at) >= this.cfg.reminderAfterMs) await this.engine.remind(c.id);
      } else if (now - +new Date(c.reminded_at) >= this.cfg.escalateAfterMs) {
        await this.voice.call(c.id).catch(() => undefined);
        await this.engine.escalate(c.id, 'No reply after one reminder');
      }
    }
  }
}
