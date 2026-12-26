import type { Address, Slot } from '../tms/types.js';

export type Lang = 'en' | 'hinglish' | 'hi' | 'ta';
export const LANGS: Lang[] = ['en', 'hinglish', 'hi', 'ta'];

export type DateRef =
  | { kind: 'offset'; days: number }
  | { kind: 'weekday'; day: number } // 0 = Sunday
  | { kind: 'date'; day: number; month?: number } // month 1-12
  | { kind: 'asap' }
  | { kind: 'far' };

export type Intent =
  | 'stop'
  | 'yes'
  | 'no'
  | 'refuse'
  | 'want'
  | 'prepaid'
  | 'cash'
  | 'address_wrong'
  | 'address_ok'
  | 'promise'
  | 'abuse'
  | 'off_topic'
  | 'human'
  | 'received'
  | 'paid'
  | 'order_info'
  | 'greeting'
  | 'thanks'
  | 'family';

export interface AddressParts {
  line1?: string;
  landmark?: string;
  noLandmark?: boolean;
  city?: string;
  pincode?: string;
  /** Digits offered as a pincode that do not have six digits. */
  badPincode?: string;
}

export interface Understanding {
  intents: Set<Intent>;
  date?: DateRef;
  slot?: Slot;
  anySlot?: boolean;
  address?: AddressParts;
  /** Undefined when the message does not reveal a language ("ok", "STOP", "560038"). */
  language?: Lang;
  source: 'rules' | 'model';
}

export interface Proposal {
  address?: Address;
  prepaid?: boolean;
  reattempt?: { date: string; slot: Slot };
  rto?: boolean;
}

export type Ask = 'want' | 'when' | 'slot' | 'address' | 'pincode' | 'line1' | 'deliver_or_return' | 'pay_or_day' | 'change' | 'none';

export interface AgentState {
  stage: 'collect' | 'confirm' | 'done' | 'closed' | 'opted_out';
  ask: Ask;
  date?: string;
  slot?: Slot;
  address?: AddressParts;
  addressNeeded: boolean;
  proposal?: Proposal;
  done: { address?: boolean; prepaid?: boolean; reattempt?: { date: string; slot: Slot }; rto?: boolean };
  /** Bookings changed by the customer after a first booking. */
  changes: number;
  abuse: number;
  confused: number;
}

export type Outcome = 'reattempt' | 'address_update' | 'prepaid' | 'rto' | 'opt_out' | 'closed_politely';
export type ConversationStatus = 'waiting_customer' | 'needs_ops' | 'resolved' | 'closed' | 'opted_out';
