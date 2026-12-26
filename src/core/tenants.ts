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
    this.clients.set(id, this.make(apiKey));
    return id;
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
