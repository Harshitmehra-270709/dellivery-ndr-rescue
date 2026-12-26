import type { Address, Slot } from '../tms/types.js';
import { daysFromToday, weekday, type DateNote } from './dates.js';
import type { Lang, Proposal } from './types.js';

/**
 * Every word a customer can receive is in this file. The model never writes replies,
 * so it cannot promise a refund, a discount or a slot.
 */

const DAYS: Record<Lang, string[]> = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  hinglish: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  hi: ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'],
  ta: ['ஞாயிறு', 'திங்கள்', 'செவ்வாய்', 'புதன்', 'வியாழன்', 'வெள்ளி', 'சனி'],
};
const MONTH_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS: Record<Lang, string[]> = {
  en: MONTH_EN,
  hinglish: MONTH_EN,
  hi: ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'],
  ta: ['ஜனவரி', 'பிப்ரவரி', 'மார்ச்', 'ஏப்ரல்', 'மே', 'ஜூன்', 'ஜூலை', 'ஆகஸ்ட்', 'செப்டம்பர்', 'அக்டோபர்', 'நவம்பர்', 'டிசம்பர்'],
};
const RELATIVE: Record<Lang, string[]> = {
  en: ['today', 'tomorrow', 'day after tomorrow'],
  hinglish: ['aaj', 'kal', 'parso'],
  hi: ['आज', 'कल', 'परसों'],
  ta: ['இன்று', 'நாளை', 'நாளை மறுநாள்'],
};
const SLOT: Record<Lang, Record<Slot, string>> = {
  en: { morning: 'morning', afternoon: 'afternoon', evening: 'evening' },
  hinglish: { morning: 'subah', afternoon: 'dopahar', evening: 'shaam' },
  hi: { morning: 'सुबह', afternoon: 'दोपहर', evening: 'शाम' },
  ta: { morning: 'காலை', afternoon: 'மதியம்', evening: 'மாலை' },
};

export function day(lang: Lang, iso: string, now: Date) {
  const rel = RELATIVE[lang][daysFromToday(iso, now)];
  const [, m, d] = iso.split('-').map(Number) as [number, number, number];
  const full = `${DAYS[lang][weekday(iso)]}, ${d} ${MONTHS[lang][m - 1]}`;
  return rel ? `${rel} (${full})` : full;
}
export const when = (lang: Lang, r: { date: string; slot: Slot }, now: Date) => `${day(lang, r.date, now)}, ${SLOT[lang][r.slot]}`;
export const addressText = (a: Address, lang: Lang) => {
  const near = !a.landmark ? '' : /^(Opposite|Behind) /.test(a.landmark) ? `, ${a.landmark}` : { en: `, near ${a.landmark}`, hinglish: `, ${a.landmark} ke paas`, hi: `, ${a.landmark} के पास`, ta: `, ${a.landmark} அருகில்` }[lang];
  return `${a.line1}${near}, ${a.city ? `${a.city} ` : ''}${a.pincode}`;
};

export interface Facts {
  name?: string;
  brand: string;
  item: string;
  amount?: number;
  formal?: boolean;
}

type T = Record<Lang, string>;
const pick = (lang: Lang, t: T) => t[lang];

function hello(l: Lang, f: Facts) {
  const n = f.name ? ` ${f.name}` : '';
  return f.formal
    ? pick(l, { en: `Dear${n || ' customer'},`, hinglish: `Namaste${n},`, hi: `नमस्ते${n},`, ta: `வணக்கம்${n},` })
    : pick(l, { en: `Hi${n} 👋`, hinglish: `Hi${n} 👋`, hi: `नमस्ते${n} 👋`, ta: `வணக்கம்${n} 👋` });
}
const stopLine = (l: Lang) =>
  pick(l, {
    en: 'Reply STOP to stop these messages.',
    hinglish: 'Messages band karne ke liye STOP likhein.',
    hi: 'संदेश बंद करने के लिए STOP लिखें।',
    ta: 'செய்திகளை நிறுத்த STOP என்று அனுப்புங்கள்.',
  });

