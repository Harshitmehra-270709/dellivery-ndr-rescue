import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';

/**
 * Requests per minute from one address, unless a route says otherwise. Test hooks get far more room than any
 * tester can use, because the TMS itself allows only 30 requests a minute for each key.
 */
export const LIMITS = { default: 600, signIn: 10, chat: 60, chatPerLink: 20, newTest: 20, evalHooks: 600 };
const STREAMS_PER_ADDRESS = 30;

/** The caller's address. Behind a proxy it comes from the one header that proxy always overwrites, so it cannot be faked. */
export function clientIp(req: FastifyRequest, cfg: Config): string {
  const h = cfg.clientIpHeader && req.headers[cfg.clientIpHeader];
  return typeof h === 'string' && h ? h : req.ip;
}

export async function protect(app: FastifyInstance, cfg: Config) {
  const https = cfg.publicUrl.startsWith('https');
  await app.register(helmet, {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], imgSrc: ["'self'", 'data:'], connectSrc: ["'self'"],
        objectSrc: ["'none'"], baseUri: ["'none'"], formAction: ["'self'"], frameAncestors: ["'none'"],
      },
    },
    hsts: https ? { maxAge: 31_536_000 } : false,
    referrerPolicy: { policy: 'no-referrer' }, // chat links hold a private token
  });
  await app.register(rateLimit, {
    global: true,
    max: LIMITS.default,
    timeWindow: 60_000,
    keyGenerator: (req) => clientIp(req, cfg),
    allowList: (req) => req.url === '/healthz',
    errorResponseBuilder: (_req, ctx) => Object.assign(new Error(`Too many requests. Try again in ${Math.ceil(ctx.ttl / 1000)} seconds.`), { statusCode: 429 }),
  });

  app.addHook('onRequest', async (req, reply) => {
    reply.header('permissions-policy', 'microphone=(self), camera=(), geolocation=(), payment=()');
    if (req.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
    // SameSite cookies already stop cross-site writes in current browsers. This stops them everywhere else.
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.url.startsWith('/api/ops/')) {
      const { origin } = req.headers;
      if (origin && URL.parse(origin)?.host !== req.headers.host) return reply.code(403).send({ error: { code: 'WRONG_ORIGIN', message: 'This request came from another website' } });
    }
  });
}

/** Limits open live-update connections, which the per-minute limit does not see. */
export class StreamSlots {
  private open = new Map<string, number>();
  take(ip: string): (() => void) | undefined {
    const n = this.open.get(ip) ?? 0;
    if (n >= STREAMS_PER_ADDRESS) return undefined;
    this.open.set(ip, n + 1);
    return () => {
      const left = (this.open.get(ip) ?? 1) - 1;
      if (left > 0) this.open.set(ip, left);
      else this.open.delete(ip);
    };
  }
}
