import type { AddressParts } from './types.js';

export const CITIES: Record<string, string> = {
  mumbai: 'Mumbai', bombay: 'Mumbai', मुंबई: 'Mumbai', மும்பை: 'Mumbai',
  delhi: 'Delhi', 'new delhi': 'Delhi', दिल्ली: 'Delhi', டெல்லி: 'Delhi',
  bengaluru: 'Bengaluru', bangalore: 'Bengaluru', बेंगलुरु: 'Bengaluru', பெங்களூர்: 'Bengaluru', பெங்களூரு: 'Bengaluru',
  chennai: 'Chennai', चेन्नई: 'Chennai', சென்னை: 'Chennai',
  coimbatore: 'Coimbatore', kovai: 'Coimbatore', கோயம்புத்தூர்: 'Coimbatore', கோவை: 'Coimbatore',
  hyderabad: 'Hyderabad', हैदराबाद: 'Hyderabad', pune: 'Pune', पुणे: 'Pune',
  lucknow: 'Lucknow', लखनऊ: 'Lucknow', patna: 'Patna', पटना: 'Patna', jaipur: 'Jaipur', जयपुर: 'Jaipur',
};
const PIN_CITY: Record<string, string> = {
  '110': 'Delhi', '226': 'Lucknow', '302': 'Jaipur', '400': 'Mumbai', '411': 'Pune',
  '500': 'Hyderabad', '560': 'Bengaluru', '600': 'Chennai', '641': 'Coimbatore', '800': 'Patna',
};
export const cityForPincode = (pin: string): string | undefined => PIN_CITY[pin.slice(0, 3)];

const PLACE_WORD =
  /\b(flat|flt|house|hno|h\.?\s?no|door|plot|sector|sec|nagar|colony|road|rd|street|st|lane|cross|(?:main|cross) road|\d+(?:st|nd|rd|th) main|apartments?|apts?|society|soc|floor|block|phase|layout|gali|galli|mohalla|chowk|enclave|extension|vihar|residency|tower|towers|building|bldg|villa|park|puram|salai|theru|marg|chawl|wadi|bazaar|bazar|ghar no|makan)\b/i;
const PLACE_WORD_INDIC = /(मकान|गली|सड़क|रोड|नगर|फ्लैट|कॉलोनी|सेक्टर|मोहल्ला|प्लॉट|घर नं|வீட்டு எண்|தெரு|நகர்|சாலை|பிளாட்|பிளாட்|கதவு எண்|குடியிருப்பு)/;
const COMPLAINT = /(wrong|missing|incomplete|incorrect|galat|गलत|ग़लत|नहीं|missing tha|தவறு|தவறாக|விடுபட்ட)/i;

const PIN_LABEL = '(?:pin\\s?code|pincode|pin|zip(?:\\s?code)?|पिन\\s?कोड|पिनकोड|पिन|பின்\\s?கோடு|பின்கோடு|பின்)';
const PIN_LABELLED = new RegExp(`${PIN_LABEL}[^\\d]{0,14}(\\d[\\d ]{1,8}\\d)(?!\\d)`, 'i');
const LANDMARK_BEFORE = /(?:\blandmark\b|लैंडमार्क|லேண்ட்மார்க்|அடையாளம்)\s*(?:is|hai|है|:|-)?\s*([^,.;।\n]+)/i;
const LANDMARK_NEAR = /\b(near to|near by|near|nearby|next to|close to|beside|opposite to|opposite|opp\.?|behind|in front of)\s+([^,.;।\n]+)/i;
const LANDMARK_AFTER =
  /([^,.;:।\n]+?)\s*(ke (?:paas|pass|pas|samne|saamne|peeche|piche|bagal(?: mein| me)?)|के (?:पास|सामने|पीछे|बगल(?: में)?)|அருகில்|அருகே|பக்கத்தில்|எதிரில்|எதிரே|பின்னால்)/i;
const NO_LANDMARK = /\b(no landmark|landmark nahi|koi landmark nahi|no any landmark)\b|कोई लैंडमार्क नहीं|லேண்ட்மார்க் இல்லை/i;

