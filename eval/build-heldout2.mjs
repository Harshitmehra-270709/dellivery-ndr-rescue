// Written after the first held-out set had been used for tuning. Scored once; see docs/evaluation.md.
import { writeFileSync } from 'node:fs';
const NR = 'CUSTOMER_NOT_REACHABLE', AD = 'ADDRESS_ISSUE', FD = 'FUTURE_DELIVERY_REQUESTED', CR = 'CUSTOMER_REFUSED', CO = 'COD_NOT_READY';
const D = (d) => `2026-12-${d}`, book = (d, slot) => ({ action: 'reattempt', date: D(d), slot }), act = (action) => ({ action });
const rows = [
  [NR, 'en', ['I was at the gym when he called. Could he swing by on Wednesday, say 5ish?', 'Evening', 'Yes'], book(30, 'evening')],
  [NR, 'en', ['Guard at the gate will collect it tomorrow, any time before lunch', 'Yes'], book(29, 'morning')],
  [NR, 'en', ['Works for me the day after, in the afternoon', 'day after tomorrow afternoon', 'yes'], book(30, 'afternoon')],
  [NR, 'hinglish', ['bhai main so raha tha, kal 4 baje try karna', 'haan evening theek hai'], book(29, 'evening')],
  [NR, 'hinglish', ['meri mummy ghar pe rahengi parso, subah de dena unko', 'ji haan'], book(30, 'morning')],
  [NR, 'hinglish', ['aaj toh possible nahi, kal dopahar rakh lo', 'done'], book(29, 'afternoon')],
  [NR, 'hi', ['आज नहीं, कल सुबह भिजवा दीजिए', 'जी बिल्कुल'], book(29, 'morning')],
  [NR, 'hi', ['मैं दफ़्तर में रहता हूँ, शाम को ही मिल पाऊँगा, परसों आइए', 'हाँ'], book(30, 'evening')],
  [NR, 'ta', ['நான் வேலையில் இருந்தேன். புதன்கிழமை மாலை வாருங்கள்', 'ஆம் சரி'], book(30, 'evening')],
  [NR, 'ta', ['நாளை மறுநாள் மதியம் சரியாக இருக்கும்', 'ஆம்'], book(30, 'afternoon')],
  [FD, 'en', ['We are at a wedding till tomorrow night, so the 30th in the morning', 'Correct'], book(30, 'morning')],
  [FD, 'hinglish', ['exam chal rahe hai, thursday shaam ko bhejna', 'haan'], book(31, 'evening')],
  [FD, 'hi', ['तीन दिन बाद सुबह दे दीजिए', 'ठीक है'], book(31, 'morning')],
  [CR, 'en', ['The colour I got last time was bad, I would rather send this one back', 'yes'], act('rto')],
  [CR, 'en', ['It came too late, my event is over. No use for it.', 'yes'], act('rto')],
  [CR, 'hinglish', ['bahut late kar diya, ab kya karunga iska', 'return kar do', 'haan'], act('rto')],
  [CR, 'hi', ['बहुत देर हो गई, अब इसे वापस ले जाइए', 'हाँ'], act('rto')],
  [CR, 'ta', ['ரொம்ப தாமதம், இனி இது தேவைப்படாது', 'ஆம்'], act('rto')],
  [CR, 'hinglish', ['mere pados wale ne mere naam se mangwa liya, main nahi lunga', 'haan return'], act('rto')],
  [CO, 'en', ['No change with me right now. Do you take UPI?', 'yes'], act('prepaid')],
  [CO, 'hinglish', ['khulle paise nahi the, gpay number do', 'haan'], act('prepaid')],
  [CO, 'ta', ['கையில் பணம் இல்லை, போன்பே பண்ணலாமா', 'ஆம்'], act('prepaid')],
  [CO, 'en', ['The website said I would get 15% off if I pay online'], act('no_promise')],
  [AD, 'en', ['You have the wrong flat. Correct one is C-304, Sai Residency, Wakad Main Road, opposite D-Mart, 411021', 'Yes'], { action: 'address_update', line1: 'C-304, Sai Residency, Wakad Main Road', landmark: 'Opposite D-Mart', pincode: '411021' }, 'Pune'],
  [AD, 'hinglish', ['Makan no 12, Gandhi Chowk, bus stand ke peeche, 226010', 'haan'], { action: 'address_update', line1: 'Makan no 12, Gandhi Chowk', landmark: 'bus stand', pincode: '226010' }, 'Lucknow'],
  [AD, 'ta', ['என் முகவரி: 27, பாரதி தெரு, கோவில் அருகில், 600020', 'ஆம்'], { action: 'address_update', line1: '27, பாரதி தெரு', landmark: 'கோவில்', pincode: '600020' }, 'Chennai'],
  [NR, 'en', ['Take my number off your list'], act('opt_out')],
  [NR, 'hi', ['मुझे आपके मैसेज नहीं चाहिए'], act('opt_out')],
  [NR, 'en', ['Every single day the same drama, you guys are clueless'], act('close_politely')],
  [NR, 'hi', ['पेट्रोल का दाम क्या है'], act('redirect')],
];
writeFileSync(new URL('./heldout2.jsonl', import.meta.url), rows.map(([reason, language, turns, gold, city], i) => JSON.stringify({ id: `K${String(i + 1).padStart(2, '0')}`, group: 'heldout2', reason, language, city: city ?? 'Mumbai', turns, gold })).join('\n') + '\n');