export function opening(l: Lang, reason: string, f: Facts): string {
  const intro = pick(l, {
    en: `${hello(l, f)} This is Dellivery, about your ${f.brand} order (${f.item}).`,
    hinglish: `${hello(l, f)} Main Dellivery se, aapke ${f.brand} order (${f.item}) ke baare mein.`,
    hi: `${hello(l, f)} मैं Dellivery से, आपके ${f.brand} ऑर्डर (${f.item}) के बारे में।`,
    ta: `${hello(l, f)} Dellivery-இலிருந்து, உங்கள் ${f.brand} ஆர்டர் (${f.item}) பற்றி.`,
  });
  const body: Record<string, T> = {
    CUSTOMER_NOT_REACHABLE: {
      en: 'We tried to deliver it but could not reach you. Would you still like it? If yes, which day and time suits you: morning, afternoon or evening?',
      hinglish: 'Hum delivery ke liye aaye the par aapse baat nahi ho payi. Kya aapko order chahiye? Agar haan, toh kaunsa din aur time theek rahega: subah, dopahar ya shaam?',
      hi: 'हम डिलीवरी के लिए आए थे, पर आपसे संपर्क नहीं हो पाया। क्या आपको ऑर्डर चाहिए? अगर हाँ, तो कौन सा दिन और समय ठीक रहेगा: सुबह, दोपहर या शाम?',
      ta: 'டெலிவரி செய்ய வந்தோம், ஆனால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை. ஆர்டர் வேண்டுமா? வேண்டும் என்றால் எந்த நாள், எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?',
    },
    FUTURE_DELIVERY_REQUESTED: {
      en: 'You asked us to deliver it later. Which day and time suits you: morning, afternoon or evening? We can come within the next 3 days, except Sunday.',
      hinglish: 'Aapne baad mein delivery ke liye kaha tha. Kaunsa din aur time theek rahega: subah, dopahar ya shaam? Hum agle 3 din mein aa sakte hain, Sunday chhodkar.',
      hi: 'आपने बाद में डिलीवरी के लिए कहा था। कौन सा दिन और समय ठीक रहेगा: सुबह, दोपहर या शाम? हम अगले 3 दिनों में आ सकते हैं, रविवार को छोड़कर।',
      ta: 'பிறகு டெலிவரி செய்யச் சொன்னீர்கள். எந்த நாள், எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை? ஞாயிறு தவிர அடுத்த 3 நாட்களுக்குள் வரலாம்.',
    },
    ADDRESS_ISSUE: {
      en: 'We could not find your address. Please send the house number and street, a nearby landmark and the 6-digit pincode.',
      hinglish: 'Humein aapka address nahi mila. Please house number aur street, paas ka landmark aur 6-digit pincode bhejiye.',
      hi: 'हमें आपका पता नहीं मिला। कृपया मकान नंबर और गली, पास का लैंडमार्क और 6 अंकों का पिनकोड भेजिए।',
      ta: 'உங்கள் முகவரியைக் கண்டுபிடிக்க முடியவில்லை. வீட்டு எண், தெரு, அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடு அனுப்புங்கள்.',
    },
    COD_NOT_READY: {
      en: 'The courier noted that cash was not ready. Would you like to pay online instead? Or tell me a day when cash will be ready.',
      hinglish: 'Courier ne bataya ki cash ready nahi tha. Kya aap online pay karna chahenge? Ya woh din bataiye jab cash ready ho.',
      hi: 'कूरियर ने बताया कि नकद तैयार नहीं था। क्या आप ऑनलाइन भुगतान करना चाहेंगे? या वह दिन बताइए जब नकद तैयार हो।',
      ta: 'பணம் தயாராக இல்லை என்று கூரியர் தெரிவித்தார். ஆன்லைனில் செலுத்த விரும்புகிறீர்களா? அல்லது பணம் தயாராக இருக்கும் நாளைச் சொல்லுங்கள்.',
    },
    CUSTOMER_REFUSED: {
      en: 'The courier noted that the parcel was not accepted. Should we deliver it again, or return it to the seller?',
      hinglish: 'Courier ne bataya ki parcel accept nahi hua. Hum dobara deliver karein, ya seller ko return kar dein?',
      hi: 'कूरियर ने बताया कि पार्सल स्वीकार नहीं हुआ। क्या हम दोबारा डिलीवर करें, या विक्रेता को वापस भेज दें?',
      ta: 'பார்சல் ஏற்கப்படவில்லை என்று கூரியர் தெரிவித்தார். மீண்டும் டெலிவரி செய்யவா, அல்லது விற்பனையாளருக்குத் திருப்பி அனுப்பவா?',
    },
  };
  return `${intro}\n\n${pick(l, body[reason] ?? body.CUSTOMER_NOT_REACHABLE!)}\n\n${stopLine(l)}`;
}

