import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NdrEvent, Shipment } from './types.js';

export interface Faults {
  /** The write is applied, then the connection is cut before the response. */
  loseResponse: number;
  /** The write is applied, then the server answers 500. */
  errorAfterWrite: number;
  /** 500 before anything happens. */
  errorBefore: number;
  rpm: number;
}

/**
 * A local TMS that behaves like the sandbox we measured on 26 December 2026, with faults on demand.
 * Idempotency keys are shared across the tenant and replay the first success, as in the real one.
 */
export class MockTms {
  readonly ships = new Map<string, Shipment & { ndr: NdrEvent }>();
  readonly replies = new Map<string, Shipment>();
  faults: Faults = { loseResponse: 0, errorAfterWrite: 0, errorBefore: 0, rpm: Infinity };
  /** Results for the next requests, used before the random faults. */
  script: ('lose' | '500_after' | '500_before' | 'ok')[] = [];
  requests: { method: string; path: string; key?: string }[] = [];
  private server?: Server;
  private window: number[] = [];
  private seq = 0;
  url = '';

  constructor(
    private readonly now: () => Date = () => new Date(),
    private readonly random: () => number = Math.random,
  ) {}

  add(n: Partial<NdrEvent> & { reason_code: string }): NdrEvent {
    const id = String(++this.seq).padStart(5, '0');
    const ndr: NdrEvent = {
      ndr_id: `NDR${id}`, awb: `DLV${id}`, brand: 'Plum', courier_remark: '', attempt_no: 1, attempted_at: this.now().toISOString(),
      payment_mode: 'COD', cod_amount: 499, customer: { name: 'Kavya Sharma', phone: '9167021521', preferred_language: 'en' },
      address: { line1: '108, Civil Lines', city: 'Mumbai', pincode: '400013' }, items: [{ sku: 'S1', name: 'Kurta', qty: 1 }], ...n,
    };
    this.ships.set(ndr.awb, {
      ndr, awb: ndr.awb, status: 'NDR', payment_mode: 'COD', address: { ...ndr.address }, next_attempt: null, opted_out: false, payment_link: null,
      timeline: [{ at: ndr.attempted_at!, event: 'DELIVERY_FAILED', detail: ndr.reason_code }],
    });
    return ndr;
  }
  events(awb: string, type: string) {
    return this.ships.get(awb)!.timeline!.filter((e) => e.event === type);
  }

