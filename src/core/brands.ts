import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { BrandConfig } from '../agent/policy.js';
import type { Db } from '../db/index.js';

export const BrandSchema = z.object({
  tone: z.enum(['friendly', 'formal']),
  languages: z.array(z.enum(['en', 'hinglish', 'hi', 'ta'])).min(1),
  allowedActions: z.array(z.enum(['reattempt', 'address', 'prepaid', 'rto'])),
  opsContact: z.string().min(3).max(120),
  voiceCall: z.boolean(),
});
const file = JSON.parse(readFileSync(new URL('../../config/brands.json', import.meta.url), 'utf8')) as Record<string, object>;

/** Defaults, then config/brands.json, then changes made in the ops console. */
export class Brands {
  private overrides = new Map<string, object>();
  constructor(private readonly db: Db) {}

  async load() {
    for (const r of await this.db.query('select brand, config from brand_overrides')) this.overrides.set(r.brand, r.config);
  }
  get(brand: string): BrandConfig {
    return { brand, ...BrandSchema.parse({ ...file.default, ...file[brand], ...this.overrides.get(brand) }) };
  }
  async set(brand: string, input: unknown): Promise<BrandConfig> {
    const config = BrandSchema.parse(input);
    await this.db.query(
      `insert into brand_overrides (brand, config) values ($1, $2)
       on conflict (brand) do update set config = excluded.config, updated_at = now()`,
      [brand, JSON.stringify(config)],
    );
    this.overrides.set(brand, config);
    return this.get(brand);
  }
}