const NOTE: Record<DateNote, T> = {
  sunday: {
    en: 'We do not deliver on Sundays, so the closest day is shown below.',
    hinglish: 'Sunday ko delivery nahi hoti, isliye sabse paas ka din neeche diya hai.',
    hi: 'रविवार को डिलीवरी नहीं होती, इसलिए सबसे नज़दीकी दिन नीचे दिया है।',
    ta: 'ஞாயிற்றுக்கிழமை டெலிவரி இல்லை, எனவே அருகிலுள்ள நாள் கீழே உள்ளது.',
  },
  too_far: {
    en: 'We can only book within the next 3 days, so this is the latest day available.',
    hinglish: 'Hum sirf agle 3 din ke andar book kar sakte hain, isliye yeh sabse aakhri din hai.',
    hi: 'हम केवल अगले 3 दिनों के अंदर बुक कर सकते हैं, इसलिए यह सबसे आख़िरी दिन है।',
    ta: 'அடுத்த 3 நாட்களுக்குள் மட்டுமே பதிவு செய்ய முடியும், எனவே இதுவே கடைசி நாள்.',
  },
  past: {
    en: 'That day has passed, so here is the next one we can do.',
    hinglish: 'Woh din nikal chuka hai, isliye agla din neeche diya hai.',
    hi: 'वह दिन निकल चुका है, इसलिए अगला दिन नीचे दिया है।',
    ta: 'அந்த நாள் கடந்துவிட்டது, எனவே அடுத்த நாள் கீழே உள்ளது.',
  },
  slot_passed: {
    en: 'That time has already passed, so here is the next one we can do.',
    hinglish: 'Woh time nikal chuka hai, isliye agla available time neeche diya hai.',
    hi: 'वह समय निकल चुका है, इसलिए अगला उपलब्ध समय नीचे दिया है।',
    ta: 'அந்த நேரம் கடந்துவிட்டது, எனவே அடுத்த நேரம் கீழே உள்ளது.',
  },
};
export const dateNote = (l: Lang, n: DateNote) => pick(l, NOTE[n]);

