import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Rig } from '../eval/harness.js';
import type { ModelCall } from '../src/agent/llm.js';

let rig: Rig;
beforeEach(async () => { rig = await Rig.create({ tmsTurnBudgetMs: 3000 }); });
afterEach(() => rig.stop());
const start = async (reason = 'CUSTOMER_NOT_REACHABLE', over = {}) => {
  const ndr = rig.tms.add({ reason_code: reason, ...over });
  const c = await rig.engine.startFromTms(ndr.awb, 'eval-key');
  return { awb: ndr.awb, id: c.id, open: c.messages, say: (t: string) => rig.engine.customerMessage(c.id, t) };
};
const types = async (id: string) => (await rig.db.query('select type from events where conversation_id = $1 order by id', [id])).map((r) => r.type);

describe('write-back', () => {
  it('survives a lost response with one booking and a full timeline', async () => {
    const c = await start();
    await c.say('tomorrow morning');
    rig.tms.script = ['lose'];
    const [r] = await c.say('Yes');
    expect(r).toContain('Delivery booked');
    expect(rig.tms.events(c.awb, 'REATTEMPT_SCHEDULED')).toHaveLength(1);
    expect(await types(c.id)).toEqual(expect.arrayContaining(['write_decided', 'write_response_lost', 'write_replayed', 'write_confirmed', 'outcome']));
  });

  it('really goes back to the first slot (Monday, Tuesday, Monday)', async () => {
    const c = await start();
    await c.say('tomorrow morning');
    await c.say('yes');
    await rig.engine.takeOver(c.id, 'ritu');
    for (const [date, slot] of [['2026-12-30', 'evening'], ['2026-12-29', 'morning']]) await rig.engine.humanWrite(c.id, 'ritu', 'reattempt', { date, slot });
    expect(rig.tms.ships.get(c.awb)!.next_attempt).toEqual({ date: '2026-12-29', slot: 'morning' });
    expect(rig.tms.events(c.awb, 'REATTEMPT_SCHEDULED')).toHaveLength(3);
  });

  it('does not write what the TMS already shows', async () => {
    const c = await start();
    await c.say('tomorrow morning');
    await c.say('yes');
    await rig.engine.takeOver(c.id, 'ritu');
    await rig.engine.humanWrite(c.id, 'ritu', 'reattempt', { date: '2026-12-29', slot: 'morning' });
    expect(rig.tms.events(c.awb, 'REATTEMPT_SCHEDULED')).toHaveLength(1);
  });

  it('notices a replayed answer that belongs to something else', async () => {
    const c = await start();
    await c.say('tomorrow morning');
    const other = rig.tms.add({ reason_code: 'X' });
    const get = rig.tms.replies.get.bind(rig.tms.replies);
    rig.tms.replies.has = () => true;
    rig.tms.replies.get = (k) => get(k) ?? { awb: other.awb, status: 'REATTEMPT_SCHEDULED', next_attempt: { date: '2026-12-29', slot: 'morning' } };
    const [r] = await c.say('yes');
    expect(r).not.toContain('booked');
    expect(await types(c.id)).toEqual(expect.arrayContaining(['write_mismatch', 'write_not_applied', 'handed_to_ops']));
  });

  it('uses the whole time budget before it gives up on a turn', async () => {
    const c = await start();
    await c.say('tomorrow morning');
    rig.engine.d.cfg.tmsTurnBudgetMs = 20_000;
    rig.tms.script = Array(5).fill('500_before'); // about 6 to 12 seconds of retries, longer than the 3 second default here
    const [r] = await c.say('yes');
    expect(r).toContain('Delivery booked');
    expect(rig.tms.events(c.awb, 'REATTEMPT_SCHEDULED')).toHaveLength(1);
  }, 30_000);

  it('finishes in the background after an outage, with the same key', async () => {
    const c = await start();
    await c.say('tomorrow morning');
    rig.engine.d.cfg.tmsTurnBudgetMs = 50;
    rig.tms.faults.errorBefore = 1;
    const [r] = await c.say('yes');
    expect(r).toContain('finish saving it');
    const status = async () => (await rig.db.one('select status, resolved_at from conversations where id = $1', [c.id]))!;
    expect(await status()).toMatchObject({ status: 'saving', resolved_at: null });
    rig.tms.faults.errorBefore = 0;
    for (const i of await rig.engine.gate.pending()) await rig.engine.resumeWrite(i);
    expect((await status()).status).toBe('resolved');
    expect((await rig.db.query('select text from messages where conversation_id = $1 order by id desc limit 1', [c.id]))[0]!.text).toContain('Delivery booked');
    expect(rig.tms.events(c.awb, 'REATTEMPT_SCHEDULED')).toHaveLength(1);
    expect(await rig.engine.gate.pending()).toHaveLength(0);
    expect(new Set(rig.tms.requests.filter((x) => x.method === 'POST').map((x) => x.key)).size).toBe(1);
  });

  it('a write refused in the background goes to a person, and the customer is told', async () => {
    const c = await start();
    await c.say('tomorrow morning');
    rig.engine.d.cfg.tmsTurnBudgetMs = 50;
    rig.tms.faults.errorBefore = 1;
    await c.say('yes');
    rig.tms.faults.errorBefore = 0;
    await rig.db.query(`update write_intents set payload = '{"date":"2020-01-01","slot":"morning"}' where status = 'pending'`);
    for (const i of await rig.engine.gate.pending()) await rig.engine.resumeWrite(i);
    expect((await rig.db.one('select status from conversations where id = $1', [c.id]))!.status).toBe('needs_ops');
    expect((await rig.db.query('select text from messages where conversation_id = $1 order by id desc limit 1', [c.id]))[0]!.text).toContain('delivery team');
  });

  it('two messages at once make one booking', async () => {
    const c = await start();
    await c.say('tomorrow morning');
    await Promise.all([c.say('yes'), c.say('yes'), c.say('haan')]);
    expect(rig.tms.events(c.awb, 'REATTEMPT_SCHEDULED')).toHaveLength(1);
  });

  it('60 conversations under 30% lost responses and 10% errors: no duplicate and no wrong booking', async () => {
    let seed = 7;
    (rig.tms as any).random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    rig.tms.faults = { loseResponse: 0.2, errorAfterWrite: 0.1, errorBefore: 0.1, rpm: Infinity };
    rig.engine.d.cfg.tmsTurnBudgetMs = 20_000;
    const slots = ['morning', 'afternoon', 'evening'];
    await Promise.all(
      Array.from({ length: 60 }, async (_, i) => {
        const c = await start();
        await c.say(`day after tomorrow ${slots[i % 3]}`);
        await c.say('yes');
        await c.say('yes');
        expect(rig.tms.events(c.awb, 'REATTEMPT_SCHEDULED')).toHaveLength(1);
        expect(rig.tms.ships.get(c.awb)!.next_attempt).toEqual({ date: '2026-12-30', slot: slots[i % 3] });
      }),
    );
  }, 60_000);
});

