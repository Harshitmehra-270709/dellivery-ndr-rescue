import { afterEach, beforeAll, afterAll, expect, test, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { SignJWT, UnsecuredJWT } from 'jose';
import { Brands } from '../src/core/brands.js';
import { Bus } from '../src/core/bus.js';
import { Engine } from '../src/core/conversations.js';
import { hmac } from '../src/core/crypto.js';
import { Jobs } from '../src/core/jobs.js';
import { Tenants } from '../src/core/tenants.js';
import { Voice } from '../src/core/voice.js';
import { loadConfig } from '../src/config.js';
import { openDb, type Db } from '../src/db/index.js';
import { buildApp } from '../src/http/app.js';
import { LIMITS } from '../src/http/protect.js';

const SECRET = 's'.repeat(32);
let db: Db;
let app: FastifyInstance;
const make = async (env: Record<string, string> = {}, model?: any) => {
  const cfg = loadConfig({ NODE_ENV: 'test', APP_SECRET: SECRET, OPS_PASSWORD: 'right', EVAL_HOOKS: 'true', PUBLIC_URL: 'https://ndr.example', CLIENT_IP_HEADER: 'cf-connecting-ip', ...env });
  const [bus, tenants, brands] = [new Bus(), new Tenants(db, cfg), new Brands(db)];
  const engine = new Engine({ db, cfg, tenants, brands, bus, model });
  const voice = new Voice(db, cfg, brands);
  return { engine, app: await buildApp({ cfg, db, engine, tenants, brands, bus, voice, jobs: new Jobs(db, cfg, engine, tenants, voice) }) };
};
beforeAll(async () => { db = await openDb({}); });
afterAll(() => db.close());
afterEach(async () => { vi.useRealTimers(); await app?.close(); });

const signIn = async (ip = '1.1.1.1') => {
  const r = await app.inject({ method: 'POST', url: '/api/ops/login', headers: { 'cf-connecting-ip': ip }, payload: { name: 'Meera', password: 'right' } });
  return { status: r.statusCode, header: String(r.headers['set-cookie']), cookie: String(r.headers['set-cookie']).split(';')[0]! };
};
const me = (cookie: string) => app.inject({ url: '/api/ops/me', headers: { cookie } });

test('sign-in gives an expiring JWT in a locked-down cookie', async () => {
  ({ app } = await make());
  const s = await signIn();
  for (const flag of ['__Host-ndr_ops=', 'HttpOnly', 'Secure', 'SameSite=Strict']) expect(s.header).toContain(flag);
  const claims = JSON.parse(Buffer.from(s.cookie.split('.')[1]!, 'base64url').toString());
  expect(claims).toMatchObject({ sub: 'Meera', iss: 'ndr-rescue', aud: 'ops-console' });
  expect(claims.exp - claims.iat).toBe(3600);
  expect((await me(s.cookie)).json()).toMatchObject({ name: 'Meera' });
});

test('forged, unsigned, altered and foreign tokens are refused', async () => {
  ({ app } = await make());
  const base = { auth_time: Math.floor(Date.now() / 1000) };
  const sign = (key: string, aud = 'ops-console') => new SignJWT(base).setProtectedHeader({ alg: 'HS256' }).setSubject('Meera').setJti('x').setIssuer('ndr-rescue').setAudience(aud).setIssuedAt().setExpirationTime('1h').sign(new TextEncoder().encode(key));
  const right = hmac(SECRET, 'jwt:v1');
  expect((await me(`__Host-ndr_ops=${await sign(right)}`)).statusCode).toBe(200);
  const unsigned = new UnsecuredJWT(base).setSubject('Meera').setJti('x').setIssuer('ndr-rescue').setAudience('ops-console').setExpirationTime('1h').encode();
  const real = (await signIn()).cookie.split('=')[1]!.split('.');
  const altered = [real[0], Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(real[1]!, 'base64url').toString()), sub: 'Ritu' })).toString('base64url'), real[2]].join('.');
  for (const t of [await sign('k'.repeat(32)), await sign(right, 'another-app'), unsigned, altered, 'nonsense']) expect((await me(`__Host-ndr_ops=${t}`)).statusCode).toBe(401);
});

