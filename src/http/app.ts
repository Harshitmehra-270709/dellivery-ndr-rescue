import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z, ZodError } from 'zod';
import { modelHealth } from '../agent/llm.js';
import { maskText } from '../agent/mask.js';
import type { Config } from '../config.js';
import type { Brands } from '../core/brands.js';
import type { Bus } from '../core/bus.js';
import { Conflict, NotFound, type Engine } from '../core/conversations.js';
import { safeEqual } from '../core/crypto.js';
import type { Jobs } from '../core/jobs.js';
import { metrics } from '../core/metrics.js';
import type { Tenants } from '../core/tenants.js';
import { twiml, type Voice } from '../core/voice.js';
import type { Db } from '../db/index.js';
import { TmsRejected, TmsUnavailable } from '../tms/client.js';
import { clientIp, LIMITS, protect, StreamSlots } from './protect.js';
import { Sessions, type Session } from './session.js';

export interface AppDeps { cfg: Config; db: Db; engine: Engine; tenants: Tenants; brands: Brands; bus: Bus; jobs: Jobs; voice: Voice }

const text = (t: string) => ({ text: t });
const upSince = new Date().toISOString();

export async function buildApp(d: AppDeps): Promise<FastifyInstance> {
  const { cfg, db, engine, bus } = d;
  const app = Fastify({
    bodyLimit: 64 * 1024,
    requestTimeout: 30_000, // a request that trickles in cannot hold a connection open
    keepAliveTimeout: 120_000, // longer than the proxy's, so it never reuses a connection we just closed
    // Request bodies are never logged. URLs lose chat tokens, and messages lose numbers and names.
    logger: process.env.NODE_ENV === 'test' ? false : {
      level: process.env.LOG_LEVEL ?? 'info',
      serializers: {
        req: (r) => ({ method: r.method, url: r.url?.replace(/(\/(?:c|call|chat|twilio)\/)[^/?]+(\/[^/?]+)?/g, '$1[token]') }),
        err: (e) => ({ type: e.name, message: maskText(String(e.message)), stack: '' }) as any,
      },
    },
  });
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_r, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))));

  app.setErrorHandler((e: any, req, reply) => {
    if (e instanceof ZodError) return reply.code(400).send({ error: { code: 'BAD_REQUEST', message: e.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ') } });
    if (e instanceof NotFound) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: e.message } });
    if (e instanceof Conflict) return reply.code(409).send({ error: { code: 'CONFLICT', message: e.message } });
    if (e instanceof TmsRejected) return reply.code(e.status === 401 ? 401 : 422).send({ error: { code: e.code, message: e.message } });
    if (e instanceof TmsUnavailable) return reply.code(503).header('retry-after', '10').send({ error: { code: 'TMS_UNAVAILABLE', message: 'The TMS did not answer. Please try again.' } });
    if (e.statusCode === 429) return reply.code(429).send({ error: { code: 'RATE_LIMITED', message: e.message } });
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: { code: 'BAD_REQUEST', message: e.message } });
    req.log.error(e);
    return reply.code(500).send({ error: { code: 'INTERNAL', message: 'Something went wrong' } });
  });

  await protect(app, cfg);
  const perMinute = (max: number) => ({ config: { rateLimit: { max } } });
  const slots = new StreamSlots();

  app.get('/healthz', async () => {
    await db.one('select 1 as ok');
    return { ok: true, up_since: upSince, model: cfg.geminiApiKey ? modelHealth.status : 'no key', eval_hooks: cfg.evalHooks, live: !!cfg.tmsApiKey };
  });

  // ---------------------------------------------------------------- test hooks
  if (cfg.evalHooks) {
    app.post('/api/eval/conversations', perMinute(LIMITS.evalHooks), async (req) => {
      const b = z.object({ awb: z.string().trim().min(1).max(64), tms_api_key: z.string().trim().min(8).max(200) }).parse(req.body);
      const c = await engine.startFromTms(b.awb, b.tms_api_key);
      return { conversation_id: c.id, messages: c.messages.map(text) };
    });
    app.post('/api/eval/conversations/:id/messages', perMinute(LIMITS.evalHooks), async (req) => {
      const { id } = req.params as { id: string };
      const b = z.object({ text: z.string().max(10_000) }).parse(req.body);
      const c = await db.one("select 1 from conversations where id = $1 and mode = 'eval'", [id]);
      if (!c) throw new NotFound('Unknown conversation');
      return { messages: (await engine.customerMessage(id, b.text)).map(text) };
    });
  }

  // ---------------------------------------------------------------- customer chat
  const byToken = async (token: string) => {
    const c = await db.one('select c.id, c.language, c.status, c.handler, s.brand, s.item from conversations c join shipments s on s.id = c.shipment_id where c.token = $1', [token]);
    if (!c) throw new NotFound('This chat link is not valid');
    return c;
  };
  const chatView = async (token: string) => {
    const c = await byToken(token);
    const messages = await db.query('select id::int, role, text, created_at from messages where conversation_id = $1 order by id', [c.id]);
    return { brand: c.brand, item: c.item, language: c.language, status: c.status, with_person: c.handler === 'human', messages: messages.map((m) => ({ ...m, role: m.role === 'customer' ? 'customer' : 'dellivery' })) };
  };
  app.get('/api/chat/:token', (req) => chatView((req.params as any).token));
  // Two limits: one for the link, so a shared or leaked link cannot be flooded from many places, and one for the address.
  const perLink = app.createRateLimit({ max: LIMITS.chatPerLink, timeWindow: 60_000, keyGenerator: (req) => `chat:${(req.params as any).token}` });
  app.post('/api/chat/:token/messages', perMinute(LIMITS.chat), async (req) => {
    const l = await perLink(req);
    if (!l.isAllowed && l.isExceeded) throw Object.assign(new Error('Too many messages. Please wait a minute.'), { statusCode: 429 });
    const { token } = req.params as { token: string };
    const b = z.object({ text: z.string().trim().min(1).max(2000) }).parse(req.body);
    const c = await byToken(token);
    const replies = await engine.customerMessage(c.id, b.text);
    return { replies, ...(await chatView(token)) };
  });
  app.get('/api/chat/:token/stream', async (req, reply) => {
    const c = await byToken((req.params as any).token);
    return stream(req, reply, bus, slots.take(clientIp(req, cfg)), (id) => id === c.id);
  });

  // ---------------------------------------------------------------- phone calls through Twilio
  app.post('/voice/twilio/:token/:sig', async (req, reply) => {
    const { token, sig } = req.params as { token: string; sig: string };
    if (!safeEqual(sig, d.voice.sign(token))) return reply.code(403).send();
    const c = await byToken(token);
    const heard = (req.body as any)?.SpeechResult as string | undefined;
    let say: string[];
    if (heard) say = await engine.customerMessage(c.id, heard);
    else say = [(await db.one("select text from messages where conversation_id = $1 and role = 'agent' order by id limit 1", [c.id]))?.text ?? ''];
    const now = await byToken(token);
    const end = !say.length || ['resolved', 'saving', 'closed', 'opted_out', 'needs_ops'].includes(now.status);
    return reply.type('text/xml').send(twiml(now.language, say, `${cfg.publicUrl}/voice/twilio/${token}/${sig}`, end));
  });

  // ---------------------------------------------------------------- TMS webhook: a hint to poll now, never the source of data
  app.post('/api/webhooks/tms/:secret', async (req, reply) => {
    if (!cfg.webhookSecret || !safeEqual((req.params as any).secret, cfg.webhookSecret)) return reply.code(404).send();
    void d.jobs.once('poll', () => d.jobs.poll());
    return { ok: true };
  });

  // ---------------------------------------------------------------- ops console
  const sessions = new Sessions(db, cfg.appSecret, cfg.publicUrl.startsWith('https'));
  const attempts = new Map<string, { n: number; until: number; at: number }>();
  app.post('/api/ops/login', perMinute(LIMITS.signIn), async (req, reply) => {
    const ip = clientIp(req, cfg);
    for (const [k, v] of attempts) if (v.at < Date.now() - 15 * 60_000) attempts.delete(k);
    const a = attempts.get(ip) ?? { n: 0, until: 0, at: 0 };
    if (a.until > Date.now()) return reply.code(429).send({ error: { code: 'SLOW_DOWN', message: 'Too many tries. Wait a minute.' } });
    const b = z.object({ name: z.string().trim().min(2).max(40), password: z.string().max(200) }).parse(req.body);
    if (cfg.opsPassword && !safeEqual(b.password, cfg.opsPassword)) {
      a.n++;
      a.at = Date.now();
      if (a.n % 5 === 0) a.until = Date.now() + 60_000 * (a.n / 5); // each further lock is a minute longer
      attempts.set(ip, a);
      req.log.warn({ tries: a.n }, 'console sign-in failed');
      return reply.code(401).send({ error: { code: 'WRONG_PASSWORD', message: 'That password is not right' } });
    }
    attempts.delete(ip);
    await sessions.start(reply, b.name);
    req.log.info('console sign-in');
    return { name: b.name };
  });
  app.post('/api/ops/logout', async (req, reply) => {
    await sessions.end(reply, await sessions.read(req));
    return { ok: true };
  });

  await app.register(async (ops) => {
    ops.addHook('preHandler', async (req, reply) => {
      const s = await sessions.read(req);
      if (!s) return reply.code(401).send({ error: { code: 'LOGIN', message: 'Please sign in' } });
      await sessions.renew(reply, s);
      (req as any).session = s;
    });
    const me = (req: FastifyRequest) => ((req as any).session as Session).person;
    const id = (req: FastifyRequest) => (req.params as any).id as string;

    ops.get('/me', async (req) => ({ name: me(req), last_poll: d.jobs.lastPoll, live: !!cfg.tmsApiKey, brands: (await db.query('select distinct brand from shipments order by 1')).map((r) => r.brand) }));

    ops.get('/conversations', async (req) => {
      const q = z.object({
        status: z.string().optional(), reason: z.string().optional(), brand: z.string().optional(), language: z.string().optional(),
        mode: z.enum(['live', 'demo', 'eval']).optional(), handler: z.enum(['agent', 'human']).optional(), q: z.string().max(60).optional(), offset: z.coerce.number().int().min(0).default(0),
      }).parse(req.query);
      const cond: string[] = [];
      const p: unknown[] = [];
      const add = (sql: string, v?: string) => { if (v) { p.push(v); cond.push(sql.replaceAll('?', `$${p.length}`)); } };
      add('c.status = ?', q.status); add('s.reason_code = ?', q.reason); add('s.brand = ?', q.brand); add('c.language = ?', q.language); add('c.handler = ?', q.handler);
      if (q.mode) add('c.mode = ?', q.mode); else cond.push("c.mode <> 'eval'");
      if (q.q) add('(s.awb ilike ? or s.customer_name ilike ?)', `%${q.q.replace(/[%_\\]/g, '\\$&')}%`);
      const where = cond.length ? `where ${cond.join(' and ')}` : '';
      const total = (await db.one(`select count(*)::int as n from conversations c join shipments s on s.id = c.shipment_id ${where}`, p))!.n;
      const rows = await db.query(
        `select c.id, c.status, c.language, c.mode, c.handler, c.assigned_to, c.outcome, c.escalation_reason, c.updated_at, c.first_contact_at, c.last_customer_at,
           s.awb, s.brand, s.reason_code, s.customer_name, s.tms_status, s.next_attempt, s.attempt_no,
           (select left(text, 140) from messages m where m.conversation_id = c.id order by m.id desc limit 1) as last_message,
           (select role from messages m where m.conversation_id = c.id order by m.id desc limit 1) as last_role
         from conversations c join shipments s on s.id = c.shipment_id ${where}
         order by (c.status = 'needs_ops') desc, c.updated_at desc limit 50 offset ${q.offset}`, p);
      return { total, rows };
    });

    ops.get('/conversations/:id', async (req) => {
      const c = await db.one('select * from conversations where id = $1', [id(req)]);
      if (!c) throw new NotFound('Unknown conversation');
      const s = (await db.one('select * from shipments where id = $1', [c.shipment_id]))!;
      const messages = await db.query('select id::int, role, text, created_at from messages where conversation_id = $1 order by id', [c.id]);
      const timeline = await db.query('select id::int, type, detail, at, conversation_id from events where shipment_id = $1 order by id', [c.shipment_id]);
      const writes = await db.query('select key, action, payload, status, attempts, last_error, actor, created_at, updated_at from write_intents where shipment_id = $1 order by decision_no', [c.shipment_id]);
      const cost = (await db.one('select coalesce(sum(cost_inr), 0)::float8 as inr, count(*)::int as calls from llm_calls where conversation_id = $1', [c.id]))!;
      const { phone_hash: _h, tenant_id: _t, id: _i, phone, ...ship } = s;
      return {
        conversation: { id: c.id, status: c.status, language: c.language, mode: c.mode, outcome: c.outcome, handler: c.handler, assigned_to: c.assigned_to, escalation_reason: c.escalation_reason, reminded_at: c.reminded_at, first_contact_at: c.first_contact_at, resolved_at: c.resolved_at, proposal: c.state.proposal ?? null, chat_url: `/c/${c.token}`, call_url: `/call/${c.token}` },
        shipment: { ...ship, phone: phone ? `${phone.slice(0, 2)}••••••${phone.slice(-2)}` : null },
        messages, timeline, writes, cost,
      };
    });

    ops.post('/conversations/:id/takeover', async (req) => ({ ok: await engine.takeOver(id(req), me(req)) }));
    ops.post('/conversations/:id/handback', async (req) => ({ ok: await engine.handBack(id(req), me(req)) }));
    ops.post('/conversations/:id/messages', async (req) => {
      const b = z.object({ text: z.string().trim().min(1).max(2000) }).parse(req.body);
      return { ok: await engine.humanMessage(id(req), me(req), b.text) };
    });
    ops.post('/conversations/:id/write', async (req) => {
      const b = z.discriminatedUnion('action', [
        z.object({ action: z.literal('reattempt'), payload: z.object({ date: z.iso.date(), slot: z.enum(['morning', 'afternoon', 'evening']) }) }),
        z.object({ action: z.literal('address'), payload: z.object({ line1: z.string().trim().min(5).max(200), landmark: z.string().trim().max(100).nullable().default(null), city: z.string().trim().min(2).max(60), pincode: z.string().regex(/^\d{6}$/) }) }),
        z.object({ action: z.literal('payment-mode'), payload: z.object({ mode: z.literal('prepaid') }) }),
        z.object({ action: z.literal('rto'), payload: z.object({ reason: z.string().trim().min(3).max(200) }) }),
      ]).parse(req.body);
      return engine.humanWrite(id(req), me(req), b.action, b.payload);
    });
    // These two let a demo show the no-reply path without waiting two hours.
    ops.post('/conversations/:id/remind', async (req) => ({ ok: await engine.remind(id(req)) }));
    ops.post('/conversations/:id/escalate', async (req) => ({ ok: await engine.escalate(id(req), 'No reply after one reminder') }));
    ops.post('/conversations/:id/call', async (req) => {
      const r = await d.voice.call(id(req));
      if (!r) throw new Conflict('Calls are off for this brand, or the customer opted out');
      bus.changed(id(req));
      return r;
    });

    ops.get('/metrics', (req) => metrics(db, z.object({ mode: z.enum(['live', 'demo', 'eval']).optional() }).parse(req.query).mode, cfg.whatsappInrPerMessage));

    ops.get('/brands', async () => (await db.query('select distinct brand from shipments order by 1')).map((r) => d.brands.get(r.brand)));
    ops.put('/brands/:brand', (req) => d.brands.set((req.params as any).brand, req.body));

    /** Creates a fresh NDR in our own sandbox tenant and starts its chat. */
    ops.post('/test-ndr', perMinute(LIMITS.newTest), async (req) => {
      if (!cfg.tmsApiKey) throw new Conflict('Set TMS_API_KEY to create test shipments');
      const b = z.object({
        reason_code: z.enum(['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY']),
        language: z.enum(['en', 'hinglish', 'hi', 'ta']), customer_name: z.string().trim().min(1).max(40),
      }).parse(req.body);
      const tenant = await d.tenants.ensure(cfg.tmsApiKey, 'live');
      const ndr = await (await d.tenants.client(tenant)).createTestNdr(b);
      const { id: ship } = await engine.saveNdr(tenant, ndr);
      const c = await engine.start(ship, 'demo');
      return { conversation_id: c.id, chat_url: `/c/${c.token}` };
    });

    // Closes when the token runs out. The page reconnects by itself, with its renewed cookie or not at all.
    ops.get('/stream', async (req, reply) => stream(req, reply, bus, slots.take(clientIp(req, cfg)), () => true, ((req as any).session as Session).expiresAt * 1000));
  }, { prefix: '/api/ops' });

  // ---------------------------------------------------------------- pages
  const web = fileURLToPath(new URL('../../web/dist', import.meta.url));
  if (existsSync(web)) {
    await app.register(fastifyStatic, {
      root: web,
      wildcard: false,
      // Asset names change with their content. The page itself must always be fresh, or a deploy would leave it pointing at old assets.
      cacheControl: false,
      setHeaders: (res, path) => void res.header('cache-control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'),
    });
    const page = (_req: FastifyRequest, reply: FastifyReply) => reply.sendFile('index.html');
    for (const p of ['/', '/c/:token', '/call/:token', '/ops', '/ops/*']) if (p !== '/') app.get(p, page);
  }
  return app;
}

/** Server-sent events that carry ids only; the page fetches what it may see. */
function stream(req: FastifyRequest, reply: FastifyReply, bus: Bus, release: (() => void) | undefined, wanted: (id: string) => boolean, until?: number) {
  if (!release) return reply.code(429).send({ error: { code: 'RATE_LIMITED', message: 'Too many open pages' } });
  reply.hijack();
  reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  reply.raw.write(': open\n\n');
  const on = (id: string) => { if (wanted(id)) reply.raw.write(`data: ${JSON.stringify({ id })}\n\n`); };
  const beat = setInterval(() => reply.raw.write(': beat\n\n'), 20_000);
  bus.on('conversation', on);
  const end = until && setTimeout(() => reply.raw.end(), Math.max(0, until - Date.now()));
  reply.raw.on('close', () => { clearInterval(beat); clearTimeout(end || undefined); bus.off('conversation', on); release(); });
}
