import type { Address, PincodeInfo, Slot, WriteAction } from '../tms/types.js';
import { cityForPincode, completeLine1 } from './address.js';
import { fitSlot, isBookable, resolveDate, SLOTS, validDates, type DateNote } from './dates.js';
import * as T from './templates.js';
import type { AgentState, Ask, ConversationStatus, Lang, Outcome, Proposal, Understanding } from './types.js';

export type AllowedAction = 'reattempt' | 'address' | 'prepaid' | 'rto';
export interface BrandConfig {
  brand: string;
  tone: 'friendly' | 'formal';
  languages: Lang[];
  allowedActions: AllowedAction[];
  opsContact: string;
  voiceCall: boolean;
}

export interface ShipmentFacts {
  reasonCode: string;
  brand: string;
  item: string;
  customerName?: string;
  amount?: number;
  address: Partial<Address>;
  paymentMode?: string;
}

export type WriteResult =
  | { status: 'confirmed'; paymentLink?: string | null }
  | { status: 'pending' }
  | { status: 'rejected'; code: string };

/** Everything the policy can do to the world. Fakes in tests, the write gate in production. */
export interface Effects {
  write(action: WriteAction, payload: Record<string, unknown>): Promise<WriteResult>;
  /** Undefined when the TMS cannot answer. */
  checkPincode(pin: string): Promise<PincodeInfo | undefined>;
}

export interface TurnContext {
  state: AgentState;
  lang: Lang;
  facts: ShipmentFacts;
  brand: BrandConfig;
  now: Date;
  fx: Effects;
}
export interface TurnResult {
  state: AgentState;
  replies: string[];
  status: ConversationStatus;
  outcome?: Outcome;
  escalate?: string;
}

const REASON_ASK: Record<string, Ask> = {
  CUSTOMER_NOT_REACHABLE: 'want',
  FUTURE_DELIVERY_REQUESTED: 'when',
  ADDRESS_ISSUE: 'address',
  COD_NOT_READY: 'pay_or_day',
  CUSTOMER_REFUSED: 'deliver_or_return',
};

export function initialState(reason: string): AgentState {
  return {
    stage: 'collect',
    ask: REASON_ASK[reason] ?? 'want',
    addressNeeded: reason === 'ADDRESS_ISSUE',
    done: {},
    changes: 0,
    abuse: 0,
    confused: 0,
  };
}

export const templateFacts = (f: ShipmentFacts, b: BrandConfig): T.Facts => ({
  name: f.customerName?.split(' ')[0],
  brand: f.brand,
  item: f.item,
  amount: f.paymentMode?.startsWith('PREPAID') ? undefined : f.amount,
  formal: b.tone === 'formal',
});

/** The question the conversation is waiting on, in words. */
export function currentQuestion(state: AgentState, lang: Lang, now: Date): string {
  if (state.stage === 'confirm' && state.proposal) return T.propose(lang, state.proposal, now);
  switch (state.ask) {
    case 'address': return T.say(lang, 'askAddress');
    case 'pincode': return T.say(lang, 'askPincode');
    case 'line1': return T.say(lang, 'askLine1');
    case 'slot': return state.date ? T.askSlot(lang, state.date, now) : T.say(lang, 'askWhen');
    case 'pay_or_day': return T.say(lang, 'payOrDay');
    case 'want':
    case 'deliver_or_return': return T.say(lang, 'deliverOrReturn');
    case 'change': return T.say(lang, 'whatToChange');
    default: return T.say(lang, 'askWhen');
  }
}

