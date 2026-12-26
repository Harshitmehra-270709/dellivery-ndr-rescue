/**
 * Fills a running deployment with test shipments whose customers answer like the 300 samples.
 * They are marked "Test shipments" in the console, so they never mix with live numbers.
 *   APP_URL=https://... OPS_PASSWORD=... npm run simulate -- 12
 */
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const APP = (process.env.APP_URL ?? 'http://localhost:8080').replace(/\/$/, '');
const howMany = Number(process.argv[2] ?? 12);
let cookie = '';
async function call(path: string, body?: object): Promise<any> {
  for (let i = 0; ; i++) {
    const res = await fetch(APP + path, { method: body ? 'POST' : 'GET', headers: { ...(body && { 'content-type': 'application/json' }), cookie }, body: body && JSON.stringify(body) });
    if (path.endsWith('/login')) cookie = res.headers.get('set-cookie')?.split(';')[0] ?? '';
    if (res.ok) return res.json();
    if (res.status === 503 && i < 5) await sleep(12_000);
    else throw new Error(`${res.status} ${path} ${await res.text()}`);
  }
}

type Sample = { reason_code: string; language: string; customer_turns: string[]; gold: { action: string } };
const samples: Sample[] = readFileSync(new URL('../data/sample_conversations.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
// Sandbox shipments share one phone number, so a STOP here would block every later test shipment.
const usable = samples.filter((s) => s.gold.action !== 'opt_out');
const names = ['Asha', 'Rohit', 'Kavya', 'Imran', 'Priya', 'Suresh', 'Meena', 'Arjun', 'Divya', 'Farhan'];

await call('/api/ops/login', { name: 'Simulator', password: process.env.OPS_PASSWORD ?? '' });
for (let i = 0; i < howMany; i++) {
  const s = usable[(i * 37) % usable.length]!;
  const r = await call('/api/ops/test-ndr', { reason_code: s.reason_code, language: s.language, customer_name: names[i % names.length] });
  const token = r.chat_url.split('/').pop();
  let view: any;
  for (const text of s.customer_turns) view = await call(`/api/chat/${token}/messages`, { text });
  console.log(`${i + 1}/${howMany} ${s.reason_code} ${s.language}: ${view?.status ?? 'no reply'}`);
}
