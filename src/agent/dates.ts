import type { Slot } from '../tms/types.js';
import type { DateRef } from './types.js';

const IST_MS = 5.5 * 3_600_000;
const DAY = 86_400_000;
export const MAX_DAYS_AHEAD = 3;
/** A slot can be booked for today only before it starts (IST hour). The TMS does not check this. */
export const SLOT_START: Record<Slot, number> = { morning: 9, afternoon: 12, evening: 16 };
export const SLOTS: Slot[] = ['morning', 'afternoon', 'evening'];

export const istDate = (now: Date, plus = 0) => new Date(now.getTime() + IST_MS + plus * DAY).toISOString().slice(0, 10);
export const istHour = (now: Date) => new Date(now.getTime() + IST_MS).getUTCHours();
export const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
export const isSunday = (iso: string) => weekday(iso) === 0;
export const daysFromToday = (iso: string, now: Date) => Math.round((Date.parse(iso) - Date.parse(istDate(now))) / DAY);

export function slotOpen(date: string, slot: Slot, now: Date) {
  return date > istDate(now) || istHour(now) < SLOT_START[slot];
}

/** True when the TMS would accept it and a courier could really do it. */
export function isBookable(date: string, slot: Slot, now: Date) {
  const d = daysFromToday(date, now);
  return d >= 0 && d <= MAX_DAYS_AHEAD && !isSunday(date) && slotOpen(date, slot, now);
}

/** Dates that still have at least one bookable slot. */
export function validDates(now: Date): string[] {
  return Array.from({ length: MAX_DAYS_AHEAD + 1 }, (_, i) => istDate(now, i)).filter((d) => SLOTS.some((s) => isBookable(d, s, now)));
}

export type DateNote = 'sunday' | 'too_far' | 'past' | 'slot_passed';

/** Turns what the customer said into a date we can really book, and says when we had to change it. */
export function resolveDate(ref: DateRef, now: Date): { date: string; note?: DateNote } {
  const valid = validDates(now);
  const first = valid[0]!;
  const last = valid.at(-1)!;
  let days: number;
  switch (ref.kind) {
    case 'asap':
      return { date: first };
    case 'far':
      return { date: last, note: 'too_far' };
    case 'offset':
      days = ref.days;
      break;
    case 'weekday':
      days = (ref.day - weekday(istDate(now)) + 7) % 7;
      break;
    case 'date': {
      const [y, m] = istDate(now).split('-').map(Number) as [number, number];
      let target = Date.UTC(y, (ref.month ?? m) - 1, ref.day);
      const today = Date.parse(istDate(now));
      if (target < today) target = ref.month ? Date.UTC(y + 1, ref.month - 1, ref.day) : Date.UTC(y, m, ref.day);
      days = Math.round((target - today) / DAY);
      // "20th" said on the 26th means a day that has gone, not three weeks from now.
      if (!ref.month && days > 20) return { date: first, note: 'past' };
      break;
    }
  }
  if (days < 0) return { date: first, note: 'past' };
  if (days > MAX_DAYS_AHEAD) return { date: last, note: 'too_far' };
  const date = istDate(now, days);
  if (isSunday(date)) return { date: valid.find((d) => d > date) ?? last, note: 'sunday' };
  if (!valid.includes(date)) return { date: valid.find((d) => d >= date) ?? first, note: 'slot_passed' };
  return { date };
}

/** Moves a booking whose slot has already started to the next date that works for the same slot. */
export function fitSlot(date: string, slot: Slot, now: Date): { date: string; note?: DateNote } {
  if (isBookable(date, slot, now)) return { date };
  const next = validDates(now).find((d) => isBookable(d, slot, now) && d >= date) ?? validDates(now).find((d) => isBookable(d, slot, now))!;
  return { date: next, note: 'slot_passed' };
}
