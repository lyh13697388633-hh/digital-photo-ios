const DEFAULTS = {
  provider: "dashscope",
  host: "https://ws-zz6qyyvsb8a0htde.cn-beijing.maas.aliyuncs.com",
  modelT2i: "qwen-image-2.1-turbo",
  modelI2i: "qwen-image-2.1-turbo",
  size: "1200*1600",
  freeQuota: 10,
  ipDailyLimit: 30,
  globalDailyLimit: 500,
  maxPromptChars: 500,
  maxReferenceMb: 10,
  ticketMessageChars: 1000,
  ticketDailyMessages: 20,
};

function num(raw: string | undefined, fallback: number): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export interface AiConfig {
  provider: string;
  apiKey: string;
  host: string;
  modelT2i: string;
  modelI2i: string;
  size: string;
  watermark: boolean;
  freeQuota: number;
  requireProvisioned: boolean;
  ipDailyLimit: number;
  globalDailyLimit: number;
  maxPromptChars: number;
  maxReferenceBytes: number;
  ticketMessageChars: number;
  ticketDailyMessages: number;
}

let cached: AiConfig | null = null;

export function aiConfig(): AiConfig {
  if (cached) return cached;
  cached = {
    provider: process.env.AI_PROVIDER ?? DEFAULTS.provider,
    apiKey: process.env.DASHSCOPE_API_KEY ?? "",
    host: (process.env.DASHSCOPE_HOST ?? DEFAULTS.host).replace(/\/+$/, ""),
    modelT2i: process.env.AI_MODEL_T2I ?? DEFAULTS.modelT2i,
    modelI2i: process.env.AI_MODEL_I2I ?? DEFAULTS.modelI2i,
    size: process.env.AI_IMAGE_SIZE ?? DEFAULTS.size,
    watermark: process.env.AI_WATERMARK === "true",
    freeQuota: num(process.env.AI_FREE_QUOTA, DEFAULTS.freeQuota),
    requireProvisioned: process.env.AI_REQUIRE_PROVISIONED === "true",
    ipDailyLimit: num(process.env.AI_IP_DAILY_LIMIT, DEFAULTS.ipDailyLimit),
    globalDailyLimit: num(process.env.AI_GLOBAL_DAILY_LIMIT, DEFAULTS.globalDailyLimit),
    maxPromptChars: num(process.env.AI_MAX_PROMPT_CHARS, DEFAULTS.maxPromptChars),
    maxReferenceBytes: num(process.env.AI_MAX_REFERENCE_MB, DEFAULTS.maxReferenceMb) * 1024 * 1024,
    ticketMessageChars: num(process.env.AI_TICKET_MESSAGE_CHARS, DEFAULTS.ticketMessageChars),
    ticketDailyMessages: num(process.env.AI_TICKET_DAILY_MESSAGES, DEFAULTS.ticketDailyMessages),
  };
  return cached;
}

export function resetAiConfigCache(): void {
  cached = null;
}
