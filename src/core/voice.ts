import type { Lang } from '../agent/types.js';
import type { Config } from '../config.js';
import type { Db } from '../db/index.js';
import type { Brands } from './brands.js';
import { hmac } from './crypto.js';
import { addEvent } from './writeGate.js';

export const VOICE_LOCALE: Record<Lang, string> = { en: 'en-IN', hinglish: 'hi-IN', hi: 'hi-IN', ta: 'ta-IN' };

/**
 * Calls a customer who did not answer one reminder. The call page in the browser always works:
 * it rings, speaks and listens with the browser's own speech tools. With Twilio settings a real phone rings too.
 * Both use the same agent, policy and write gate as chat.
 */
export class Voice {
  constructor(
    private readonly db: Db,
    private readonly cfg: Config,
    private readonly brands: Brands,
  ) {}

  sign(token: string) {
    return hmac(this.cfg.appSecret, `voice:${token}`).slice(0, 32);
  }

  async call(conversationId: string): Promise<{ url: string; phone: boolean } | undefined> {
    const c = await this.db.one(
      'select c.id, c.token, c.status, c.shipment_id, s.phone, s.brand, s.opted_out from conversations c join shipments s on s.id = c.shipment_id where c.id = $1',
      [conversationId],
    );
    if (!c || c.opted_out || c.status === 'opted_out' || !this.brands.get(c.brand).voiceCall) return undefined;
    const before = await this.db.one("select 1 from events where conversation_id = $1 and type = 'voice_call_placed' and at > now() - interval '1 hour'", [conversationId]);
    const url = `${this.cfg.publicUrl}/call/${c.token}`;
    if (before) return { url, phone: false };
    let phone = false;
    const tw = this.cfg.twilio;
    const to = process.env.TWILIO_DEMO_TO; // sandbox phone numbers are invented, so real calls go only to the verified demo phone
    if (tw && to) {
      const hook = `${this.cfg.publicUrl}/voice/twilio/${c.token}/${this.sign(c.token)}`;
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${tw.sid}/Calls.json`, {
        method: 'POST',
        headers: { authorization: `Basic ${Buffer.from(`${tw.sid}:${tw.token}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ To: to, From: tw.from, Url: hook }),
        signal: AbortSignal.timeout(10_000),
      });
      phone = res.ok;
      if (!res.ok) await addEvent(this.db, c.shipment_id, c.id, 'voice_call_failed', { status: res.status });
    }
    await addEvent(this.db, c.shipment_id, c.id, 'voice_call_placed', { by: phone ? 'phone' : 'browser' });
    return { url, phone };
  }
}

const xml = (s: string) => s.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);
/** What a voice should not read aloud: emoji, links and the STOP line. */
export const spoken = (text: string) =>
  text
    .split('\n')
    .filter((l) => !/\bSTOP\b/.test(l))
    .join('. ')
    .replace(/https?:\S+/g, '')
    .replace(/[\p{Extended_Pictographic}\ufe0f]/gu, '')
    .replace(/([.!?।:])\s*\./g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

export function twiml(lang: Lang, say: string[], action: string, end: boolean) {
  const locale = VOICE_LOCALE[lang];
  const text = xml(say.map(spoken).join(' '));
  const speak = text ? `<Say language="${locale}">${text}</Say>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${end ? `${speak}<Hangup/>` : `<Gather input="speech" language="${locale}" speechTimeout="auto" action="${xml(action)}" method="POST">${speak}</Gather><Hangup/>`}</Response>`;
}
