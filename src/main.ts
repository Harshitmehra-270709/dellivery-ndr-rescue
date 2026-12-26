import { createGemini } from './agent/llm.js';
import { loadConfig } from './config.js';
import { Brands } from './core/brands.js';
import { Bus } from './core/bus.js';
import { Engine } from './core/conversations.js';
import { Jobs } from './core/jobs.js';
import { Tenants } from './core/tenants.js';
import { Voice } from './core/voice.js';
import { openDb } from './db/index.js';
import { buildApp } from './http/app.js';

const cfg = loadConfig();
const db = await openDb({ url: cfg.databaseUrl, dataDir: cfg.dataDir });
const bus = new Bus();
const tenants = new Tenants(db, cfg);
if (!cfg.tmsApiKey && cfg.tmsSandbox) {
  // The console and test hooks still work if this fails; only live polling waits for the next start.
  cfg.tmsApiKey = await tenants.sandboxKey().catch((e) => void console.error(JSON.stringify({ msg: 'no TMS key', error: e.message })) as undefined);
}
const brands = new Brands(db);
await brands.load();
const engine = new Engine({ db, cfg, tenants, brands, bus, model: createGemini(cfg) });
const voice = new Voice(db, cfg, brands);
const jobs = new Jobs(db, cfg, engine, tenants, voice);
const app = await buildApp({ cfg, db, engine, tenants, brands, bus, jobs, voice });

await app.listen({ port: cfg.port, host: '0.0.0.0' });
jobs.start();
if (cfg.tmsApiKey && cfg.webhookSecret && cfg.publicUrl.startsWith('https')) {
  const live = await tenants.ensure(cfg.tmsApiKey, 'live');
  (await tenants.client(live)).registerWebhook(`${cfg.publicUrl}/api/webhooks/tms/${cfg.webhookSecret}`).catch(() => app.log.warn('webhook not registered; polling covers it'));
}

const stop = async () => {
  jobs.stop();
  setTimeout(() => process.exit(0), 8_000).unref();
  await app.close();
  await db.close();
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