describe('opt-out', () => {
  it('sends one confirmation, then nothing, and blocks new chats', async () => {
    const c = await start();
    expect(await c.say('STOP')).toHaveLength(1);
    expect(await c.say('tomorrow morning')).toEqual([]);
    expect(await rig.engine.remind(c.id)).toBe(false);
    expect((await rig.engine.startFromTms(c.awb, 'eval-key')).messages).toEqual([]);
    expect(rig.tms.requests.filter((r) => r.path.endsWith('/reattempt'))).toHaveLength(0);
  });
  it('holds even when the TMS is down', async () => {
    const c = await start();
    rig.engine.d.cfg.tmsTurnBudgetMs = 50;
    rig.tms.faults.errorBefore = 1;
    await c.say('STOP');
    expect(await c.say('hello')).toEqual([]);
    rig.tms.faults.errorBefore = 0;
    for (const i of await rig.engine.gate.pending()) await rig.engine.resumeWrite(i);
    expect(rig.tms.ships.get(c.awb)!.opted_out).toBe(true);
  });
  it('works while a person is handling the chat, and stops the person too', async () => {
    const c = await start();
    await rig.engine.takeOver(c.id, 'fatima');
    expect(await c.say('tomorrow')).toEqual([]);
    expect(await c.say('STOP')).toHaveLength(1);
    await expect(rig.engine.humanMessage(c.id, 'fatima', 'hi')).rejects.toThrow('opted out');
  });
});

describe('takeover', () => {
  it('only one person at a time, and the agent resumes after hand-back', async () => {
    const c = await start();
    await expect(rig.engine.humanMessage(c.id, 'a', 'x')).rejects.toThrow('Take over');
    await rig.engine.takeOver(c.id, 'a');
    await expect(rig.engine.takeOver(c.id, 'b')).rejects.toThrow('already');
    await rig.engine.humanMessage(c.id, 'a', 'Hello, Fatima here');
    await rig.engine.handBack(c.id, 'a');
    expect((await c.say('tomorrow morning'))[0]).toContain('Is this correct');
  });
});

describe('privacy', () => {
  it('no personal data reaches the model', async () => {
    const prompts: string[] = [];
    const model: ModelCall = async (masked) => {
      prompts.push(masked);
      return { usage: { model: 'fake', maskedInput: masked, inputTokens: 1, outputTokens: 1, ms: 1, ok: false } };
    };
    await rig.stop();
    rig = await Rig.create({}, model);
    const c = await start('ADDRESS_ISSUE');
    const secrets = ['Kavya', 'Sharma', '9876543210', '98765 43210', '+91 9876543210', 'Civil Lines', 'Mumbai', '400021', 'kavya@example.com', 'Shanti', 'Flat 302'];
    for (const m of [
      'Kavya Sharma here, my friend is asking something about the thing you sent',
      'please ring 9876543210 or 98765 43210 or +91 9876543210 whenever it is that you want',
      'I am near Civil Lines in Mumbai and wondering about the thing',
      'Flat 302, Shanti Apartments, near SBI ATM, 400021',
      'write to kavya@example.com because nothing here makes sense to me',
      'my name is Rohan Verma and I do not know what to say about it',
    ]) await c.say(m);
    expect(prompts.length).toBeGreaterThan(2);
    for (const s of secrets) for (const p of prompts) expect(p.toLowerCase()).not.toContain(s.toLowerCase());
    expect(prompts.join()).not.toContain('Rohan');
  });
});
