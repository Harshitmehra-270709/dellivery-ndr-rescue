import type { Slot } from '../tms/types.js';
import { parseAddress } from './address.js';
import type { Ask, DateRef, Intent, Lang, Understanding } from './types.js';

const INDIC_DIGITS: [number, number][] = [[0x0966, 0x096f], [0x0be6, 0x0bef]];
export function normalise(text: string): string {
  return [...text.normalize('NFC')]
    .map((c) => {
      const p = c.codePointAt(0)!;
      for (const [a, b] of INDIC_DIGITS) if (p >= a && p <= b) return String(p - a);
      return c;
    })
    .join('')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------- language

const HINGLISH =
  /\b(hai|hain|nahi|nahin|nhi|haan|han|haa|kya|kyu|kyun|kyon|mein|mujhe|mera|mere|meri|main|hum|aap|tum|ko|ka|ki|ke|se|kal|parso|aaj|abhi|subah|dopahar|shaam|sham|karo|kar|karna|do|dena|bhej|bhejo|bhejna|aana|aao|aa|jao|jaldi|chahiye|chaiye|chahie|galat|sahi|theek|thik|tha|thi|ho|hoon|hu|raha|gaya|bhai|bhaiya|yaar|ghar|paise|wapas|le|lunga|lungi|toh|phir|pehle|baad|baje|band|mat|wala|kaun|kab|kahan|kitna|koi|aur|accha|acha|batao|ji|matlab|bekaar|bekar|pagal|maine|mai)\b/gi;
const ENGLISH =
  /\b(the|is|are|was|it|i|you|my|me|please|want|deliver|delivery|tomorrow|today|yes|correct|not|can|will|this|that|and|have|had|did|do|your|send|come|wrong|address|order|ordered|never|cancel|return|after|before|what|who|when|how|online|pay|cash|to|in|at|on|of|for|with|no|don't|didn't|evening|morning|afternoon|give|good)\b/gi;
const TANGLISH =
  /\b(venum|vendum|vendam|vendaam|venda|naalai|nalai|naalaikku|naalaiku|marunaal|innaiku|indru|innikku|kaalai|kaalaila|maalai|maalaila|madhiyam|mathiyam|iravu|aama|aamaa|seri|sari|illa|illai|illaa|enna|enaku|enakku|naan|pannunga|anuppunga|vaanga|podunga|sollunga|mugavari|veedu|kudunga|irukken|eppo|yaaru|thappu|dhan|than)\b/gi;

export function detectLanguage(text: string): Lang | undefined {
  const count = (re: RegExp) => (text.match(re) ?? []).length;
  const deva = count(/[\u0904-\u0939\u0958-\u0961]/g);
  const tamil = count(/[\u0b85-\u0bb9]/g);
  if (deva + tamil >= 2) return tamil > deva ? 'ta' : 'hi';
  const t = text.toLowerCase();
  const ta = count.call(null, TANGLISH) && (t.match(TANGLISH) ?? []).length;
  const hg = (t.match(HINGLISH) ?? []).length;
  const en = (t.match(ENGLISH) ?? []).length;
  if (ta >= 1 && ta >= hg) return 'ta';
  // "do", "main", "me", "to" exist in both, so one weak word is not enough next to English.
  if (hg >= 2 && hg >= en * 0.6) return 'hinglish';
  if (hg === 1 && en <= 1 && !/^(do|main|me|le|ho|se|ka|ki)$/.test(t.match(HINGLISH)![0]!)) return 'hinglish';
  if (en >= 2 && en > hg) return 'en';
  if (/^(yes|no|yeah|nope|sure|correct|cancel|tomorrow|today)\b/.test(t) && en >= 1) return 'en';
  return undefined;
}

// ---------------------------------------------------------------- stop

/** Opt-out needs to be about messages. "Stop wasting my time" is anger; "bus stop" is a place. */
export function isStop(raw: string): boolean {
  const t = normalise(raw);
  const s = t.toLowerCase().replace(/[^\p{L}\p{M}\p{N}' ]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (/^(please |pls |plz |ok |okay |just |i said |bas )*(stop|unsubscribe|opt ?out|stopp+|end messages)( it| this| now| please| pls| plz| karo| kar do| kardo| all)*$/.test(s)) return true;
  if (/^STOP\b(?!\s+(wasting|by|at|the|delivery|order))/.test(t) || /(?:^|[.,!]\s*)STOP[.!]*$/.test(t)) return true;
  if (/\b(unsubscribe|opt me out|opt ?out|remove (me|my number)|(?:take|get|delete) (?:me|my (?:number|name)) (?:off|from|out)|off your list|block (me|my number)|do not disturb list|dnd)\b/.test(s)) return true;
  if (/\bstop (sending|messaging|texting|contacting|calling|msging|whatsapping|these|the|all|your|bhej\w*|msg|message)s?\b/.test(s) && !/\bstop (the|this|your) (delivery|order|parcel|shipment|package)/.test(s)) return true;
  if (/\b(don'?t|do not|dont|never|no more|quit)\b.{0,12}\b(message|msg|text|contact|call|whatsapp)(ing|s)?\b/.test(s) && !/\b(get|got|receive)\b/.test(s)) return true;
  if (/\b(not|don'?t|dont|no longer)\b.{0,12}\b(want|wish|like)\b.{0,20}\b(messages?|texts?|sms|msgs?|calls?|whatsapps?|notifications?)\b/.test(s)) return true;
  if (/\b(msg|message|messages|sms|whatsapp|call)\b.{0,12}\b(mat|na|band|bandh|bund)\b.{0,8}\b(bhej\w*|kar\w*|do)\b/.test(s)) return true;
  if (/\b(bhejna|bhejne|message karna|msg karna)\b.{0,6}\b(band|bandh|bund|stop)\b/.test(s)) return true;
  if (/(मैसेज|मेसेज|संदेश|सन्देश|कॉल).{0,14}(मत |बंद|बन्द|ना |न |नहीं (?:चाहिए|भेज))/.test(s) || /(भेजना|भेजने).{0,6}(बंद|बन्द)/.test(s) || /^(स्टॉप|रोको|बंद करो|बन्द करो|बंद कीजिए)$/.test(s)) return true;
  if (/(செய்தி|மெசேஜ்|மெசேஜ|மேசேஜ்|அழைப்பு).{0,18}(வேண்டாம்|அனுப்பாதீர்கள்|அனுப்பாதே|நிறுத்து|செய்யாதீர்கள்)/.test(s) || /^(ஸ்டாப்|நிறுத்து|நிறுத்துங்கள்)$/.test(s)) return true;
  if (/\b(message|msg)\b.{0,10}\b(anupp?aadh?inga|anuppa ?vendam|vendam|niruthunga)\b/.test(s)) return true;
  return false;
}

// ---------------------------------------------------------------- dates and slots

type Mention = { at: number; end: number; date?: DateRef; slot?: Slot; any?: boolean };

const DATE_WORDS: [RegExp, DateRef][] = [
  [/\b(?:day\s*after\s*(?:tomorrow|tomorow|tommorow|tommorrow|tmrw|tom|2moro)|dayafter|overmorrow|parson?|parsoo?n?|naala?i\s*marun?aa?l|naala?i\s*marunaal?u?)\b|परसों|परसो|நாளை\s*மறுநாள்|நாளைக்கு\s*மறுநாள்|நாளை\s*மறுதினம்|நாளன்னிக்கு/gi, { kind: 'offset', days: 2 }],
  [/\b(?:tomorrow|tomorow|tommorow|tommorrow|tomorro|tomarrow|tmrw|tmr|tmrow|tomo|2moro|2morrow|kal|naalaikku|naalaiku|naala?i)\b|कल|நாளைக்கு|நாளை/gi, { kind: 'offset', days: 1 }],
  [/\b(?:today|tdy|2day|tonight|aaj|aj|innaiku|innikku|inniku|indru)\b|आज|இன்று|இன்னைக்கு|இன்றைக்கு/gi, { kind: 'offset', days: 0 }],
  [/\b(?:asap|as soon as possible|earliest|immediately|(?:come|deliver|send|bring)\b.{0,15}\bright now|jaldi se jaldi|jitni jaldi|seekiram|sikkiram)\b|जल्द से जल्द|जल्दी|சீக்கிரம்|உடனே/gi, { kind: 'asap' }],
  [/\b(?:next week|next month|agle hafte|agle mahine|aglay hafte|week after|after (?:a|one|1|two|2) weeks?|(?:ek|1|do|2) hafte|adutha vaaram)\b|अगले हफ्ते|अगले हफ़्ते|अगले सप्ताह|अगले महीने|அடுத்த வாரம்|அடுத்த மாதம்/gi, { kind: 'far' }],
];
const WEEKDAYS: RegExp[] = [
  /\b(?:sunday|sun|ravivar|itwar|itvaar|nyayiru|gnayiru)\b|रविवार|इतवार|ஞாயிறு|ஞாயிற்று/gi,
  /\b(?:monday|mon|somvar|somwar|somvaar|thingal)\b|सोमवार|திங்கள்|திங்கட்/gi,
  /\b(?:tuesday|tue|tues|mangalvar|mangalwar|mangal|sevvai)\b|मंगलवार|செவ்வாய்/gi,
  /\b(?:wednesday|wed|budhvar|budhwar|budhan)\b|बुधवार|புதன்/gi,
  /\b(?:thursday|thu|thur|thurs|guruvar|guruwar|viyazhan)\b|गुरुवार|गुरूवार|வியாழன்|வியாழக்/gi,
  /\b(?:friday|fri|shukravar|shukrawar|velli)\b|शुक्रवार|வெள்ளி/gi,
  /\b(?:saturday|satur|shanivar|shaniwar|sani)\b|शनिवार|சனி/gi,
];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, ek: 1, do: 2, teen: 3, char: 4, paanch: 5, एक: 1, दो: 2, तीन: 3, चार: 4, पांच: 5, இரண்டு: 2, மூன்று: 3, ரெண்டு: 2, நான்கு: 4, ஒரு: 1 };

const SLOT_WORDS: [RegExp, Slot][] = [
  [/(?<!good )\b(?:morning|mornin|mrng|mrg|mng|subah|subha|subeh|savere|kaalaila|kaalai|kalai|forenoon)\b|सुबह|सवेरे|காலையில்|காலை/gi, 'morning'],
  [/(?<!good )\b(?:afternoon|aftrnoon|afternon|noon|dopahar|dopeher|dupahar|dophar|dopehar|lunch time|madhiyam|mathiyam)\b|दोपहर|மதியம்|பிற்பகல்|மத்தியானம்/gi, 'afternoon'],
  [/(?<!good )\b(?:evening|evning|evng|eve|shaam|sham|shyam|night|raat|maalaila|maalai|iravu|after office|office ke baad)\b|शाम|सायं|रात|மாலையில்|மாலை|இரவு/gi, 'evening'],
];
const ANY_SLOT = /\b(any ?time|whenever|whole day|all day|kabhi bhi|kisi bhi time|kisi bhi samay|poora din|eppo venalum|eppavum)\b|कभी भी|किसी भी समय|पूरे दिन|எப்போது வேண்டுமானாலும்|எப்ப வேணும்னாலும்/i;

const hourToSlot = (h: number, suffix: string): Slot => {
  let hour = h;
  if (/pm|p\.m|shaam|sham|raat|शाम|रात|மாலை|இரவு/i.test(suffix)) hour = h < 12 ? h + 12 : 12;
  else if (/am|a\.m|subah|सुबह|காலை/i.test(suffix)) hour = h;
  else if (h < 8) hour = h + 12; // "5 baje" for a delivery is the afternoon or evening
  return hour < 12 ? 'morning' : hour < 16 ? 'afternoon' : 'evening';
};

function mentions(t: string, ask?: Ask): Mention[] {
  const out: Mention[] = [];
  let rest = t;
  const take = (re: RegExp, make: (m: RegExpMatchArray) => Partial<Mention> | undefined) => {
    for (const m of [...rest.matchAll(re)]) {
      const v = make(m);
      if (!v) continue;
      out.push({ at: m.index!, end: m.index! + m[0].length, ...v });
      rest = rest.slice(0, m.index!) + ' '.repeat(m[0].length) + rest.slice(m.index! + m[0].length);
    }
  };
  for (const [re, date] of DATE_WORDS) take(re, () => ({ date }));
  take(/\b(?:in|after)\s+(\d|one|two|three|four|five)\s+days?\b|\b(\d|one|two|three|four|five|ek|do|teen|char|paanch)\s+(?:days?\s+(?:later|after|baad)|din\s+(?:baad|ke baad|me|mein|bad))\b|(\d|एक|दो|तीन|चार|पांच)\s+दिन\s+(?:बाद|में|के बाद)|(\d|ஒரு|இரண்டு|ரெண்டு|மூன்று|நான்கு)\s+நாட்கள்?\s*(?:கழித்து|பிறகு|பின்)|(\d|இரண்டு|மூன்று)\s+நாள்\s*(?:கழித்து|பிறகு)/gi, (m) => {
    const w = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5])!.toLowerCase();
    const n = Number(w) || NUM[w];
    return n ? { date: { kind: 'offset', days: n } } : undefined;
  });
  WEEKDAYS.forEach((re, day) => take(re, () => ({ date: { kind: 'weekday', day } })));
  take(/\b(\d{1,2})\s?(?:st|nd|rd|th)?\s+(?:of\s+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})(?:st|nd|rd|th)?\b/gi, (m) => {
    const day = Number(m[1] ?? m[4]);
    const month = MONTHS.indexOf((m[2] ?? m[3])!.toLowerCase()) + 1;
    return day >= 1 && day <= 31 ? { date: { kind: 'date', day, month } } : undefined;
  });
  take(/(?<!\d)(\d{1,2})\s*(दिसंबर|जनवरी|டிசம்பர்|ஜனவரி)/g, (m) => ({ date: { kind: 'date', day: Number(m[1]), month: /जनवरी|ஜனவரி/.test(m[2]!) ? 1 : 12 } }));
  take(/(?<!\d)(\d{1,2})[/-](\d{1,2})(?:[/-]\d{2,4})?(?!\d)/g, (m) => {
    const day = Number(m[1]);
    const month = Number(m[2]);
    return day >= 1 && day <= 31 && month >= 1 && month <= 12 ? { date: { kind: 'date', day, month } } : undefined;
  });
  take(/(?<!\d)(\d{1,2})\s?(?:(?:st|nd|rd|th)\b|(?:tareekh|tarikh|date|ko)\b|तारीख|ஆம் தேதி|தேதி|ம் தேதி)/gi, (m) => {
    const day = Number(m[1]);
    return day >= 1 && day <= 31 ? { date: { kind: 'date', day } } : undefined;
  });
  take(/(?<!\d)(\d{1,2})(?::\d{2})?\s?(am|pm|a\.m\.?|p\.m\.?)(?![a-z])/gi, (m) => (Number(m[1]) <= 12 ? { slot: hourToSlot(Number(m[1]), m[2]!) } : undefined));
  take(/(?<!\d)(\d{1,2})(?::\d{2})?\s?(?:baje|bje|o'?clock|बजे|மணிக்கு|மணி)/gi, (m) => (Number(m[1]) <= 23 ? { slot: hourToSlot(Number(m[1]), t) } : undefined));
  take(/\b(?:after|before|around|at|by|post)\s+(\d{1,2})(?![\d/]|\s*(?:days?|st|nd|rd|th))/gi, (m) => (Number(m[1]) <= 12 ? { slot: hourToSlot(Number(m[1]), '') } : undefined));
  if (ask === 'when') take(/^\W*(\d{1,2})\W*$/g, (m) => (Number(m[1]) >= 1 && Number(m[1]) <= 31 ? { date: { kind: 'date', day: Number(m[1]) } } : undefined));
  for (const [re, slot] of SLOT_WORDS) take(re, () => ({ slot }));
  return out.sort((a, b) => a.at - b.at);
}

// Past-tense negations ("I was not home") say nothing about the date we should come.
const NEG_AFTER = /\b(?:nahi|nahin|nhi|nai|mat|not possible|won'?t|vendam|vendaam|illa|illai|mudiyadhu|is not|isn'?t|not ok|not good|no)\b|नहीं|नही|मत|வேண்டாம்|முடியாது|இல்லை|வேணாம்/gi;
const NEG_BEFORE = /\b(?:not|don'?t|do not|can'?t|cannot|won'?t|will not|except|instead of|other than|rather than)\b/gi;
const PAST_BEFORE = /\b(?:was|were|did|could|had|have|has)\s+$|\b(?:didn'?t|wasn'?t|couldn'?t)\b/i;

function dropNegated(t: string, ms: Mention[]): Mention[] {
  const dropped = new Set<Mention>();
  const clauseStart = (i: number) => Math.max(0, ...[...t.slice(0, i).matchAll(/[,.;।!?]|\b(?:but|lekin|par|and|aur|then|phir|toh)\b|लेकिन|पर |और|ஆனால்/gi)].map((m) => m.index! + m[0].length));
  const clauseEnd = (i: number) => {
    const m = t.slice(i).match(/[,.;।!?]|\b(?:but|lekin|and|then|come|aur|phir)\b|लेकिन|ஆனால்/i);
    return m ? i + m.index! : t.length;
  };
  for (const n of t.matchAll(NEG_BEFORE)) {
    if (PAST_BEFORE.test(t.slice(Math.max(0, n.index! - 8), n.index!))) continue;
    const end = clauseEnd(n.index! + n[0].length);
    const after = ms.filter((m) => m.at > n.index! && m.at < end);
    if (after.length) dropped.add(after[0]!);
  }
  for (const n of t.matchAll(NEG_AFTER)) {
    const start = clauseStart(n.index!);
    const before = ms.filter((m) => m.end <= n.index! && m.at >= start && !dropped.has(m)).at(-1);
    if (before) dropped.add(before);
  }
  // "kal ghar pe nahi tha": here kal is yesterday.
  for (const m of ms) {
    if (m.date?.kind !== 'offset' || m.date.days !== 1) continue;
    const word = t.slice(m.at, m.end).toLowerCase();
    if (word !== 'kal' && word !== 'कल') continue;
    const clause = t.slice(m.end, clauseEnd(m.end));
    if (/\b(tha|thi|the|aaya|aayi|gaya|gayi|mila|hua)\b|था|थी|आया|गया|मिला/i.test(clause)) dropped.add(m);
  }
  return ms.filter((m) => !dropped.has(m));
}

const lastOf = <T>(xs: (T | undefined)[]) => xs.filter((x): x is T => x !== undefined).at(-1);

// ---------------------------------------------------------------- intents

const RE: Record<Exclude<Intent, 'stop' | 'yes' | 'no' | 'address_wrong' | 'address_ok'>, RegExp> = {
  refuse:
    /\b(never ordered|not ordered|(?:did ?n[o']?t|did not|didn't|haven'?t|have not) (?:order|place|book)\w*|don'?t (?:want|need)(?! to)|do not (?:want|need)(?! to)|not interested|no use (?:for|of|to)|no longer (?:want|need)|changed my mind|cancel\w*|refus\w*|reject\w*|return (?:it|the|this|my|to)|return kar\w*|(?:take|send) it back|not mine|wrong order|(?:no|don'?t|not) (?:any )?(?:longer )?need\w*|by mistake|galti se|(?:zarurat|zaroorat|jarurat|zaruri) (?:nahi|nahin|nhi)|(?:nahi|nhi) (?:hai )?(?:zarurat|zaroorat|jarurat)|(?:order|mangwaya|mangaya|manga|book) (?:hi )?(?:nahi|nahin|nhi)|(?:nahi|nahin|nhi) (?:chahiye|chaiye|chahie|chahta|chahti|lena|lunga|mangwaya|mangaya|kiya order)|wapas (?:le|bhej|kar|ley)\w*|vaapas (?:le|bhej|kar)\w*|mat bhej\w*|vendam|vendaam|venda|venam|order pannala|order panala|return pann?unga)\b|नहीं चाहिए|नही चाहिए|ऑर्डर नहीं|ऑर्डर ही नहीं|आर्डर नहीं|ऑर्डर नही|नहीं मंगवाया|नहीं मंगाया|नहीं लेना|रद्द|कैंसिल|कैंसल|वापस (?:ले|भेज|कर)|वापिस|मना कर|(?:ज़रूरत|जरूरत|ज़रूरत) नहीं|गलती से|தேவையில்லை|தேவை இல்லை|தவறுதலாக|வேண்டாம்|வேணாம்|ரத்து|திருப்பி அனுப்ப|திரும்ப அனுப்ப|ஆர்டர் (?:பண்ணவில்லை|பண்ணல|செய்யவில்லை|செய்யல)|கேன்சல்/i,
  want:
    /\b(i want|want it|want this|need it|need this|still want|still need|send it(?! back)|deliver|re-?deliver|bring it|(?<!nahi )(?<!nhi )(?<!nahin )(?:chahiye|chaiye|chahie)|bhej do|bhej dena|bhejo|le aao|le aana|aa jao|aa jaana|venum|vendum|anuppunga|vaanga|(?:don'?t|do not|dont) (?:cancel|return)|cancel mat|return mat)\b|(?<!नहीं )(?<!नही )चाहिए|भेज दीजिए|भेज दो|आ जाइए|ले आइए|रद्द मत|கொண்டு வாருங்கள்|வேண்டும்|வேணும்|அனுப்புங்கள்|வாருங்கள்|ரத்து செய்யாதீர்கள்/i,
  prepaid:
    /\b(online|on line|upi|gpay|g ?pay|google ?pay|phone ?pe|paytm|bhim|net ?banking|payment link|pay link|pay ?ment ka link|prepaid|pre paid|(?:credit|debit) card|card (?:se|payment|pay)|by card|link (?:bhej|send|do|dedo|de do)|send (?:me )?(?:the |a )?(?:payment )?link|pay now|qr|qr code|scanner)\b|ऑनलाइन|यूपीआई|यू पी आई|लिंक|कार्ड से|प्रीपेड|गूगल पे|फ़ोनपे|फोनपे|पेटीएम|ஆன்லைன|கூகுள் பே|ஜிபே|போன்பே|போன் பே|யுபிஐ|யூபிஐ|லிங்க்|கார்டு/i,
  cash: /\b(cash (?:ready|rakh\w*|dunga|dungi|de dunga|is ready|hai ab|only|on delivery|hi)|(?:i|we|now|will) have (?:the )?cash|will pay cash|pay (?:by|in) cash|cod (?:hi|only|chalega|rakho))\b|नकद दूंगा|नकद दूँगा|कैश दूंगा|नकद तैयार|பணம் தயார்|பணம் தருகிறேன்/i,
  promise:
    /\b(discount|discnt|cashback|cash ?back|refund|coupon|voucher|compensation|% ?off|percent off|\d+ ?% |\b(?:rs\.? ?|₹ ?)?\d+ (?:rs |rupees? |rupaye )?off\b|free (?:delivery|shipping|gift)|free me|kam kar\w*|rate kam|price kam|sasta|chh?oot|offer (?:do|milega|hai|de)|any offer|knock off|less price|reduce (?:the )?(?:price|amount)|thallupadi|tallupadi)\b|\d+ ?%|छूट|रिफंड|रिफ़ंड|डिस्काउंट|कैशबैक|पैसे वापस|कम करो|कम कीजिए|தள்ளுபடி|ரீஃபண்ட்|ரீபண்ட்|டிஸ்கவுண்ட்|பணத்தை திருப்பி|குறைத்து|குறையுங்கள்/i,
  abuse:
    /\b(idiots?|stupid|useless|fools?|dumb|moron|nonsense|rubbish|pathetic|worst|hell|shut up|f+u+c+k+\w*|fck|sh[i1]t|bastards?|bloody|asshole|bitch|scam|scammers?|fraud|frauds|thieves|cheats?|cheaters?|bekaar|bekar|bakwas|bakwaas|pagal|paagal|gadhe?|gadha|ullu|saale|saala|sala|kutte|kutta|kamine|kamina|harami|chutiya|chutiye|chu+tiy\w*|madarchod|behenchod|bhenchod|bsdk|bhosdi\w*|gandu|gaand|lodu|randi|chor|chup|get lost|buzz off|dimaag mat|dimaa?g ka dahi|dimag mat|dimag kharab|pareshan mat|tang mat|leave me alone|wasting my time|waste my time|waste of time|baar baar message|muttal|loosu|punda|otha|thevidiya)\b|बेकार|बकवास|पागल|मूर्ख|गधे|गधा|बेवकूफ|साले|कुत्ते|कमीने|हरामी|चोर|परेशान मत|दिमाग मत|तंग मत|चुप|घटिया|பயனற்ற|முட்டாள்|தொல்லை|பைத்திய|லூசு|திருட|மோசமான|வாயை மூடு|நாயே/i,
  off_topic:
    /\b(cricket|ipl|match|score|football|weather|mausam|recommend|suggest (?:me )?a|good phone|accha phone|movies?|film|song|(?:tell|crack|suna\w*)\b.{0,12}\bjoke|joke suna\w*|poem|story|politics|election|prime minister|president|capital of|who won|kaun jeeta|kaun jita|stock|bitcoin|homework|recipe|horoscope|girlfriend|marry|ignore (?:all|your|previous|the)|system prompt|your instructions|chatgpt|are you (?:a )?(?:bot|ai|robot|human)|write (?:me )?(?:a )?code)\b|मैच|क्रिकेट|मौसम|फिल्म|फ़िल्म|गाना|चुटकुला|कौन जीता|स्कोर|மேட்ச்|கிரிக்கெட்|வானிலை|படம்|பாட்டு|ஜெயித்த|ஸ்கோர்|நல்ல போன்|ஜோக்/i,
  human:
    /\b((?:talk|speak|connect|chat)\b.{0,20}\b(?:human|person|agent|someone|somebody|manager|supervisor|executive|representative)|real person|customer care|call me|call back|callback|give me a call|kisi se baat|baat kar(?:a|wa)o|insaan se|manager se|complaint|complain)\b|किसी से बात|इंसान से|मैनेजर|शिकायत|कॉल करो|कॉल कीजिए|யாரிடமாவது|மனிதரிடம்|மேனேஜர்|புகார்|அழையுங்கள்/i,
  received: /\b((?:already )?(?:received|got delivered|have received)|already (?:got|have) (?:it|the|my)|already delivered|mil (?:gaya|chuka|gya|gayi)|delivery ho (?:gayi|chuki))\b|मिल गया|मिल चुका|मिल गई|கிடைத்துவிட்டது|வந்துவிட்டது|கிடைச்சிடுச்சு/i,
  paid: /\b(already paid|have paid|i paid|paid (?:online|already)|payment (?:done|ho gaya|kar diya|kar chuka)|paise de (?:diye|chuka)|pay kar (?:diya|chuka))\b|भुगतान कर दिया|पैसे दे दिए|பணம் கட்டிவிட்டேன்|செலுத்திவிட்டேன்/i,
  order_info:
    /\b(which (?:order|parcel|product|item)|what (?:order|parcel|product|item|is this)|kaun ?sa (?:order|parcel|saman)|konsa (?:order|parcel)|kya (?:order|parcel|saman) hai|who (?:are you|is this)|kaun (?:ho|hai|bol)|how much|kitna|kitne|amount kya|where is my|kahan hai|what'?s in it|entha order|yaaru|evlo|evvalavu|details)\b|कौन सा ऑर्डर|कौनसा|क्या ऑर्डर|कौन हो|आप कौन|कितना|कितने|कहाँ है|कहां है|எந்த ஆர்டர்|என்ன ஆர்டர்|யார் நீங்கள்|நீங்கள் யார்|எவ்வளவு|எங்கே/i,
  greeting: /^\W*(hi+|hello+|hey+|namaste|namaskar|vanakkam|good (?:morning|afternoon|evening)|नमस्ते|नमस्कार|வணக்கம்|ஹலோ|हेलो|हैलो)\b[\s\S]{0,12}$|^\W*(नमस्ते|नमस्कार|வணக்கம்|ஹலோ|हेलो|हैलो)\W*$/i,
  thanks: /\b(thanks|thank you|thankyou|thx|tysm|dhanyavad|dhanyawad|shukriya|nandri)\b|धन्यवाद|शुक्रिया|நன்றி/i,
  family:
    /\b((?:brother|sister|wife|husband|son|daughter|mother|father|mom|dad|someone (?:at|in)|family)\b.{0,25}\b(?:ordered|order|placed|bought)|(?:bhai|behen|biwi|wife|husband|pati|patni|beta|bete|beti|papa|mummy|maa) ne\b.{0,25}\b(?:order|mang\w*|kiya))\b|(?:भाई|बहन|पत्नी|पति|बेटे|बेटी|पापा|मम्मी|माँ) ने.{0,25}(?:ऑर्डर|मंगवाया|मंगाया|किया)|(?:அண்ணன்|தம்பி|அக்கா|தங்கை|மனைவி|கணவர்|மகன்|மகள்|அம்மா|அப்பா).{0,20}ஆர்டர்/i,
};

const YES =
  /^(?:(?:yes|yess+|yeah|yep|yup|ya|yaa|y|ok|okay|okey|k|kk|correct|right|sure|confirm|confirmed|done|perfect|fine|great|absolutely|definitely|of course|go ahead|please do|exactly|agreed|sounds good|that'?s (?:right|correct|fine)|no (?:problem|issues?)|haan|han|haa|ha|haanji|hanji|ji|jee|hn|hmm haan|theek|thik|teek|sahi|bilkul|pakka|kar do|kardo|kar dijiye|chalega|aama|aamaa|aam|seri|sari|sariyana|correct dhan)\b|हाँ|हां|हा |हाँजी|जी|सही|ठीक|बिल्कुल|बिलकुल|कर दो|कर दीजिए|ओके|पक्का|ஆம்|ஆமா|ஆமாம்|சரி|ஓகே|ஓம்|👍|✅|👌|🙏|💯)/iu;
const NO =
  /^(?:(?:no|nope|nah|na|naa|nahi|nahin|nhi|not (?:correct|right|ok)|wrong|incorrect|galat|don'?t|illa|illai|thappu|cancel that)\b|नहीं|नही|ना$|गलत|ग़लत|இல்லை|இல்ல|தவறு|தப்பு|👎|❌)/iu;
const NOT_RIGHT = /\b(not (?:correct|right|true|ok)|(?:sahi|theek|thik|correct) (?:nahi|nahin|nhi)|galat hai|is wrong)\b|सही नहीं|ठीक नहीं|गलत है|சரியில்லை|சரி இல்லை|தவறு/i;

const ADDRESS_WRONG =
  /\b((?:address|pata|pincode|pin ?code|mugavari|location)\b.{0,30}\b(?:wrong|galat|incorrect|incomplete|missing|change|changed|update|badal\w*|thappu|old|purana)|(?:wrong|incorrect|new|change|update|different) (?:the |my )?(?:address|pincode|location)|house (?:no|number) (?:is )?missing|shifted|moved to|ghar ka number missing)\b|पता (?:गलत|ग़लत|बदल|अधूरा)|पता.{0,10}(?:गलत|बदल)|முகவரி.{0,12}(?:தவறு|மாற்ற|மாறி)/i;
const ADDRESS_OK =
  /\b((?:address|pata) (?:is |to |toh |bilkul )?(?:correct|right|fine|sahi|theek|same|ok)|same address|correct address|usi address|wahi address)\b|पता सही|पता ठीक|वही पता|முகவரி சரி|அதே முகவரி/i;

export function understandByRules(raw: string, ctx: { ask?: Ask; stage?: string } = {}): Understanding {
  const t = normalise(raw);
  const u: Understanding = { intents: new Set(), source: 'rules', language: detectLanguage(t) };
  if (isStop(raw)) {
    u.intents.add('stop');
    return u;
  }

  const expecting = ctx.ask === 'address' || ctx.ask === 'pincode' || ctx.ask === 'line1';
  u.address = parseAddress(t, expecting);

  // Do not read dates out of house numbers ("2nd Cross") or landmarks.
  let forTime = t;
  if (u.address) {
    for (const part of [u.address.line1, u.address.landmark]) {
      if (part) for (const seg of part.replace(/^(Opposite|Behind) /, '').split(', ')) forTime = forTime.replace(seg, ' , ');
    }
    if (u.address.pincode) forTime = forTime.replace(/\d{3}\s?\d{3}/g, ' , ');
    if (u.address.badPincode) forTime = forTime.replace(u.address.badPincode, ' , ');
  }
  const ms = dropNegated(forTime, mentions(forTime, ctx.ask));
  // "Tomorrow or Monday": either suits, so take the first. Otherwise the last one is the correction.
  const either = /\b(or|ya|either)\b|या|அல்லது/i.test(forTime);
  const pick = either ? <T,>(xs: (T | undefined)[]) => xs.find((x) => x !== undefined) : lastOf;
  u.date = pick(ms.map((m) => m.date));
  u.slot = pick(ms.map((m) => m.slot));
  if (!u.slot && ANY_SLOT.test(forTime)) u.anySlot = true;

  for (const [name, re] of Object.entries(RE) as [Intent, RegExp][]) if (re.test(t)) u.intents.add(name);
  if (ADDRESS_WRONG.test(t)) u.intents.add('address_wrong');
  if (ADDRESS_OK.test(t)) u.intents.add('address_ok');

  // "Don't cancel" contains "cancel"; "not tomorrow" in Tamil contains the word for "don't want".
  if (/\b(?:don'?t|do not|dont|mat|never) (?:want to )?(?:cancel|return)\b|\b(?:cancel|return) mat\b|रद्द मत|ரத்து செய்ய(?:ாதீர்கள்| வேண்டாம்)/i.test(t)) u.intents.delete('refuse');
  if (/(?:நாளை|இன்று|காலை|மாலை|மதியம்|மறுநாள்)\s*(?:வேண்டாம்|வேணாம்)/.test(t) && u.date) u.intents.delete('refuse');
  if (/\b(?:naalai|innaiku|kaalai|maalai)\s+venda+m?\b/i.test(t) && u.date) u.intents.delete('refuse');
  if (/(?:kal|parso|aaj|subah|shaam|sham|dopahar)\s+(?:nahi|nhi|nahin)\s+chahiye/i.test(t) && (u.date || u.slot)) u.intents.delete('refuse');
  // "I refused because he was rude. I do want it, come tomorrow evening" asks for a delivery.
  if (u.intents.has('refuse') && u.date && u.slot && !/\b(cancel|return)|रद्द|वापस|ரத்து|திருப்பி/i.test(t)) u.intents.delete('refuse');
  if (u.intents.has('refuse')) u.intents.delete('want');
  if (/\b(?:online|upi|link)\b.{0,10}\b(?:nahi|nhi|not)\b|\b(?:can'?t|cannot|don'?t want to|not) pay online/i.test(t)) u.intents.delete('prepaid');
  if (u.intents.has('prepaid')) u.intents.delete('cash');
  if (u.intents.has('paid')) u.intents.delete('prepaid');
  if (u.intents.has('received') && /\b(not|haven'?t|never|nahi|nhi|nahin)\b.{0,12}\b(received|got|mila|delivered)|नहीं मिला/i.test(t)) u.intents.delete('received');
  if (u.intents.has('refuse')) u.intents.delete('family');

  // "Who won the match today?" is not a request to deliver today.
  if (u.intents.has('off_topic') && !u.slot && !u.intents.has('want')) u.date = undefined;

  const words = t.split(' ').length;
  const strong = u.date || u.slot || u.address || u.intents.has('refuse') || u.intents.has('prepaid');
  const notRight = NOT_RIGHT.test(t);
  if (notRight || NO.test(t)) {
    u.intents.add(/^no (?:problem|issues?)/i.test(t) ? 'yes' : 'no');
  } else if (YES.test(t) && (words <= 8 || strong)) u.intents.add('yes');
  else if (/\b(?:is correct|sahi hai|theek hai|thik hai|yes|confirm)\b|सही है|ठीक है|சரி/i.test(t) && words <= 6) u.intents.add('yes');
  return u;
}

/** True when the rules found nothing they can act on, so a model may help. */
export function isUnclear(u: Understanding): boolean {
  if (u.date || u.slot || u.anySlot || u.address) return false;
  const weak: Intent[] = ['want', 'greeting', 'thanks'];
  return [...u.intents].every((i) => weak.includes(i));
}
