import { randomBytes } from 'node:crypto';

const int = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);
const bool = (v: string | undefined) => v === '1' || v?.toLowerCase() === 'true';

export interface Config {
  port: number;
  publicUrl: string;
  databaseUrl?: string;
  dataDir?: string;
  tmsBaseUrl: string;
  tmsApiKey?: string;
  tmsRpm: number;
  tmsTimeoutMs: number;
  /** How long one customer turn may spend retrying a TMS write before it continues in the background. */
  tmsTurnBudgetMs: number;
  pollIntervalMs: number;
  maxNewConversationsPerPoll: number;
  reminderAfterMs: number;
  escalateAfterMs: number;
  evalHooks: boolean;
  opsPassword?: string;
  appSecret: string;
  webhookSecret?: string;
  geminiApiKey?: string;
  /** Comma-separated: the first is used, the next is the fallback when it fails or times out. */
  geminiModel: string;
  geminiBaseUrl: string;
  llmTimeoutMs: number;
  inrPerUsd: number;
  llmInputUsdPerM: number;
  llmOutputUsdPerM: number;
  whatsappInrPerConversation: number;
  twilio?: { sid: string; token: string; from: string };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  if (production && !env.APP_SECRET) throw new Error('APP_SECRET is required in production');
  if (production && !env.OPS_PASSWORD) throw new Error('OPS_PASSWORD is required in production');
  const port = int(env.PORT, 8080);
  return {
    port,
    publicUrl: (env.PUBLIC_URL ?? (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : `http://localhost:${port}`)).replace(/\/$/, ''),
    databaseUrl: env.DATABASE_URL,
    dataDir: env.DATA_DIR,
    tmsBaseUrl: (env.TMS_BASE_URL ?? 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/$/, ''),
    tmsApiKey: env.TMS_API_KEY,
    tmsRpm: int(env.TMS_RPM, 28),
    tmsTimeoutMs: int(env.TMS_TIMEOUT_MS, 8_000),
    tmsTurnBudgetMs: int(env.TMS_TURN_BUDGET_MS, 25_000),
    pollIntervalMs: int(env.POLL_INTERVAL_MS, 5 * 60_000),
    maxNewConversationsPerPoll: int(env.MAX_NEW_CONVERSATIONS_PER_POLL, 25),
    reminderAfterMs: int(env.REMINDER_AFTER_MINUTES, 120) * 60_000,
    escalateAfterMs: int(env.ESCALATE_AFTER_MINUTES, 120) * 60_000,
    evalHooks: bool(env.EVAL_HOOKS),
    opsPassword: env.OPS_PASSWORD,
    appSecret: env.APP_SECRET ?? randomBytes(32).toString('hex'),
    webhookSecret: env.WEBHOOK_SECRET,
    geminiApiKey: env.GEMINI_API_KEY,
    geminiModel: env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite,gemini-3.6-flash',
    geminiBaseUrl: env.GEMINI_BASE_URL ?? 'https://generativelanguage.googleapis.com/v1beta',
    llmTimeoutMs: int(env.LLM_TIMEOUT_MS, 6_000),
    inrPerUsd: int(env.INR_PER_USD, 90),
    llmInputUsdPerM: int(env.LLM_INPUT_USD_PER_M, 0.3),
    llmOutputUsdPerM: int(env.LLM_OUTPUT_USD_PER_M, 2.5),
    whatsappInrPerConversation: int(env.WHATSAPP_INR_PER_CONVERSATION, 0),
    twilio:
      env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM
        ? { sid: env.TWILIO_ACCOUNT_SID, token: env.TWILIO_AUTH_TOKEN, from: env.TWILIO_FROM }
        : undefined,
  };
}
