import { useEffect, useRef, useState } from 'react';

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
      headers: opts.body === undefined ? {} : { 'content-type': 'application/json' },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  } catch {
    throw new ApiError(0, 'No connection. Check your internet and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.endsWith('/login')) dispatchEvent(new Event('signed-out'));
  if (!res.ok) throw new ApiError(res.status, data?.error?.message ?? 'Something went wrong. Try again.');
  return data as T;
}

/** Calls `onChange` with a conversation id when it changes. The browser reconnects by itself. */
export function useStream(url: string | null, onChange: (id: string) => void) {
  const cb = useRef(onChange);
  cb.current = onChange;
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!url) return;
    const es = new EventSource(url);
    es.onopen = () => { setLive(true); cb.current(''); };
    es.onerror = () => setLive(false);
    es.onmessage = (e) => cb.current(JSON.parse(e.data).id);
    return () => es.close();
  }, [url]);
  return live;
}

export const LANGS: Record<string, string> = { en: 'English', hinglish: 'Hinglish', hi: 'Hindi', ta: 'Tamil' };
export const REASONS: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: 'Not reachable', ADDRESS_ISSUE: 'Address issue', FUTURE_DELIVERY_REQUESTED: 'Wants a later day', CUSTOMER_REFUSED: 'Refused', COD_NOT_READY: 'Cash not ready',
};
export const STATUSES: Record<string, string> = {
  needs_ops: 'Needs a person', waiting_customer: 'Waiting for customer', saving: 'Saving to the TMS', resolved: 'Resolved', closed: 'Closed politely', opted_out: 'Opted out',
};
export const TMS: Record<string, string> = {
  NDR: 'Failed delivery open', REATTEMPT_SCHEDULED: 'Re-attempt booked', RTO_CONFIRMED: 'Return confirmed',
};
export const ACTIONS: Record<string, string> = { reattempt: 'Re-attempt', address: 'Address change', 'payment-mode': 'Switch to online payment', rto: 'Return to seller', 'opt-out': 'Opt-out' };

const IST = 'Asia/Kolkata';
export const clock = (t: string) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: IST });
export const clockS = (t: string) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZone: IST });
export const day = (t: string) => new Date(t).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: IST });
export const when = (t: string) => (day(t) === day(new Date().toISOString()) ? clock(t) : day(t));
export function duration(s: number | null | undefined) {
  if (s == null) return '–';
  if (s < 60) return `${Math.round(s)} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return s < 86400 * 2 ? `${(s / 3600).toFixed(1)} h` : `${Math.round(s / 86400)} days`;
}
export const inr = (n: number | null | undefined) => (n == null ? '–' : n > 0 && n < 0.01 ? '< ₹0.01' : `₹${n.toFixed(2)}`);
