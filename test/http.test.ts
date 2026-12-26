import { afterAll, beforeAll, expect, test } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadConfig } from '../src/config.js';
import { Brands } from '../src/core/brands.js';
import { Bus } from '../src/core/bus.js';
import { Engine } from '../src/core/conversations.js';
import { Jobs } from '../src/core/jobs.js';
import { Tenants } from '../src/core/tenants.js';
import { Voice } from '../src/core/voice.js';
import { openDb, type Db } from '../src/db/index.js';
import { buildApp } from '../src/http/app.js';

let db: Db;
const make = async (env: Record<string, string>): Promise<FastifyInstance> => {
  const cfg = loadConfig({ NODE_ENV: 'test', APP_SECRET: 's'.repeat(32), OPS_PASSWORD: 'right', ...env });
  const bus = new Bus();
  const tenants = new Tenants(db, cfg);
  const brands = new Brands(db);
  const engine = new Engine({ db, cfg, tenants, brands, bus });
  const voice = new Voice(db, cfg, brands);
  return buildApp({ cfg, db, engine, tenants, brands, bus, voice, jobs: new Jobs(db, cfg, engine, tenants, voice) });
};
let app: FastifyInstance;
beforeAll(async () => {
  db = await openDb({});
  app = await make({ EVAL_HOOKS: 'true' });
});
afterAll(async () => { await app.close(); await db.close(); });

test('test hooks exist only behind the flag', async () => {
  const off = await make({});
  expect((await off.inject({ method: 'POST', url: '/api/eval/conversations', payload: { awb: 'A', tms_api_key: 'x'.repeat(10) } })).statusCode).toBe(404);
  expect((await app.inject({ method: 'POST', url: '/api/eval/conversations', payload: {} })).statusCode).toBe(400);
  expect((await app.inject({ method: 'POST', url: '/api/eval/conversations/nope/messages', payload: { text: 'hi' } })).statusCode).toBe(404);
  await off.close();
});

test('console data needs a signed session', async () => {
  for (const url of ['/api/ops/me', '/api/ops/conversations', '/api/ops/metrics', '/api/ops/brands']) {
    expect((await app.inject({ url })).statusCode, url).toBe(401);
    expect((await app.inject({ url, headers: { cookie: `ndr_ops=${Buffer.from('Meera').toString('base64url')}.forged` } })).statusCode, url).toBe(401);
  }
  expect((await app.inject({ method: 'POST', url: '/api/ops/login', payload: { name: 'Meera', password: 'wrong' } })).statusCode).toBe(401);
  const ok = await app.inject({ method: 'POST', url: '/api/ops/login', payload: { name: 'Meera', password: 'right' } });
  const cookie = String(ok.headers['set-cookie']).split(';')[0]!;
  expect(String(ok.headers['set-cookie'])).toContain('HttpOnly');
  const m = await app.inject({ url: '/api/ops/metrics', headers: { cookie } });
  expect(m.statusCode).toBe(200);
  expect(m.json()).toMatchObject({ contacted: 0, rescued_pct: null, cost_per_rescue_inr: null });
});

test('a wrong chat link or webhook secret reveals nothing', async () => {
  expect((await app.inject({ url: '/api/chat/guess' })).statusCode).toBe(404);
  expect((await app.inject({ method: 'POST', url: '/api/webhooks/tms/guess', payload: {} })).statusCode).toBe(404);
  expect((await app.inject({ method: 'POST', url: '/voice/twilio/guess/forged' })).statusCode).toBe(403);
});

test('one TMS key keeps one rate limiter, however many chats start', async () => {
  const cfg = loadConfig({ NODE_ENV: 'test', APP_SECRET: 's'.repeat(32) });
  const tenants = new Tenants(db, cfg);
  const id = await tenants.ensure('tms_same_key', 'eval');
  const first = await tenants.client(id);
  await tenants.ensure('tms_same_key', 'eval');
  expect(await tenants.client(id)).toBe(first);
});
