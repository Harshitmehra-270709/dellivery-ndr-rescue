import { writeFileSync } from 'node:fs';
import { heldout, heldout2, modelFromEnv, rehearsal, Rig, runCase, samples, type Verdict } from './harness.js';

// npm run eval                 every set, rules only
// npm run eval -- --model      the same with the model (needs GEMINI_API_KEY)
// npm run eval -- --model --rpm=14 --set=heldout,heldout2   on a free Gemini key
// npm run eval -- --strict     fails if any conversation is wrong (used in CI)
// npm run eval -- --verbose    prints the chat of every failure
const args = process.argv.slice(2);
const model = args.includes('--model') ? modelFromEnv(Number(args.find((a) => a.startsWith('--rpm='))?.slice(6) ?? 600)) : undefined;
if (args.includes('--model') && !model) throw new Error('Set GEMINI_API_KEY to use --model');

const rig = await Rig.create({}, model);
const sets = { samples: samples(), rehearsal: rehearsal(), heldout: heldout(), heldout2: heldout2() };
const onlySet = args.find((a) => a.startsWith('--set='))?.slice(6).split(',');
let missed = 0;
const report: string[] = [`Mode: ${model ? 'rules + model' : 'rules only'}`, ''];
for (const [name, cases] of Object.entries(sets)) {
  if (onlySet && !onlySet.includes(name)) continue;
  const out: Verdict[] = [];
  for (const c of cases) out.push(await runCase(rig, c));
  const table = (title: string, key: (v: Verdict) => string) => {
    report.push(`| ${title} | Correct | Total | Accuracy |`, '| --- | --- | --- | --- |');
    for (const k of [...new Set(out.map(key))].sort()) {
      const xs = out.filter((v) => key(v) === k);
      const ok = xs.filter((v) => v.ok).length;
      report.push(`| ${k} | ${ok} | ${xs.length} | ${((100 * ok) / xs.length).toFixed(1)}% |`);
    }
    report.push('');
  };
  const ok = out.filter((v) => v.ok).length;
  missed += out.length - ok;
  report.push(`## ${name}: ${ok} of ${out.length} correct (${((100 * ok) / out.length).toFixed(1)}%)`, '');
  table('Expected outcome', (v) => v.c.gold.action);
  table('Language', (v) => v.c.language);
  if (name === 'rehearsal') table('Group', (v) => v.c.group);
  const calls = out.reduce((a, v) => a + v.modelCalls, 0);
  const cost = out.reduce((a, v) => a + v.costInr, 0);
  const sent = out.reduce((a, v) => a + v.agentMessages, 0);
  const booked = out.filter((v) => v.ok && v.c.gold.action === 'reattempt').length;
  if (booked) report.push(`Messages sent: ${sent}. At ₹0.145 each on WhatsApp${model ? ' plus the model' : ''}, that is ₹${((sent * 0.145 + cost) / booked).toFixed(2)} per re-attempt booked.`, '');
  if (model) report.push(`Model calls: ${calls} in ${out.length} conversations, ${out.reduce((a, v) => a + v.modelFailures, 0)} failed. Model cost: ₹${cost.toFixed(3)} in total, ₹${(cost / out.length).toFixed(4)} per conversation.`, '');
  for (const v of out.filter((x) => !x.ok)) {
    report.push(`- ${v.c.id}: ${v.why} — ${JSON.stringify(v.c.turns)}`);
    if (args.includes('--verbose')) report.push('```', ...v.chat, '```');
  }
  report.push('');
}
await rig.stop();
console.log(report.join('\n'));
const save = args.find((a) => a.startsWith('--save='))?.slice(7);
if (save) writeFileSync(save, `# Evaluation report\n\n${report.join('\n')}`);
if (args.includes('--strict') && missed) process.exit(1);
