import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const keyOf = (secret: string) => createHash('sha256').update(secret).digest();

export function encrypt(secret: string, plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyOf(secret), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

export function decrypt(secret: string, enc: string): string {
  const raw = Buffer.from(enc, 'base64');
  const d = createDecipheriv('aes-256-gcm', keyOf(secret), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
}

export const sha = (s: string, n = 16) => createHash('sha256').update(s).digest('hex').slice(0, n);
export const hmac = (secret: string, s: string) => createHmac('sha256', secret).update(s).digest('hex');
export const newId = (prefix: string) => `${prefix}_${randomBytes(12).toString('hex')}`;
export function safeEqual(a: string, b: string) {
  const x = createHash('sha256').update(a).digest();
  const y = createHash('sha256').update(b).digest();
  return timingSafeEqual(x, y);
}