  async start(port = 0) {
    this.server = createServer((req, res) => {
      let raw = '';
      req.on('data', (d) => (raw += d));
      req.on('end', () => {
        const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
          res.writeHead(status, { 'content-type': 'application/json', ...headers });
          res.end(JSON.stringify(body));
        };
        const err = (status: number, code: string, message = code) => send(status, { error: { code, message } });
        const url = new URL(req.url!, 'http://x');
        const key = req.headers['idempotency-key'] as string | undefined;
        this.requests.push({ method: req.method!, path: url.pathname, key });
        const t = Date.now();
        this.window = this.window.filter((x) => x > t - 60_000);
        if (this.window.length >= this.faults.rpm) return send(429, { error: { code: 'RATE_LIMITED' } }, { 'retry-after': '1' });
        this.window.push(t);

        const planned = this.script.shift();
        const f = this.faults;
        const roll = this.random();
        const fault = planned ?? (roll < f.errorBefore ? '500_before' : req.method === 'POST' && roll < f.errorBefore + f.loseResponse ? 'lose' : req.method === 'POST' && roll < f.errorBefore + f.loseResponse + f.errorAfterWrite ? '500_after' : 'ok');
        if (fault === '500_before') return err(500, 'INTERNAL', 'Upstream timeout');
        const done = (status: number, body: unknown, headers?: Record<string, string>) => {
          if (fault === 'lose') return req.socket.destroy();
          if (fault === '500_after') return err(500, 'INTERNAL', 'Upstream timeout');
          send(status, body, headers);
        };
        this.route(req.method!, url, raw ? JSON.parse(raw) : {}, key, done);
      });
    });
    await new Promise<void>((r) => this.server!.listen(port, r));
    this.url = `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}`;
    return this;
  }
  stop() {
    this.server?.closeAllConnections();
    return new Promise((r) => (this.server ? this.server.close(r) : r(0)));
  }

  private route(method: string, url: URL, b: any, key: string | undefined, done: (s: number, body: unknown, h?: Record<string, string>) => void) {
    const err = (status: number, code: string, message = code) => done(status, { error: { code, message } });
    const p = url.pathname;
    if (method === 'GET' && p === '/v1/ndr') {
      const awb = url.searchParams.get('awb');
      const isOpen = (s: Shipment) => !['REATTEMPT_SCHEDULED', 'RTO_CONFIRMED'].includes(s.status);
      const rows = [...this.ships.values()].filter((s) => (awb ? s.awb === awb : isOpen(s) === (url.searchParams.get('status') !== 'closed')));
      const per = Math.min(50, Number(url.searchParams.get('per_page') ?? 50));
      const page = Number(url.searchParams.get('page') ?? 1);
      return done(200, { data: rows.slice((page - 1) * per, page * per).map((s) => ({ ...s.ndr, status: isOpen(s) ? 'open' : 'closed' })), page, per_page: per, total: rows.length, next_page: page * per < rows.length ? page + 1 : null });
    }
    if (method === 'POST' && p === '/v1/sandbox/ndr') return done(201, this.add({ reason_code: b.reason_code, customer: { name: b.customer_name, phone: '9167021521', preferred_language: b.language } }));
    if (method === 'POST' && p === '/v1/webhooks') return done(200, { url: b.url });
    const pin = p.match(/^\/v1\/pincodes\/(\w+)$/);
    if (pin) return done(200, { pincode: pin[1], ...pincode(pin[1]!) });
    const m = p.match(/^\/v1\/shipments\/([\w-]+)(?:\/([\w-]+))?$/);
    const s = m && this.ships.get(m[1]!);
    if (!s) return err(404, 'NOT_FOUND');
    const view = () => ({ awb: s.awb, status: s.status, next_attempt: s.next_attempt, address: { ...s.address! }, payment_mode: s.payment_mode, payment_link: s.payment_link, opted_out: s.opted_out });
    if (method === 'GET') return done(200, { ...view(), timeline: s.timeline });
    if (key && this.replies.has(key)) return done(200, this.replies.get(key), { 'idempotent-replay': 'true' });
    if (s.opted_out) return err(409, 'OPTED_OUT');
    const add = (event: string, detail: string) => s.timeline!.push({ at: this.now().toISOString(), event, detail });
    switch (m![2]) {
      case 'reattempt': {
        const today = new Date(this.now().getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
        const ahead = (Date.parse(b.date) - Date.parse(today)) / 86_400_000;
        if (!(ahead >= 0 && ahead <= 3)) return err(422, 'BAD_DATE');
        if (new Date(b.date).getUTCDay() === 0) return err(422, 'SUNDAY');
        if (!['morning', 'afternoon', 'evening'].includes(b.slot)) return err(422, 'BAD_SLOT');
        s.status = 'REATTEMPT_SCHEDULED';
        s.next_attempt = { date: b.date, slot: b.slot };
        add('REATTEMPT_SCHEDULED', `${b.date} ${b.slot}`);
        break;
      }
      case 'address':
        if (!b.line1 || b.line1.length < 5) return err(422, 'BAD_ADDRESS', 'line1 is required');
        if (!pincode(b.pincode).serviceable) return err(422, 'NOT_SERVICEABLE');
        s.address = { line1: String(b.line1), landmark: b.landmark ?? null, city: b.city ?? s.address?.city ?? null, pincode: String(b.pincode) };
        add('ADDRESS_UPDATED', `${b.line1}, ${b.pincode}`);
        break;
      case 'payment-mode':
        s.payment_mode = 'PREPAID_PENDING';
        s.payment_link = `https://pay.dellivery.example/${s.awb}`;
        add('PAYMENT_LINK_SENT', s.payment_link);
        break;
      case 'rto':
        s.status = 'RTO_CONFIRMED';
        add('RTO_CONFIRMED', b.reason ?? '');
        break;
      case 'opt-out':
        s.opted_out = true;
        add('OPTED_OUT', '');
        break;
      default:
        return err(404, 'NOT_FOUND');
    }
    if (key) this.replies.set(key, view());
    done(200, view());
  }
}

const PREFIXES = ['110', '226', '302', '400', '411', '500', '560', '600', '641', '800'];
function pincode(pin: string) {
  const valid = /^[1-9]\d{5}$/.test(pin ?? '');
  return { valid, serviceable: valid && PREFIXES.includes(pin.slice(0, 3)) && pin !== '110003' };
}