export function propose(l: Lang, p: Proposal, now: Date, cityMismatch?: { from: string; to: string }): string {
  if (p.rto)
    return pick(l, {
      en: 'Understood. I will cancel the delivery and return the parcel to the seller. If someone at home may have ordered it, please check with them first.\n\nShall I confirm the return? Reply YES or NO.',
      hinglish: 'Samajh gaya. Main delivery cancel karke parcel seller ko return kar dunga. Agar ghar mein kisi aur ne order kiya ho, toh ek baar pooch lijiye.\n\nKya main return confirm karun? YES ya NO likhein.',
      hi: 'समझ गया। मैं डिलीवरी रद्द करके पार्सल विक्रेता को वापस भेज दूँगा। अगर घर में किसी और ने ऑर्डर किया हो, तो एक बार पूछ लीजिए।\n\nक्या मैं वापसी पक्की कर दूँ? हाँ या नहीं लिखें।',
      ta: 'புரிந்தது. டெலிவரியை ரத்து செய்து பார்சலை விற்பனையாளருக்குத் திருப்பி அனுப்புகிறேன். வீட்டில் வேறு யாராவது ஆர்டர் செய்தார்களா என்று ஒருமுறை கேளுங்கள்.\n\nதிருப்பி அனுப்புவதை உறுதி செய்யவா? ஆம் அல்லது இல்லை என்று சொல்லுங்கள்.',
    });
  const lines: string[] = [];
  if (p.address) lines.push(`📍 ${pick(l, { en: 'New address', hinglish: 'Naya address', hi: 'नया पता', ta: 'புதிய முகவரி' })}: ${addressText(p.address, l)}`);
  if (p.prepaid)
    lines.push(
      `💳 ${pick(l, { en: 'Pay online instead of cash. You will get a payment link.', hinglish: 'Cash ki jagah online payment. Aapko payment link milega.', hi: 'नकद की जगह ऑनलाइन भुगतान। आपको पेमेंट लिंक मिलेगा।', ta: 'பணத்திற்குப் பதில் ஆன்லைன் கட்டணம். உங்களுக்கு பேமெண்ட் லிங்க் வரும்.' })}`,
    );
  if (p.reattempt) lines.push(`🚚 ${pick(l, { en: 'Delivery', hinglish: 'Delivery', hi: 'डिलीवरी', ta: 'டெலிவரி' })}: ${when(l, p.reattempt, now)}`);
  if (cityMismatch)
    lines.push(
      pick(l, {
        en: `ℹ️ This pincode is in ${cityMismatch.to}, and the order says ${cityMismatch.from}.`,
        hinglish: `ℹ️ Yeh pincode ${cityMismatch.to} ka hai, aur order mein ${cityMismatch.from} likha hai.`,
        hi: `ℹ️ यह पिनकोड ${cityMismatch.to} का है, और ऑर्डर में ${cityMismatch.from} लिखा है।`,
        ta: `ℹ️ இந்த பின்கோடு ${cityMismatch.to}-ஐச் சேர்ந்தது, ஆர்டரில் ${cityMismatch.from} உள்ளது.`,
      }),
    );
  if (p.address && !p.address.landmark)
    lines.push(
      pick(l, {
        en: 'You can also add a landmark to help the courier.',
        hinglish: 'Courier ki madad ke liye landmark bhi bata sakte hain.',
        hi: 'कूरियर की मदद के लिए लैंडमार्क भी बता सकते हैं।',
        ta: 'கூரியருக்கு உதவ ஒரு அடையாளமும் சொல்லலாம்.',
      }),
    );
  const head = pick(l, { en: 'Please check:', hinglish: 'Please check kijiye:', hi: 'कृपया जाँच लीजिए:', ta: 'தயவுசெய்து சரிபாருங்கள்:' });
  const tail = pick(l, {
    en: 'Is this correct? Reply YES, or tell me what to change.',
    hinglish: 'Kya yeh sahi hai? YES likhein, ya batayein kya badalna hai.',
    hi: 'क्या यह सही है? हाँ लिखें, या बताइए क्या बदलना है।',
    ta: 'இது சரியா? ஆம் என்று சொல்லுங்கள், அல்லது என்ன மாற்ற வேண்டும் என்று சொல்லுங்கள்.',
  });
  return `${head}\n${lines.join('\n')}\n\n${tail}`;
}

export function saved(l: Lang, p: Proposal, now: Date, paymentLink?: string | null): string {
  if (p.rto)
    return pick(l, {
      en: 'Done. The delivery is cancelled and the parcel will go back to the seller. Thank you for letting us know.',
      hinglish: 'Ho gaya. Delivery cancel ho gayi hai aur parcel seller ko wapas jaayega. Batane ke liye dhanyavaad.',
      hi: 'हो गया। डिलीवरी रद्द हो गई है और पार्सल विक्रेता को वापस जाएगा। बताने के लिए धन्यवाद।',
      ta: 'முடிந்தது. டெலிவரி ரத்து செய்யப்பட்டது, பார்சல் விற்பனையாளருக்குத் திரும்பும். தெரிவித்ததற்கு நன்றி.',
    });
  const out: string[] = [];
  if (p.address) out.push(pick(l, { en: '✅ Your address is updated.', hinglish: '✅ Aapka address update ho gaya.', hi: '✅ आपका पता अपडेट हो गया।', ta: '✅ உங்கள் முகவரி புதுப்பிக்கப்பட்டது.' }));
  if (p.prepaid)
    out.push(
      pick(l, { en: '✅ Switched to online payment.', hinglish: '✅ Online payment set ho gaya.', hi: '✅ ऑनलाइन भुगतान सेट हो गया।', ta: '✅ ஆன்லைன் கட்டணத்திற்கு மாற்றப்பட்டது.' }) +
        (paymentLink ? ` ${pick(l, { en: 'Pay here:', hinglish: 'Yahan pay karein:', hi: 'यहाँ भुगतान करें:', ta: 'இங்கே செலுத்துங்கள்:' })} ${paymentLink}` : ''),
    );
  if (p.reattempt)
    out.push(
      pick(l, {
        en: `✅ Delivery booked for ${when(l, p.reattempt, now)}. Please keep your phone on.`,
        hinglish: `✅ Delivery ${when(l, p.reattempt, now)} ke liye book ho gayi. Please phone on rakhein.`,
        hi: `✅ डिलीवरी ${when(l, p.reattempt, now)} के लिए बुक हो गई। कृपया फ़ोन चालू रखें।`,
        ta: `✅ டெலிவரி ${when(l, p.reattempt, now)} பதிவு செய்யப்பட்டது. தொலைபேசியை ஆன் செய்து வையுங்கள்.`,
      }),
    );
  return out.join('\n');
}