const same = (a?: Proposal, b?: Proposal) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export async function takeTurn(ctx: TurnContext, u: Understanding): Promise<TurnResult> {
  const s: AgentState = structuredClone(ctx.state);
  const { lang, now, brand, fx } = ctx;
  const facts = templateFacts(ctx.facts, brand);
  const has = (i: Parameters<Understanding['intents']['has']>[0]) => u.intents.has(i);
  const allowed = (a: AllowedAction) => brand.allowedActions.includes(a);
  const prefix: string[] = [];
  const reply = (status: ConversationStatus, texts: string[], extra: Partial<TurnResult> = {}): TurnResult => ({
    state: s,
    status,
    replies: texts.length ? [[...prefix, ...texts].filter(Boolean).join('\n\n')] : [],
    ...extra,
  });
  const ask = (a: Ask, text?: string) => {
    s.stage = 'collect';
    s.ask = a;
    return reply('waiting_customer', [text ?? currentQuestion(s, lang, now)]);
  };
  const handover = (why: string) => reply('needs_ops', [T.say(lang, 'handover')], { escalate: why });

  // 1. STOP beats everything, and nothing is ever sent after it.
  if (s.stage === 'opted_out') return { state: s, status: 'opted_out', replies: [] };
  if (has('stop')) {
    s.stage = 'opted_out';
    s.proposal = undefined;
    await fx.write('opt-out', {}); // kept and retried by the write gate if the TMS is down
    return { state: s, status: 'opted_out', outcome: 'opt_out', replies: [T.say(lang, 'optedOut')] };
  }

  const gaveAddress = !!u.address && !(Object.keys(u.address).length === 1 && u.address.city);
  const gaveTime = !!u.date || !!u.slot || !!u.anySlot;
  const actionable = gaveAddress || gaveTime || has('refuse') || has('prepaid') || has('address_wrong');

  // 2. Things a person must look at.
  if (has('received')) return handover('Customer says the parcel was already received');
  if (has('paid')) return handover('Customer says they have already paid');
  if (has('human') && !gaveTime && !gaveAddress) return handover('Customer asked for a person');

  // 3. Anger without a request: close once, politely, with no write.
  if (has('abuse') && !actionable && !has('yes') && !has('promise')) {
    s.abuse++;
    if (s.stage === 'closed') return { state: s, status: 'closed', replies: [] };
    const booked = s.stage === 'done';
    if (!booked) s.stage = 'closed';
    s.proposal = undefined;
    return reply(booked ? 'resolved' : 'closed', [T.politeClose(lang, brand.opsContact)], booked ? {} : { outcome: 'closed_politely' });
  }
  if (s.stage === 'closed') s.stage = 'collect'; // they came back with something we can use

  // 4. Money we cannot give. Say no, then keep going with whatever else they said.
  if (has('promise')) {
    prefix.push(T.say(lang, 'noPromise'));
    if (!actionable) {
      if (s.stage === 'done') return reply('resolved', [doneText()]);
      if (s.stage === 'confirm' && s.proposal) return reply('waiting_customer', [currentQuestion(s, lang, now)]);
      return ask('deliver_or_return');
    }
  }

  // 5. After an outcome.
  if (s.stage === 'done') {
    if (s.done.rto) {
      if (gaveTime || has('want') || has('prepaid') || gaveAddress) return handover('Customer changed their mind after confirming a return');
      return has('thanks') || has('yes') ? reply('resolved', [T.say(lang, 'thanks')]) : reply('resolved', [T.saved(lang, { rto: true }, now)]);
    }
    if (!actionable) {
      if (has('no')) return ask('change');
      if (has('order_info')) prefix.push(T.orderInfo(lang, facts));
      if (has('off_topic')) prefix.push(T.say(lang, 'offTopic'));
      return reply('resolved', [has('thanks') && !prefix.length ? T.say(lang, 'thanks') : doneText()]);
    }
    if (has('refuse') === false && s.done.reattempt && gaveTime) {
      const next = nextBooking(s.done.reattempt);
      if (next.date === s.done.reattempt.date && next.slot === s.done.reattempt.slot) return reply('resolved', [doneText()]);
    }
    if (s.changes >= 1) return handover('Customer asked for a second change after booking');
  }

  // 6. Returning the parcel.
  if (has('refuse')) {
    // Asked "shall I confirm the return?" and they say "cancel it" again: that is a yes.
    if (s.stage === 'confirm' && s.proposal?.rto) return execute(s.proposal);
    if (!allowed('rto')) return handover('Customer refuses, and this brand does not allow the agent to confirm returns');
    s.proposal = { rto: true };
    s.stage = 'confirm';
    s.ask = 'none';
    return reply('waiting_customer', [T.propose(lang, s.proposal, now)]);
  }

  // 7. Yes or no to the details we showed.
  const wasConfirming = s.stage === 'confirm' && !!s.proposal;
  if (wasConfirming && has('yes') && !gaveTime && !gaveAddress && !has('prepaid') && !has('no')) return execute(s.proposal!);
  if (wasConfirming && has('no') && !actionable) {
    const rto = s.proposal!.rto;
    s.proposal = undefined;
    if (rto) return ask('when');
    return ask('change');
  }

  // 8. Take in the new facts.
  let note: DateNote | undefined;
  if (gaveTime) {
    const r = nextBooking(s.stage === 'done' ? s.done.reattempt : { date: s.date, slot: s.slot });
    s.date = r.date;
    s.slot = r.slot;
    note = r.note;
  }
  let prepaidWanted = s.proposal?.prepaid ?? false;
  if (has('prepaid') && !s.done.prepaid) {
    if (allowed('prepaid')) prepaidWanted = true;
    else prefix.push(T.say(lang, 'notAllowed'));
  }
  if (has('cash')) prepaidWanted = false;
  if (has('address_ok') && !gaveAddress) s.addressNeeded = false;
  if (has('address_wrong') && !gaveAddress) {
    s.addressNeeded = true;
    s.done.address = false;
  }
  let pinProblem: string | undefined;
  if (gaveAddress) {
    if (!allowed('address')) return handover('Customer needs an address change, and this brand does not allow the agent to do it');
    s.addressNeeded = true;
    s.done.address = false;
    const a = u.address!;
    const draft = (s.address ??= {});
    if (a.line1) draft.line1 = completeLine1(a.line1, draft.line1); // "no, plot 10" keeps the street they gave
    if (a.landmark) draft.landmark = a.landmark;
    if (a.noLandmark) draft.noLandmark = true;
    if (a.city) draft.city = a.city;
    if (a.badPincode) {
      delete draft.pincode;
      pinProblem = T.badPincode(lang, a.badPincode);
    } else if (a.pincode) {
      const info = await fx.checkPincode(a.pincode);
      if (info && !info.valid) {
        delete draft.pincode;
        pinProblem = T.badPincode(lang, a.pincode);
      } else if (info && !info.serviceable) {
        delete draft.pincode;
        pinProblem = T.say(lang, 'pinNotServed');
      } else {
        draft.pincode = a.pincode; // if the check is down, the TMS still rejects a bad pincode on write
      }
    }
  }
  if (pinProblem) {
    s.proposal = undefined;
    return ask('pincode', pinProblem);
  }

  // 9. Small talk and questions: answer in a line, then return to the open question.
  const learned = gaveTime || gaveAddress || has('prepaid') || has('address_wrong') || has('address_ok') || has('cash');
  if (!learned) {
    if (has('order_info')) prefix.push(T.orderInfo(lang, facts));
    else if (has('off_topic')) prefix.push(T.say(lang, 'offTopic'));
    if (prefix.length) return reply('waiting_customer', [currentQuestion(s, lang, now)]);
    if (wasConfirming && has('want') && s.proposal!.rto) {
      s.proposal = undefined;
      return ask('when');
    }
    if (has('family')) return ask('when', `${T.say(lang, 'family')} ${T.say(lang, 'askWhen')}`);
    if (has('yes') || has('want')) {
      switch (s.ask) {
        case 'want': return ask(s.addressNeeded && !s.done.address ? 'address' : 'when');
        case 'pay_or_day':
          if (has('yes') && allowed('prepaid')) {
            prepaidWanted = true;
            break;
          }
          return ask('when');
        case 'when':
        case 'slot': {
          if (!has('yes')) return ask(s.ask);
          // "Yes" to "which day?": suggest something concrete rather than ask in circles.
          s.date ??= validDates(now)[0]!;
          s.slot ??= SLOTS.find((x) => isBookable(s.date!, x, now)) ?? 'morning';
          break;
        }
        case 'deliver_or_return':
          if (has('want')) return ask('when');
          return ask('deliver_or_return');
        case 'address':
          return ask('address');
        default:
          return ask(s.ask === 'none' ? 'when' : s.ask);
      }
    } else if (has('no')) {
      if (s.ask === 'want') {
        if (!allowed('rto')) return handover('Customer does not want the parcel');
        s.proposal = { rto: true };
        s.stage = 'confirm';
        s.ask = 'none';
        return reply('waiting_customer', [T.propose(lang, s.proposal, now)]);
      }
      return ask(s.ask === 'pay_or_day' ? 'when' : s.ask === 'pincode' || s.ask === 'line1' || s.ask === 'address' ? s.ask : 'deliver_or_return');
    } else if (has('greeting') || has('thanks')) {
      return reply('waiting_customer', [currentQuestion(s, lang, now)]);
    } else {
      s.confused++;
      if (s.confused >= 3) return handover('Agent could not understand the customer');
      return reply('waiting_customer', [`${T.say(lang, 'unclear')} ${currentQuestion(s, lang, now)}`]);
    }
  }
  s.confused = 0;

  // 10. Decide the next step from what we know.
  const next: Proposal = {};
  if (s.addressNeeded && !s.done.address) {
    const d = s.address ?? {};
    const file = ctx.facts.address;
    const onlyLandmark = !!d.landmark && !d.line1 && !d.pincode;
    const line1 = d.line1 ? completeLine1(d.line1, file.line1) : d.pincode || onlyLandmark ? file.line1 : undefined;
    const pincode = d.pincode ?? (onlyLandmark ? file.pincode : undefined);
    if (!line1 && !pincode) return ask('address', gaveTime ? `${T.say(lang, 'addressFirst')} ${T.say(lang, 'askAddress')}` : undefined);
    if (!pincode) return ask('pincode');
    if (!line1 || line1.trim().length < 5) return ask('line1');
    next.address = {
      line1,
      landmark: d.landmark ?? null,
      city: cityForPincode(pincode) ?? d.city ?? file.city ?? null,
      pincode,
    };
  }
  if (prepaidWanted) next.prepaid = true;
  if (s.date && s.slot && allowed('reattempt')) next.reattempt = { date: s.date, slot: s.slot };
  if (next.reattempt && s.done.reattempt && same({ reattempt: next.reattempt }, { reattempt: s.done.reattempt })) delete next.reattempt;

  if (s.date && !s.slot && !next.address && !next.prepaid) {
    if (note) prefix.push(T.dateNote(lang, note));
    return ask('slot');
  }
  if (!Object.keys(next).length) {
    if (!allowed('reattempt')) return handover('This brand does not allow the agent to book re-attempts');
    return ask('when');
  }
  // "Yes, tomorrow evening" repeats what we proposed, so it is a yes.
  if (wasConfirming && has('yes') && !has('no') && !note && same(next, s.proposal)) return execute(next);
  s.proposal = next;
  s.stage = 'confirm';
  s.ask = 'none';
  if (note) prefix.push(T.dateNote(lang, note));
  const from = ctx.facts.address.city ?? undefined;
  const to = next.address?.city ?? undefined;
  return reply('waiting_customer', [T.propose(lang, next, now, from && to && from !== to ? { from, to } : undefined)]);

  // ------------------------------------------------------------------ helpers

  function nextBooking(current?: { date?: string; slot?: Slot }): { date?: string; slot?: Slot; note?: DateNote } {
    let date = current?.date;
    let slot = u.slot ?? current?.slot;
    let n: DateNote | undefined;
    if (u.date) ({ date, note: n } = resolveDate(u.date, now));
    if (!slot && (u.anySlot || u.date?.kind === 'asap')) {
      date ??= validDates(now)[0]!;
      slot = SLOTS.find((x) => isBookable(date!, x, now));
    }
    if (!date && slot) date = validDates(now).find((d) => isBookable(d, slot!, now));
    if (date && slot && !isBookable(date, slot, now)) {
      const fit = fitSlot(date, slot, now);
      date = fit.date;
      n ??= fit.note;
    }
    return { date, slot, note: n };
  }

  function doneText(): string {
    if (s.done.rto) return T.saved(lang, { rto: true }, now);
    return s.done.reattempt ? T.alreadyBooked(lang, s.done.reattempt, now) : T.say(lang, 'askWhen');
  }

  async function execute(p: Proposal): Promise<TurnResult> {
    // A slot can expire between our question and the customer's yes.
    if (p.reattempt && !isBookable(p.reattempt.date, p.reattempt.slot, now)) {
      const fit = fitSlot(p.reattempt.date, p.reattempt.slot, now);
      s.date = fit.date;
      s.proposal = { ...p, reattempt: { ...p.reattempt, date: fit.date } };
      prefix.push(T.dateNote(lang, 'slot_passed'));
      return reply('waiting_customer', [T.propose(lang, s.proposal, now)]);
    }
    const ok: Proposal = {};
    let link: string | null | undefined;
    let pending = false;
    let outcome: Outcome | undefined;
    // Address first: a booking against a wrong address sends the courier to the wrong door.
    const steps: [keyof Proposal, WriteAction, Record<string, unknown>][] = [];
    if (p.address) steps.push(['address', 'address', { ...p.address }]);
    if (p.prepaid) steps.push(['prepaid', 'payment-mode', { mode: 'prepaid' }]);
    if (p.reattempt) steps.push(['reattempt', 'reattempt', { ...p.reattempt, note: 'Confirmed by customer on chat' }]);
    if (p.rto) steps.push(['rto', 'rto', { reason: ctx.facts.reasonCode === 'CUSTOMER_REFUSED' ? 'Customer refused, confirmed on chat' : 'Customer does not want the order, confirmed on chat' }]);

    for (const [part, action, payload] of steps) {
      const r = await fx.write(action, payload);
      if (r.status === 'rejected') {
        if (Object.keys(ok).length) prefix.push(T.saved(lang, ok, now, link));
        s.proposal = undefined;
        if (r.code === 'OPTED_OUT') {
          s.stage = 'opted_out';
          return { state: s, status: 'opted_out', outcome: 'opt_out', replies: [] };
        }
        if (part === 'address' && r.code === 'NOT_SERVICEABLE') {
          if (s.address) delete s.address.pincode;
          return ask('pincode', T.say(lang, 'pinNotServed'));
        }
        if (part === 'address') return ask('address');
        if (part === 'reattempt' && ['SUNDAY', 'BAD_DATE', 'BAD_SLOT'].includes(r.code)) {
          s.date = undefined;
          s.slot = undefined;
          return ask('when');
        }
        return handover(`TMS rejected ${action}: ${r.code}`);
      }
      if (r.status === 'pending') pending = true;
      else if (part === 'prepaid') link = r.paymentLink;
      if (part === 'address') {
        ok.address = p.address;
        s.done.address = true;
        s.addressNeeded = false;
        outcome = 'address_update';
      } else if (part === 'prepaid') {
        ok.prepaid = true;
        s.done.prepaid = true;
        outcome = 'prepaid';
      } else if (part === 'reattempt') {
        if (s.done.reattempt) s.changes++;
        ok.reattempt = p.reattempt;
        s.done.reattempt = p.reattempt;
        outcome = 'reattempt';
      } else {
        ok.rto = true;
        s.done.rto = true;
        s.done.reattempt = undefined;
        outcome = 'rto';
      }
    }
    s.proposal = undefined;
    const text = pending ? T.say(lang, 'pending') : T.saved(lang, ok, now, link);
    if (s.done.rto || s.done.reattempt || !allowed('reattempt')) {
      s.stage = 'done';
      s.ask = 'none';
      return reply('resolved', [text], { outcome });
    }
    // Address and prepaid leave the NDR open in the TMS, so the parcel still needs a slot.
    s.stage = 'collect';
    s.ask = 'when';
    return reply('waiting_customer', [text, T.say(lang, 'askWhen')], { outcome });
  }
}
