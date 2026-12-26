import { CITIES, looksLikeAddress } from './address.js';

export interface PersonalData {
  name?: string;
  phone?: string;
  address?: { line1?: string | null; landmark?: string | null; city?: string | null; pincode?: string | null };
}

const PHONE = /(?:\+?91[\s-]?|\b0)?[6-9]\d{4}[\s-]?\d{5}\b/g;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*/g; // also UPI ids such as name@okbank
const LONG_NUMBER = /\d[\d\s-]{2,}\d/g;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Removes phone numbers, emails, long numbers and the known details of this customer. Used for logs and prompts. */
export function maskText(text: string, known: PersonalData = {}): string {
  let t = text.normalize('NFC').replace(EMAIL, '[ID]').replace(PHONE, '[PHONE]');
  const words = new Set<string>();
  for (const v of [known.name, known.address?.line1, known.address?.landmark]) {
    if (!v) continue;
    words.add(v);
    for (const w of v.split(/[\s,]+/)) if (w.length >= 3) words.add(w);
  }
  for (const w of [...words].sort((a, b) => b.length - a.length)) t = t.replace(new RegExp(`(?<![\\p{L}\\p{M}\\d])${esc(w)}(?![\\p{L}\\p{M}\\d])`, 'giu'), '[PERSONAL]');
  t = t.replace(LONG_NUMBER, '[NUMBER]').replace(/\d{3,}/g, '[NUMBER]');
  for (const c of Object.keys(CITIES)) t = t.replace(new RegExp(`(?<![\\p{L}\\p{M}])${esc(c)}(?![\\p{L}\\p{M}])`, 'giu'), '[CITY]');
  return t;
}

/** "my name is Ravi", "main Priya bol rahi hoon": names the customer volunteers. */
const SELF_NAME = /((?:my name is|i am|i'm|this is|mera naam|naam|मेरा नाम|என் பெயர்)\s+)([\p{L}\p{M}]+(?:\s+[A-Z][a-z]+)?)/giu;

/**
 * Text that is safe to send to the model, or undefined when the message may hold an address.
 * In that case no model is called: the rules and a follow-up question do the work instead.
 */
export function maskForModel(text: string, known: PersonalData): string | undefined {
  if (looksLikeAddress(text)) return undefined;
  return maskText(text, known).replace(SELF_NAME, (_m, lead: string, name: string) =>
    /^(not|at|in|out|on|busy|home|going|coming|waiting|the|a|very|so|here|travelling|traveling|still|ready|available|sorry|ok|fine|only)$/i.test(name.split(' ')[0]!) ? _m : `${lead}[NAME]`,
  );
}
