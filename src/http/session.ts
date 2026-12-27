import type { FastifyReply, FastifyRequest } from 'fastify';
import { jwtVerify, SignJWT } from 'jose';
import { hmac, newId } from '../core/crypto.js';
import type { Db } from '../db/index.js';

const ISSUER = 'ndr-rescue';
const AUDIENCE = 'ops-console';
/** A token lasts an hour and is renewed while the person is working, up to one shift. */
const TOKEN_S = 60 * 60;
const SHIFT_S = 12 * 60 * 60;

export interface Session { person: string; id: string; signedInAt: number; expiresAt: number }

/**
 * Console sign-in with a signed JWT. It travels only in an HttpOnly cookie, so page scripts cannot read it.
 * Signing out records the session id, so a copied token stops working too.
 */
export class Sessions {
  private readonly key: Uint8Array;
  private readonly cookie: string;
  private readonly flags: string;

  constructor(private readonly db: Db, appSecret: string, https: boolean) {
    // Derived, so the JWT key is never the key that encrypts TMS credentials.
    this.key = new TextEncoder().encode(hmac(appSecret, 'jwt:v1'));
    // __Host- makes browsers refuse the cookie unless it is Secure and set by this exact host.
    this.cookie = https ? '__Host-ndr_ops' : 'ndr_ops';
    this.flags = `Path=/; HttpOnly; SameSite=Strict${https ? '; Secure' : ''}`;
  }

  async start(reply: FastifyReply, person: string) {
    await this.db.query('delete from revoked_sessions where expires_at < now()');
    await this.issue(reply, person, newId('s'), now());
  }

  async read(req: FastifyRequest): Promise<Session | undefined> {
    const token = req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${this.cookie}=`))?.slice(this.cookie.length + 1);
    if (!token) return undefined;
    try {
      // Naming the algorithm refuses tokens that ask for "none" or another one.
      const { payload } = await jwtVerify(token, this.key, { algorithms: ['HS256'], issuer: ISSUER, audience: AUDIENCE, requiredClaims: ['sub', 'jti', 'exp', 'auth_time'] });
      const s = { person: payload.sub!, id: payload.jti!, signedInAt: Number(payload.auth_time), expiresAt: payload.exp! };
      if (await this.db.one('select 1 from revoked_sessions where id = $1', [s.id])) return undefined;
      return s;
    } catch {
      return undefined;
    }
  }

  /** Issues a fresh token once half of the current one has passed. */
  async renew(reply: FastifyReply, s: Session) {
    if (s.expiresAt - now() < TOKEN_S / 2 && s.signedInAt + SHIFT_S > s.expiresAt) await this.issue(reply, s.person, s.id, s.signedInAt);
  }

  async end(reply: FastifyReply, s: Session | undefined) {
    if (s) await this.db.query('insert into revoked_sessions (id, expires_at) values ($1, $2) on conflict (id) do nothing', [s.id, new Date((s.signedInAt + SHIFT_S) * 1000)]);
    reply.header('set-cookie', `${this.cookie}=; ${this.flags}; Max-Age=0`);
  }

  private async issue(reply: FastifyReply, person: string, id: string, signedInAt: number) {
    const exp = Math.min(now() + TOKEN_S, signedInAt + SHIFT_S);
    const token = await new SignJWT({ auth_time: signedInAt })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(person).setJti(id).setIssuer(ISSUER).setAudience(AUDIENCE).setIssuedAt().setExpirationTime(exp)
      .sign(this.key);
    reply.header('set-cookie', `${this.cookie}=${token}; ${this.flags}; Max-Age=${exp - now()}`);
  }
}

const now = () => Math.floor(Date.now() / 1000);
