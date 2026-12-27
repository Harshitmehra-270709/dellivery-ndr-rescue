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
  /** Without a key, create a sandbox tenant on first start and keep using it. */
  tmsSandbox: boolean;
  tmsRpm: number;
  tmsTimeoutMs: number;
  /** How long one customer turn may spend retrying a TMS write before it continues in the background. */
  tmsTurnBudgetMs: number;
  pollIntervalMs: number;
  maxNewConversationsPerPoll: number;
  reminderAfterMs: number;
  escalateAfterMs: number;
  /** Calls our own public address often enough that a free host does not put the service to sleep. */
  keepAwake: boolean;
  evalHooks: boolean;
  opsPassword?: string;
  appSecret: string;
  webhookSecret?: string;
  geminiApiKey?: string;
  /** Comma-separated: the next one is asked when the first is slow or fails. */
  geminiModel: string;
  geminiBaseUrl: string;
  llmTimeoutMs: number;
  inrPerUsd: number;
  llmInputUsdPerM: number;
  llmOutputUsdPerM: number;
  /** Estimate of what each message we send would cost on WhatsApp. Web chat itself is free. */
  whatsappInrPerMessage: number;
  /** Model calls allowed in any 24 hours, and in one conversation. Past either, the rules answer alone. */
  llmDailyLimit: number;
  llmPerConversation: number;
  /** The header our proxy always overwrites with the caller's address. */
  clientIpHeader?: string;
  twilio?: { sid: string; token: string; from: string };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  if (production && !env.APP_SECRET) throw new Error('APP_SECRET is required in production');
  if (production && !env.OPS_PASSWORD) throw new Error('OPS_PASSWORD is required in production');
  const port = int(env.PORT, 8080);
  return {
    port,
    publicUrl: (env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${port}`).replace(/\/$/, ''),
    databaseUrl: env.DATABASE_URL,
    dataDir: env.DATA_DIR,
    tmsBaseUrl: (env.TMS_BASE_URL ?? 'https://d2fx6o52qv8n2b.cloudfront.net').replace(/\/$/, ''),
    tmsApiKey: env.TMS_API_KEY,
    tmsSandbox: bool(env.TMS_SANDBOX),
    tmsRpm: int(env.TMS_RPM, 28),
    tmsTimeoutMs: int(env.TMS_TIMEOUT_MS, 8_000),
    tmsTurnBudgetMs: int(env.TMS_TURN_BUDGET_MS, 25_000),
    pollIntervalMs: int(env.POLL_INTERVAL_MS, 5 * 60_000),
    maxNewConversationsPerPoll: int(env.MAX_NEW_CONVERSATIONS_PER_POLL, 25),
    reminderAfterMs: int(env.REMINDER_AFTER_MINUTES, 120) * 60_000,
    escalateAfterMs: int(env.ESCALATE_AFTER_MINUTES, 120) * 60_000,
    keepAwake: bool(env.KEEP_AWAKE),
    evalHooks: bool(env.EVAL_HOOKS),
    opsPassword: env.OPS_PASSWORD,
    appSecret: env.APP_SECRET ?? randomBytes(32).toString('hex'),
    webhookSecret: env.WEBHOOK_SECRET,
    // Keys pasted into a web form often carry spaces or quotes.
    geminiApiKey: env.GEMINI_API_KEY?.trim().replace(/^["']|["']$/g, '') || undefined,
    geminiModel: env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite,gemini-3.1-flash-lite',
    geminiBaseUrl: env.GEMINI_BASE_URL ?? 'https://generativelanguage.googleapis.com/v1beta',
    llmTimeoutMs: int(env.LLM_TIMEOUT_MS, 6_000),
    inrPerUsd: int(env.INR_PER_USD, 90),
    llmInputUsdPerM: int(env.LLM_INPUT_USD_PER_M, 0.3),
    llmOutputUsdPerM: int(env.LLM_OUTPUT_USD_PER_M, 2.5),
    llmDailyLimit: int(env.LLM_DAILY_LIMIT, 3_000),
    llmPerConversation: int(env.LLM_PER_CONVERSATION, 25),
    // Render sits behind Cloudflare, which sets this itself and drops any copy the caller sends.
    clientIpHeader: (env.CLIENT_IP_HEADER ?? (env.RENDER ? 'cf-connecting-ip' : undefined))?.toLowerCase(),
    whatsappInrPerMessage: int(env.WHATSAPP_INR_PER_MESSAGE, 0.145),
    twilio:
      env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM
        ? { sid: env.TWILIO_ACCOUNT_SID, token: env.TWILIO_AUTH_TOKEN, from: env.TWILIO_FROM }
        : undefined,
  };
}