const M = {
  askWhen: {
    en: 'Which day and time should we deliver: morning, afternoon or evening?',
    hinglish: 'Kis din aur kis time deliver karein: subah, dopahar ya shaam?',
    hi: 'किस दिन और किस समय डिलीवर करें: सुबह, दोपहर या शाम?',
    ta: 'எந்த நாள், எந்த நேரம் டெலிவரி செய்யலாம்: காலை, மதியம் அல்லது மாலை?',
  },
  askAddress: {
    en: 'Please send the house number and street, a nearby landmark and the 6-digit pincode.',
    hinglish: 'Please house number aur street, paas ka landmark aur 6-digit pincode bhejiye.',
    hi: 'कृपया मकान नंबर और गली, पास का लैंडमार्क और 6 अंकों का पिनकोड भेजिए।',
    ta: 'வீட்டு எண், தெரு, அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடு அனுப்புங்கள்.',
  },
  askLine1: {
    en: 'Thanks. Please also send the house or flat number and the street.',
    hinglish: 'Dhanyavaad. House ya flat number aur street bhi bhejiye.',
    hi: 'धन्यवाद। मकान या फ्लैट नंबर और गली भी भेजिए।',
    ta: 'நன்றி. வீட்டு எண் மற்றும் தெருவையும் அனுப்புங்கள்.',
  },
  askPincode: {
    en: 'Thanks. What is the 6-digit pincode?',
    hinglish: 'Dhanyavaad. 6-digit pincode kya hai?',
    hi: 'धन्यवाद। 6 अंकों का पिनकोड क्या है?',
    ta: 'நன்றி. 6 இலக்க பின்கோடு என்ன?',
  },
  deliverOrReturn: {
    en: 'Should we deliver it again, or return it to the seller? If deliver, please tell me the day and time.',
    hinglish: 'Hum dobara deliver karein, ya seller ko return kar dein? Deliver karna ho toh din aur time bataiye.',
    hi: 'क्या हम दोबारा डिलीवर करें, या विक्रेता को वापस भेज दें? डिलीवर करना हो तो दिन और समय बताइए।',
    ta: 'மீண்டும் டெலிவரி செய்யவா, அல்லது விற்பனையாளருக்குத் திருப்பி அனுப்பவா? டெலிவரி என்றால் நாள், நேரம் சொல்லுங்கள்.',
  },
  payOrDay: {
    en: 'Would you like to pay online, or pay cash on another day? If cash, please tell me the day and time.',
    hinglish: 'Aap online pay karenge, ya kisi aur din cash denge? Cash ho toh din aur time bataiye.',
    hi: 'आप ऑनलाइन भुगतान करेंगे, या किसी और दिन नकद देंगे? नकद हो तो दिन और समय बताइए।',
    ta: 'ஆன்லைனில் செலுத்துகிறீர்களா, அல்லது வேறு நாளில் பணமாகத் தருகிறீர்களா? பணம் என்றால் நாள், நேரம் சொல்லுங்கள்.',
  },
  whatToChange: {
    en: 'No problem. What should I change?',
    hinglish: 'Koi baat nahi. Kya badalna hai?',
    hi: 'कोई बात नहीं। क्या बदलना है?',
    ta: 'பரவாயில்லை. என்ன மாற்ற வேண்டும்?',
  },
  noPromise: {
    en: 'I am not able to offer discounts, refunds or free delivery.',
    hinglish: 'Main discount, refund ya free delivery nahi de sakta.',
    hi: 'मैं छूट, रिफंड या मुफ़्त डिलीवरी नहीं दे सकता।',
    ta: 'தள்ளுபடி, பணம் திரும்பப் பெறுதல் அல்லது இலவச டெலிவரி என்னால் வழங்க முடியாது.',
  },
  offTopic: {
    en: 'I can only help with this delivery.',
    hinglish: 'Main sirf is delivery mein madad kar sakta hoon.',
    hi: 'मैं केवल इस डिलीवरी में मदद कर सकता हूँ।',
    ta: 'இந்த டெலிவரி பற்றி மட்டுமே என்னால் உதவ முடியும்.',
  },
  unclear: {
    en: 'Sorry, I did not understand that.',
    hinglish: 'Sorry, main samajh nahi paya.',
    hi: 'माफ़ कीजिए, मैं समझ नहीं पाया।',
    ta: 'மன்னிக்கவும், எனக்குப் புரியவில்லை.',
  },
  optedOut: {
    en: 'You will not receive any more messages from us about this order. Thank you.',
    hinglish: 'Ab aapko is order ke baare mein hamari taraf se koi message nahi aayega. Dhanyavaad.',
    hi: 'अब आपको इस ऑर्डर के बारे में हमारी ओर से कोई संदेश नहीं आएगा। धन्यवाद।',
    ta: 'இந்த ஆர்டர் பற்றி இனி எங்களிடமிருந்து செய்திகள் வராது. நன்றி.',
  },
  family: {
    en: 'Thanks for checking.',
    hinglish: 'Check karne ke liye dhanyavaad.',
    hi: 'पता करने के लिए धन्यवाद।',
    ta: 'சரிபார்த்ததற்கு நன்றி.',
  },
  handover: {
    en: 'I am passing this to our delivery team. They will reply to you here.',
    hinglish: 'Main yeh hamari delivery team ko de raha hoon. Woh aapko yahin reply karenge.',
    hi: 'मैं यह हमारी डिलीवरी टीम को दे रहा हूँ। वे आपको यहीं जवाब देंगे।',
    ta: 'இதை எங்கள் டெலிவரி குழுவிடம் ஒப்படைக்கிறேன். அவர்கள் இங்கேயே பதிலளிப்பார்கள்.',
  },
  pending: {
    en: 'I have noted this. Our system is slow right now, and I will finish saving it shortly. You do not need to do anything.',
    hinglish: 'Maine note kar liya hai. Abhi system slow hai, main thodi der mein save kar dunga. Aapko kuch karne ki zaroorat nahi.',
    hi: 'मैंने नोट कर लिया है। अभी सिस्टम धीमा है, मैं थोड़ी देर में इसे सेव कर दूँगा। आपको कुछ करने की ज़रूरत नहीं।',
    ta: 'குறித்துக்கொண்டேன். இப்போது சிஸ்டம் மெதுவாக உள்ளது, சிறிது நேரத்தில் சேமித்துவிடுவேன். நீங்கள் எதுவும் செய்ய வேண்டாம்.',
  },
  pinNotServed: {
    en: 'Sorry, we do not deliver to that pincode. Do you have another address with a different pincode? If not, I can return the parcel to the seller.',
    hinglish: 'Sorry, hum us pincode par deliver nahi karte. Kya aapke paas kisi aur pincode ka address hai? Nahi toh main parcel seller ko return kar sakta hoon.',
    hi: 'माफ़ कीजिए, हम उस पिनकोड पर डिलीवर नहीं करते। क्या आपके पास किसी और पिनकोड का पता है? नहीं तो मैं पार्सल विक्रेता को वापस भेज सकता हूँ।',
    ta: 'மன்னிக்கவும், அந்த பின்கோடுக்கு நாங்கள் டெலிவரி செய்வதில்லை. வேறு பின்கோடு உள்ள முகவரி உள்ளதா? இல்லையென்றால் பார்சலை விற்பனையாளருக்குத் திருப்பி அனுப்பலாம்.',
  },
  thanks: { en: 'You are welcome!', hinglish: 'Aapka swagat hai!', hi: 'आपका स्वागत है!', ta: 'நன்றி!' },
  addressFirst: {
    en: 'I will book that once the address is fixed.',
    hinglish: 'Address theek hote hi main yeh book kar dunga.',
    hi: 'पता ठीक होते ही मैं यह बुक कर दूँगा।',
    ta: 'முகவரி சரியானதும் இதைப் பதிவு செய்கிறேன்.',
  },
  notAllowed: {
    en: 'That option is not available for this order.',
    hinglish: 'Yeh option is order ke liye available nahi hai.',
    hi: 'यह विकल्प इस ऑर्डर के लिए उपलब्ध नहीं है।',
    ta: 'இந்த ஆர்டருக்கு அந்த வசதி இல்லை.',
  },
} satisfies Record<string, T>;