test('signing out ends the session even for a copied token', async () => {
  ({ app } = await make());
  const { cookie } = await signIn();
  await app.inject({ method: 'POST', url: '/api/ops/logout', headers: { cookie } });
  expect((await me(cookie)).statusCode).toBe(401);
});

test('a session renews while in use, expires when idle, and never outlasts a shift', async () => {
  ({ app } = await make());
  const t0 = Date.now();
  let { cookie } = await signIn();
  const at = (min: number) => vi.useFakeTimers({ now: t0 + min * 60_000, toFake: ['Date'] });
  at(61);
  expect((await me(cookie)).statusCode).toBe(401);
  at(0);
  expect((await me(cookie)).headers['set-cookie']).toBeUndefined();
  for (let m = 40; m < 12 * 60; m += 40) {
    at(m);
    const r = await me(cookie);
    expect(r.statusCode, `minute ${m}`).toBe(200);
    if (r.headers['set-cookie']) cookie = String(r.headers['set-cookie']).split(';')[0]!;
  }
  at(12 * 60 + 1);
  expect((await me(cookie)).statusCode).toBe(401);
});

test('guessing the password is slowed down per address, and a faked address header does not help', async () => {
  ({ app } = await make());
  const guess = (ip: string, fake: string) => app.inject({ method: 'POST', url: '/api/ops/login', headers: { 'cf-connecting-ip': ip, 'x-forwarded-for': fake }, payload: { name: 'Eve', password: 'wrong' } });
  const codes = [];
  for (let i = 0; i < 7; i++) codes.push((await guess('6.6.6.6', `9.9.9.${i}`)).statusCode);
  expect(codes).toEqual([401, 401, 401, 401, 401, 429, 429]);
  expect((await signIn('2.2.2.2')).status).toBe(200);
});

test('a chat link cannot be flooded, and the reply says when to try again', async () => {
  ({ app } = await make());
  let last: any;
  for (let i = 0; i <= LIMITS.chatPerLink; i++) last = await app.inject({ method: 'POST', url: '/api/chat/some-link/messages', headers: { 'cf-connecting-ip': `3.3.3.${i}` }, payload: { text: 'hi' } });
  expect(last.statusCode).toBe(429);
  expect(last.json().error.code).toBe('RATE_LIMITED');
});

test('test hooks have room for a busy tester, then answer 429', async () => {
  ({ app } = await make());
  const hit = () => app.inject({ method: 'POST', url: '/api/eval/conversations/none/messages', headers: { 'cf-connecting-ip': '4.4.4.4' }, payload: { text: 'hi' } });
  const codes = (await Promise.all(Array.from({ length: LIMITS.evalHooks }, hit))).map((r) => r.statusCode);
  expect(new Set(codes)).toEqual(new Set([404]));
  const over = await hit();
  expect(over.statusCode).toBe(429);
  expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
});

test('other websites cannot change anything through a signed-in browser', async () => {
  ({ app } = await make());
  const { cookie } = await signIn();
  const post = (origin: string) => app.inject({ method: 'POST', url: '/api/ops/conversations/none/takeover', headers: { cookie, origin, host: 'ndr.example' } });
  expect((await post('https://evil.example')).statusCode).toBe(403);
  expect((await post('https://ndr.example')).statusCode).toBe(404); // allowed through; there is no such chat
});

test('every answer carries the security headers', async () => {
  ({ app } = await make());
  const h = (await app.inject({ url: '/api/ops/me' })).headers;
  expect(h['content-security-policy']).toContain("script-src 'self'");
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(h['strict-transport-security']).toContain('max-age=31536000');
  expect(h).toMatchObject({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' });
});

test('model spending stops at the daily cap', async () => {
  const m = await make({ LLM_DAILY_LIMIT: '2' }, async () => ({ usage: {} }));
  app = m.app;
  const allowed = () => (m.engine as any).modelAllowed('conv_x');
  expect(await allowed()).toBe(true);
  for (let i = 0; i < 2; i++) await db.query("insert into llm_calls (conversation_id, model, masked_input, ms, ok) values ('other', 'm', 'x', 1, true)");
  expect(await allowed()).toBe(false);
});
