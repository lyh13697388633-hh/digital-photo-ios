import { AiTaskStatus } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { aiConfig } from "./config";
import { AiError } from "./types";

/**
 * The free allowance is a lifetime-per-install count, so it has to survive a restart:
 * an in-memory counter would hand every device its 10 images back on every deploy.
 */
const PENDING_TTL_MS = 10 * 60 * 1000;

/** China Standard Time is UTC+8 year-round, no daylight saving. */
function shanghaiDayStart(): Date {
  const stamp = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [y, m, d] = stamp.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) - 8 * 60 * 60 * 1000);
}

/**
 * A row only blocks the user's allowance while it can still become a picture:
 * SUCCEEDED forever, PENDING until the App stops polling it. A failed or abandoned
 * task releases its slot, so a moderation rejection or an upstream hiccup is free.
 */
function occupies(deviceId: string) {
  return {
    deviceId,
    OR: [
      { status: AiTaskStatus.SUCCEEDED },
      { status: AiTaskStatus.PENDING, createdAt: { gte: new Date(Date.now() - PENDING_TTL_MS) } },
    ],
  };
}

export interface QuotaState {
  used: number;
  limit: number;
  remaining: number;
}

export async function peekQuota(deviceId: string): Promise<QuotaState> {
  const limit = aiConfig().freeQuota;
  const used = await prisma.aiGeneration.count({ where: occupies(deviceId) });
  return { used, limit, remaining: Math.max(0, limit - used) };
}

/**
 * Three caps, cheapest failure first:
 * - the device's own free allowance (the product rule);
 * - per source IP per day, because a scripted client mints a fresh deviceId per request;
 * - global per day, so an unexpected spike cannot drain the account balance.
 */
export async function assertQuota(deviceId: string, ip: string | null): Promise<void> {
  const cfg = aiConfig();
  const dayStart = shanghaiDayStart();

  const [used, byIp, byDay] = await Promise.all([
    prisma.aiGeneration.count({ where: occupies(deviceId) }),
    ip ? prisma.aiGeneration.count({ where: { ip, createdAt: { gte: dayStart } } }) : Promise.resolve(0),
    prisma.aiGeneration.count({ where: { createdAt: { gte: dayStart } } }),
  ]);

  if (used >= cfg.freeQuota) {
    throw new AiError("QuotaExceeded", `free allowance of ${cfg.freeQuota} images used`, 403);
  }
  if (byIp >= cfg.ipDailyLimit) {
    throw new AiError("ServiceFull", "ip daily limit reached", 429);
  }
  if (byDay >= cfg.globalDailyLimit) {
    throw new AiError("ServiceFull", "service daily capacity reached", 429);
  }
}

export async function recordGeneration(input: {
  deviceId: string;
  ip: string | null;
  provider: string;
  model: string;
  upstreamTaskId: string;
}): Promise<void> {
  await prisma.aiGeneration.create({ data: { ...input, status: AiTaskStatus.PENDING } });
}

/** The App sees an opaque id, so the ledger is matched on the vendor's own task id. */
export async function settleGeneration(upstreamTaskId: string, succeeded: boolean): Promise<void> {
  await prisma.aiGeneration.updateMany({
    where: { upstreamTaskId, status: AiTaskStatus.PENDING },
    data: { status: succeeded ? AiTaskStatus.SUCCEEDED : AiTaskStatus.FAILED },
  });
}