export const say = (l: Lang, key: keyof typeof M) => M[key][l];

export const askSlot = (l: Lang, date: string, now: Date) =>
  pick(l, {
    en: `What time suits you ${day(l, date, now)}: morning, afternoon or evening?`,
    hinglish: `${day(l, date, now)} ko kaunsa time theek rahega: subah, dopahar ya shaam?`,
    hi: `${day(l, date, now)} को कौन सा समय ठीक रहेगा: सुबह, दोपहर या शाम?`,
    ta: `${day(l, date, now)} எந்த நேரம் வசதி: காலை, மதியம் அல்லது மாலை?`,
  });

export const badPincode = (l: Lang, pin: string) =>
  pick(l, {
    en: `The pincode ${pin} is not valid. A pincode has 6 digits. Please check and send it again.`,
    hinglish: `Pincode ${pin} valid nahi hai. Pincode 6 digit ka hota hai. Please check karke dobara bhejiye.`,
    hi: `पिनकोड ${pin} सही नहीं है। पिनकोड 6 अंकों का होता है। कृपया जाँचकर दोबारा भेजिए।`,
    ta: `${pin} சரியான பின்கோடு அல்ல. பின்கோடு 6 இலக்கங்கள் கொண்டது. சரிபார்த்து மீண்டும் அனுப்புங்கள்.`,
  });

