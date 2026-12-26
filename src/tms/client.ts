import { LimiterTimeout, RateLimiter } from './limiter.js';
import type { NdrEvent, NdrPage, PincodeInfo, Shipment, WriteAction } from './types.js';

/** The TMS understood the request and said no. Retrying the same request cannot help. */
export class TmsRejected extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
/** Retries ran out. For a write, the outcome is unknown: it may have been applied. */
export class TmsUnavailable extends Error {}

export interface CallOptions {
  priority?: number;
  /** Stop starting new tries after this many milliseconds. */
  budgetMs?: number;
  onAttempt?: (info: AttemptInfo) => void | Promise<void>;
}
export interface AttemptInfo {
  attempt: number;
  result: 'ok' | 'replayed' | 'no_response' | 'server_error' | 'rate_limited' | 'rejected';
  status?: number;
  ms: number;
}

const limiters = new Map<string, RateLimiter>();

export interface TmsClientOptions {
  baseUrl: string;
  apiKey: string;
  rpm: number;
  timeoutMs: number;
  windowMs?: number;
  backoffMs?: number;
}

export class TmsClient {
  private readonly limiter: RateLimiter;

  constructor(private readonly o: TmsClientOptions) {
    // One limiter per key and server for the whole process, because the TMS counts per key.
    const id = `${o.baseUrl}|${o.apiKey}`;
    let l = limiters.get(id);
    if (!l) limiters.set(id, (l = new RateLimiter(o.rpm, o.windowMs)));
    this.limiter = l;
  }

  async *openNdrs(opts: CallOptions = {}): AsyncGenerator<NdrPage> {
    for (let page: number | null = 1; page; ) {
      const r: NdrPage = await this.request('GET', `/v1/ndr?status=open&page=${page}&per_page=50`, undefined, undefined, opts);
      yield r;
      page = r.next_page;
    }
  }

  async ndrByAwb(awb: string, opts?: CallOptions): Promise<NdrEvent | undefined> {
    const r = await this.request<NdrPage>('GET', `/v1/ndr?awb=${encodeURIComponent(awb)}`, undefined, undefined, opts);
    return r.data.find((n) => n.awb === awb);
  }

  shipment(awb: string, opts?: CallOptions) {
    return this.request<Shipment>('GET', `/v1/shipments/${encodeURIComponent(awb)}`, undefined, undefined, opts);
  }

  pincode(pin: string, opts?: CallOptions) {
    return this.request<PincodeInfo>('GET', `/v1/pincodes/${encodeURIComponent(pin)}`, undefined, undefined, opts);
  }

  /** A write is only possible with an idempotency key; retries always reuse it. */
  write(awb: string, action: WriteAction, body: object, idempotencyKey: string, opts?: CallOptions) {
    if (!idempotencyKey) throw new Error('idempotency key required');
    return this.request<Shipment>('POST', `/v1/shipments/${encodeURIComponent(awb)}/${action}`, body, idempotencyKey, opts);
  }

  registerWebhook(url: string) {
    return this.request('POST', '/v1/webhooks', { url }, undefined, { priority: 9 });
  }

  /** Not idempotent on the TMS side, so it is tried once only. */
  createTestNdr(body: { reason_code: string; language: string; customer_name: string }) {
    return this.request<NdrEvent>('POST', '/v1/sandbox/ndr', body, undefined, { priority: 2 }, 1);
  }

  private async request<T>(method: string, path: string, body?: object, key?: string, opts: CallOptions = {}, maxAttempts = 8): Promise<T> {
    const deadline = Date.now() + (opts.budgetMs ?? 120_000);
    const base = this.o.backoffMs ?? 400;
    let last = 'no attempt was made';
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await this.limiter.acquire(opts.priority ?? 5, deadline);
      } catch (e) {
        if (e instanceof LimiterTimeout) break;
        throw e;
      }
      const t0 = Date.now();
      const note = (result: AttemptInfo['result'], status?: number) =>
        opts.onAttempt?.({ attempt, result, status, ms: Date.now() - t0 });
      let wait = base * 2 ** (attempt - 1) * (0.5 + Math.random() * 0.5);
      try {
        const res = await fetch(this.o.baseUrl + path, {
          method,
          headers: {
            authorization: `Bearer ${this.o.apiKey}`,
            ...(body ? { 'content-type': 'application/json' } : {}),
            ...(key ? { 'idempotency-key': key } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(this.o.timeoutMs),
        });
        if (res.status === 429) {
          await res.text();
          const s = Number(res.headers.get('retry-after'));
          wait = (Number.isFinite(s) && s > 0 ? s : 2) * 1000 + Math.random() * 250;
          this.limiter.pause(wait);
          last = 'rate limited';
          await note('rate_limited', 429);
        } else if (res.status >= 500) {
          await res.text();
          last = `HTTP ${res.status}`;
          await note('server_error', res.status);
        } else {
          // A body cut off half way counts as a lost response and is retried with the same key.
          const json: any = JSON.parse(await res.text());
          if (res.ok) {
            await note(res.headers.get('idempotent-replay') === 'true' ? 'replayed' : 'ok', res.status);
            return json as T;
          }
          await note('rejected', res.status);
          throw new TmsRejected(res.status, json?.error?.code ?? `HTTP_${res.status}`, json?.error?.message ?? 'TMS rejected the request');
        }
      } catch (e) {
        if (e instanceof TmsRejected) throw e;
        last = e instanceof Error ? e.name : 'network error';
        await note('no_response');
      }
      if (attempt === maxAttempts || Date.now() + wait >= deadline) break;
      await new Promise((r) => setTimeout(r, wait));
    }
    throw new TmsUnavailable(`TMS ${method} ${path.split('?')[0]} failed: ${last}`);
  }
}
