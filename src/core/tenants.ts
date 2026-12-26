import type { Config } from '../config.js';
import type { Db } from '../db/index.js';
import { TmsClient } from '../tms/client.js';
import { decrypt, encrypt, sha } from './crypto.js';

/** A tenant is one TMS key: ours for the live pilot, or a tester's for the eval hooks. Keys are stored encrypted. */
export class Tenants {
  private clients = new Map<string, TmsClient>();
  constructor(
    private readonly db: Db,
    private readonly cfg: Config,
  ) {}

  async ensure(apiKey: string, mode: 'live' | 'eval'): Promise<string> {
    const id = sha(`tenant:${apiKey}`);
    await this.db.query('insert into tenants (id, mode, key_enc) values ($1, $2, $3) on conflict (id) do nothing', [id, mode, encrypt(this.cfg.appSecret, apiKey)]);
    // Keep the same client: it holds this key's rate limit window.
    if (!this.clients.has(id)) this.clients.set(id, this.make(apiKey));
    return id;
  }

  /** Our own sandbox key: the one we made on an earlier start, or a new one. Lets a fresh deployment run without a manual step. */
  async sandboxKey(): Promise<string> {
    const row = await this.db.one("select key_enc from tenants where mode = 'live' limit 1");
    if (row) return decrypt(this.cfg.appSecret, row.key_enc);
    const res = await fetch(`${this.cfg.tmsBaseUrl}/v1/sandbox/tenants`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'ndr-rescue' }),
      signal: AbortSignal.timeout(20_000),
    });
    const key = res.ok ? ((await res.json()) as { api_key?: string }).api_key : undefined;
    if (!key) throw new Error(`could not create a sandbox tenant (HTTP ${res.status})`);
    await this.ensure(key, 'live');
    return key;
  }

  async client(id: string): Promise<TmsClient> {
    const c = this.clients.get(id);
    if (c) return c;
    const row = await this.db.one('select key_enc from tenants where id = $1', [id]);
    if (!row) throw new Error('unknown tenant');
    const made = this.make(decrypt(this.cfg.appSecret, row.key_enc));
    this.clients.set(id, made);
    return made;
  }

  private make(apiKey: string) {
    return new TmsClient({ baseUrl: this.cfg.tmsBaseUrl, apiKey, rpm: this.cfg.tmsRpm, timeoutMs: this.cfg.tmsTimeoutMs });
  }
}