const LEAD_IN =
  /^.*?(?:\b(?:it is|it's|its|address is|address hai|address:|pata hai|deliver (?:it )?(?:to|at)|send (?:it )?to|bring (?:it )?to|i (?:live|stay) (?:at|in)|change (?:it )?to|update (?:it )?to|make it|actually|sorry|sahi hai|correct is|use|yes|haan|new one is)\b|पता है|सही है|முகவரி:)[\s,:-]*/i;
const LABEL_IN = /^\s*(?:(?:my|the|new|correct|full|complete|right|sahi|naya|mera|poora|pura|मेरा|सही|नया|पूरा|என்|சரியான|புதிய|முழு)\s+)*(?:address|pata|पता|முகவரி)\s*(?:is|hai|है|:|-)?\s*/i;
const TAIL = /[\s,.-]*(?:\b(?:hai|please|pls|plz|thanks|thank you|only|bhaiya|and|aur|par|pe|se|call|phone|mobile|contact|number is)\b|है|और|ஆகும்)?[\s,.।-]*$/i;
const TIME_ONLY =
  /\b(tomorrow|today|\d+ ?ish|(?:mon|tues|wednes|thurs|fri|satur|sun)day|day after|morning|afternoon|evening|deliver|kal|parso|aaj|subah|dopahar|shaam|sham|bhej|come|days?|din|baje|bje|am|pm|o'?clock|hours?|ghante|minutes?|mins?|rs|rupees?|rupaye|\d+(?:st|nd|rd|th)|\d+ ko)\b|[₹%]|बजे|दिन|रुपये|मणி|कल|परसों|आज|सुबह|दोपहर|शाम|நாளை|இன்று|காலை|மதியம்|மாலை/i;

const clean = (s: string) => {
  let out = s.trim();
  for (let i = 0; i < 3; i++) out = out.replace(TAIL, '').trim();
  return out.replace(/^[\s,:;.-]+/, '').replace(/\s+/g, ' ').trim();
};

/** Drops phone numbers, and where the customer was at the time ("I was at the gym"), which is not where to deliver. */
const stripNoise = (t: string) =>
  t.replace(/(?:\+?91[\s-]?|\b0)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, ' ').replace(/\b(?:was|were) (?:at|in) (?:the |my |a )?[a-z]+(?= when\b| and\b| so\b| then\b|\s*[.,!]|\s*$)/gi, ' ');

/** Conservative on purpose: anything that might be an address stays on our server. */
export function looksLikeAddress(text: string): boolean {
  const t = stripNoise(text);
  return (
    /\d{3}\s?\d{3}\b/.test(t) || PIN_LABELLED.test(t) || PLACE_WORD.test(t) || PLACE_WORD_INDIC.test(t) ||
    LANDMARK_BEFORE.test(t) || LANDMARK_NEAR.test(t) || LANDMARK_AFTER.test(t) || t.split(/[,.]/).slice(0, -1).some((x) => /\d/.test(x) && !TIME_ONLY.test(x))
  );
}

/**
 * Reads house, landmark and pincode out of free text in any of the four languages.
 * `expecting` is true when our last question asked for an address part.
 */
export function parseAddress(text: string, expecting = false): AddressParts | undefined {
  let t = stripNoise(text).replace(/\bh\.?\s?no\b\.?/gi, 'H No').replace(/\b(h\.?\s?no|no|st|rd|opp|apt|flt)\./gi, '$1').normalize('NFC');
  t = t.replace(/^\s*(?:no|nope|nahi|nhi|नहीं|இல்லை)\s*[,.]\s*/i, '');
  t = t.replace(/^.*?\b(?:correct|right|actual|new|real) one is\b:?\s*/i, '');
  const out: AddressParts = {};
  if (NO_LANDMARK.test(t)) {
    out.noLandmark = true;
    t = t.replace(NO_LANDMARK, ' ');
  }

  // Pincode. The last valid one wins, because corrections come last ("not 560001, 560038").
  const six = [...t.matchAll(/(?<![\d-])(\d{3})\s?(\d{3})(?![\d])/g)];
  const labelled = t.match(PIN_LABELLED);
  if (six.length) {
    const m = six.at(-1)!;
    out.pincode = m[1]! + m[2]!;
    for (const x of six) t = t.replace(x[0], ' ');
  } else if (labelled) {
    out.badPincode = labelled[1]!.replace(/\s/g, '');
    t = t.replace(labelled[0], ' ');
  } else {
    // Bare "40002" at the end of an address, or alone when we asked for a pincode.
    const bare = t.match(/(?:^|[,\s])(\d{4,5}|\d{7,8})\s*(?:hai|है)?[\s.।]*$/i);
    if (bare && (expecting || PLACE_WORD.test(t) || /,/.test(t))) {
      out.badPincode = bare[1]!;
      t = t.slice(0, bare.index) + ' ';
    }
  }
  t = t.replace(new RegExp(`${PIN_LABEL}\\s*(?:is|hai|है|:|-)?`, 'gi'), ' ');

  // Landmark.
  const lb = t.match(LANDMARK_BEFORE);
  const near = t.match(LANDMARK_NEAR);
  const after = t.match(LANDMARK_AFTER);
  if (lb) {
    out.landmark = clean(lb[1]!.replace(/^\s*(near|opposite|behind)\s+/i, ''));
    t = t.replace(lb[0], ' ');
  } else if (after) {
    let name = after[1]!;
    if (!/[,:.।]/.test(t.slice(0, after.index)) && LABEL_IN.test(name)) name = name.replace(LABEL_IN, '');
    out.landmark = clean(name);
    t = t.replace(after[0], ' ');
  } else if (near) {
    const word = near[1]!.toLowerCase();
    const rel = word.startsWith('opp') ? 'Opposite ' : word === 'behind' ? 'Behind ' : '';
    out.landmark = rel + clean(near[2]!);
    t = t.replace(near[0], ' ');
  }
  if (out.landmark && /^(my|the|mera|mere|घर|मेरे)?\s*(house|home|ghar|place)?$/i.test(out.landmark)) delete out.landmark;

  // City.
  for (const [name, city] of Object.entries(CITIES)) {
    const re = /^[a-z ]+$/.test(name) ? new RegExp(`(?:^|[,\\s])${name}(?=$|[,\\s.])`, 'i') : new RegExp(name);
    if (re.test(t)) {
      out.city = city;
      t = t.replace(re, ',');
      break;
    }
  }

  // House and street: the sentence that carries a number, without the words around it.
  const parts = t.split(/[.।!?\n;]|:\s/).map((s) => s.trim()).filter(Boolean);
  const place = (s: string) => PLACE_WORD.test(s) || PLACE_WORD_INDIC.test(s);
  const numbered = (s: string) => s.split(',').some((x) => /\d/.test(x) && !TIME_ONLY.test(x));
  let best =
    parts.filter((s) => /\d/.test(s) && (place(s) || (/,/.test(s) && numbered(s)))).at(-1) ??
    parts.filter((s) => place(s) && !COMPLAINT.test(s)).at(-1) ??
    (expecting ? parts.filter((s) => /\d/.test(s) && !TIME_ONLY.test(s)).at(-1) : undefined);
  if (best) {
    best = best.replace(LEAD_IN, '').replace(LABEL_IN, '');
    const segs = best
      .split(',')
      .map(clean)
      .filter((s) => s && !(TIME_ONLY.test(s) && !place(s)) && !(COMPLAINT.test(s) && !/\d/.test(s)));
    const line = clean(segs.join(', '));
    if (line.length >= 2 && /[\p{L}\d]/u.test(line)) out.line1 = line;
  }
  return Object.keys(out).length ? out : undefined;
}

/** "House 12" alone becomes "House 12, Civil Lines" by borrowing the street already on file. */
export function completeLine1(line1: string, existing?: string): string {
  const hasStreet = line1.includes(',') || line1.trim().split(/\s+/).length > 4 || !/\d/.test(line1);
  if (hasStreet || !existing) return line1;
  const street = existing.replace(/^[^,]*\d[^,]*,\s*/, '').trim();
  return street && !line1.toLowerCase().includes(street.toLowerCase()) ? `${line1}, ${street}` : line1;
}
