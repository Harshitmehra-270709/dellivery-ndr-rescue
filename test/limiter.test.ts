import { expect, test } from 'vitest';
import { BACKGROUND, RateLimiter } from '../src/tms/limiter.js';

test('a busy poll leaves room for customers, and never exceeds the limit', async () => {
  const windowMs = 400;
  const l = new RateLimiter(9, windowMs);
  const at: number[] = [];
  const polls = Array.from({ length: 20 }, () => l.acquire(BACKGROUND).then(() => void at.push(Date.now())));
  await new Promise((r) => setTimeout(r, 20));
  expect(at).toHaveLength(6);
  const t = Date.now();
  await Promise.all([1, 2, 3].map(() => l.acquire(0).then(() => void at.push(Date.now()))));
  expect(Date.now() - t).toBeLessThan(50);
  await Promise.all(polls);
  at.sort((a, b) => a - b);
  for (let i = 9; i < at.length; i++) expect(at[i]! - at[i - 9]!).toBeGreaterThanOrEqual(windowMs - 5);
});