export const politeClose = (l: Lang, contact: string) =>
  pick(l, {
    en: `Sorry for the trouble. We will not take more of your time. If you need help with this order, please contact our delivery team: ${contact}`,
    hinglish: `Pareshani ke liye maaf kijiye. Hum aapka aur samay nahi lenge. Is order mein madad chahiye toh hamari delivery team se sampark karein: ${contact}`,
    hi: `परेशानी के लिए माफ़ कीजिए। हम आपका और समय नहीं लेंगे। इस ऑर्डर में मदद चाहिए तो हमारी डिलीवरी टीम से संपर्क करें: ${contact}`,
    ta: `சிரமத்திற்கு மன்னிக்கவும். உங்கள் நேரத்தை மேலும் எடுக்க மாட்டோம். இந்த ஆர்டரில் உதவி தேவைப்பட்டால் எங்கள் டெலிவரி குழுவைத் தொடர்பு கொள்ளுங்கள்: ${contact}`,
  });

export const orderInfo = (l: Lang, f: Facts) => {
  const amt = f.amount ? `₹${f.amount}` : '';
  return pick(l, {
    en: `This is Dellivery, the courier for your ${f.brand} order: ${f.item}${amt ? `, ${amt} to pay` : ''}.`,
    hinglish: `Main Dellivery se hoon, aapke ${f.brand} order ka courier: ${f.item}${amt ? `, ${amt} dena hai` : ''}.`,
    hi: `मैं Dellivery से हूँ, आपके ${f.brand} ऑर्डर का कूरियर: ${f.item}${amt ? `, ${amt} देना है` : ''}।`,
    ta: `நான் Dellivery-இலிருந்து, உங்கள் ${f.brand} ஆர்டரின் கூரியர்: ${f.item}${amt ? `, செலுத்த வேண்டியது ${amt}` : ''}.`,
  });
};

export const alreadyBooked = (l: Lang, r: { date: string; slot: Slot }, now: Date) =>
  pick(l, {
    en: `Your delivery is booked for ${when(l, r, now)}.`,
    hinglish: `Aapki delivery ${when(l, r, now)} ke liye book hai.`,
    hi: `आपकी डिलीवरी ${when(l, r, now)} के लिए बुक है।`,
    ta: `உங்கள் டெலிவரி ${when(l, r, now)} பதிவாகியுள்ளது.`,
  });

export const reminder = (l: Lang, f: Facts, question: string) =>
  `${pick(l, {
    en: `A reminder about your ${f.brand} order. We are holding it until we hear from you.`,
    hinglish: `Aapke ${f.brand} order ke baare mein ek reminder. Hum aapke jawab ka intezaar kar rahe hain.`,
    hi: `आपके ${f.brand} ऑर्डर के बारे में एक रिमाइंडर। हम आपके जवाब का इंतज़ार कर रहे हैं।`,
    ta: `உங்கள் ${f.brand} ஆர்டர் பற்றிய நினைவூட்டல். உங்கள் பதிலுக்காகக் காத்திருக்கிறோம்.`,
  })} ${question}\n\n${stopLine(l)}`;
