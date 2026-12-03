import { AiCreditKind, AiTaskStatus } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { ensureDevice } from "./device";
import { aiConfig } from "./config";
import { AiError } from "./types";

/**
 * A reservation is held while the App polls. An install killed mid-generation never
 * settles, so the row expires and its credit goes back; without this a crash would
 * quietly burn a paid credit.
 */
const RESERVATION_TTL_MS = 10 * 60 * 1000;
const SWEEP_LIMIT = 20;

/** China Standard Time is UTC+8 year-round, no daylight saving. */
function shanghaiDayStart(): Date {
  const stamp = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [y, m, d] = stamp.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) - 8 * 60 * 1000);
}

export type QuotaReason = "OK" | "NO_DEVICE" | "BLOCKED" | "UNPROVISIONED" | "EXHAUSTED";

export interface QuotaState {
  limit: number;
  used: number;
  remaining: number;
  freeRemaining: number;
  paidRemaining: number;
  canUse: boolean;
  reason: QuotaReason;
}

interface Ledger {
  freeTotal: number | null;
  freeUsed: number;
  paidTotal: number;
  paidUsed: number;
  blocked: boolean;
  provisioned: boolean;
}

/**
 * `limit`, `used` and `remaining` stay as totals of both buckets so builds already in
 * the field keep rendering a number instead of breaking on a renamed field.
 */
export function stateOf(sn: string | null, d: Ledger | null): QuotaState {
  const cfg = aiConfig();
  if (!sn) {
    return {
      limit: cfg.freeQuota,
      used: 0,
      remaining: 0,
      freeRemaining: 0,
      paidRemaining: 0,
      canUse: false,
      reason: "NO_DEVICE",
    };
  }
  const freeTotal = d?.freeTotal ?? cfg.freeQuota;
  const freeUsed = d?.freeUsed ?? 0;
  const paidTotal = d?.paidTotal ?? 0;
  const paidUsed = d?.paidUsed ?? 0;
  const freeRemaining = Math.max(0, freeTotal - freeUsed);
  const paidRemaining = Math.max(0, paidTotal - paidUsed);
  const remaining = freeRemaining + paidRemaining;
  const reason: QuotaReason = d?.blocked
    ? "BLOCKED"
    : cfg.requireProvisioned && !d?.provisioned
      ? "UNPROVISIONED"
      : remaining >= 1
        ? "OK"
        : "EXHAUSTED";
  return {
    limit: freeTotal + paidTotal,
    used: freeUsed + paidUsed,
    remaining,
    freeRemaining,
    paidRemaining,
    canUse: reason === "OK",
    reason,
  };
}

export async function peekQuota(sn: string | null): Promise<QuotaState> {
  if (!sn) return stateOf(null, null);
  await sweepStale(sn);
  const device = await prisma.aiDevice.findUnique({ where: { sn } });
  return stateOf(sn, device);
}

/**
 * Releases reservations the App abandoned. The guarded flip makes the sweep idempotent:
 * only the caller that actually moves PENDING off the row gives the credit back.
 */
async function sweepStale(sn: string): Promise<void> {
  const stale = await prisma.aiGeneration.findMany({
    where: { sn, status: AiTaskStatus.PENDING, createdAt: { lt: new Date(Date.now() - RESERVATION_TTL_MS) } },
    select: { id: true, billing: true },
    take: SWEEP_LIMIT,
  });
  for (const row of stale) {
    const flipped = await prisma.aiGeneration.updateMany({
      where: { id: row.id, status: AiTaskStatus.PENDING },
      data: { status: AiTaskStatus.FAILED },
    });
    if (flipped.count === 1) await release(sn, row.billing ?? AiCreditKind.FREE);
  }
}

/**
 * One guarded UPDATE per bucket is the whole concurrency story: the serial is a single
 * row, so two tabs cannot both read "1 left" and both draw it the way a
 * count-then-insert pair would. Free credit is spent before paid credit.
 */
async function take(sn: string, kind: AiCreditKind): Promise<number> {
  const defaultFree = aiConfig().freeQuota;
  if (kind === AiCreditKind.FREE) {
    return prisma.$executeRaw`UPDATE ai_device SET free_used = free_used + 1, updated_at = NOW(3)
      WHERE sn = ${sn} AND blocked = 0 AND free_used < COALESCE(free_total, ${defaultFree})`;
  }
  return prisma.$executeRaw`UPDATE ai_device SET paid_used = paid_used + 1, updated_at = NOW(3)
    WHERE sn = ${sn} AND blocked = 0 AND paid_used < paid_total`;
}

async function release(sn: string, kind: AiCreditKind): Promise<void> {
  if (kind === AiCreditKind.FREE) {
    await prisma.$executeRaw`UPDATE ai_device SET free_used = GREATEST(free_used - 1, 0), updated_at = NOW(3) WHERE sn = ${sn}`;
    return;
  }
  await prisma.$executeRaw`UPDATE ai_device SET paid_used = GREATEST(paid_used - 1, 0), updated_at = NOW(3) WHERE sn = ${sn}`;
}

/**
 * Three caps, cheapest failure first:
 * - the frame's own allowance (the product rule);
 * - per source IP per day, because a scripted client mints a fresh serial per request;
 * - global per day, so a spike cannot drain the vendor balance.
 * Returns the bucket charged; the caller must settle or release it.
 */
export async function reserveCredit(input: {
  sn: string | null;
  ip: string | null;
}): Promise<AiCreditKind> {
  const cfg = aiConfig();
  if (!input.sn) throw new AiError("NoDevice", "pair a frame before generating", 403);

  await ensureDevice(input.sn, { ip: input.ip });
  const state = await peekQuota(input.sn);
  if (state.reason === "BLOCKED") throw new AiError("DeviceBlocked", "this frame is blocked", 403);
  if (state.reason === "UNPROVISIONED") {
    throw new AiError("Unprovisioned", "serial not on the shipped list", 403);
  }

  const dayStart = shanghaiDayStart();
  const [byIp, byDay] = await Promise.all([
    input.ip
      ? prisma.aiGeneration.count({ where: { ip: input.ip, createdAt: { gte: dayStart } } })
      : Promise.resolve(0),
    prisma.aiGeneration.count({ where: { createdAt: { gte: dayStart } } }),
  ]);
  if (byIp >= cfg.ipDailyLimit) throw new AiError("ServiceFull", "ip daily limit reached", 429);
  if (byDay >= cfg.globalDailyLimit) throw new AiError("ServiceFull", "service daily capacity reached", 429);

  if (state.freeRemaining >= 1 && (await take(input.sn, AiCreditKind.FREE)) === 1) return AiCreditKind.FREE;
  if (state.paidRemaining >= 1 && (await take(input.sn, AiCreditKind.PAID)) === 1) return AiCreditKind.PAID;
  throw new AiError("QuotaExhausted", "free and paid allowance used", 403);
}

export async function recordGeneration(input: {
  deviceId: string;
  sn: string | null;
  billing: AiCreditKind;
  ip: string | null;
  provider: string;
  model: string;
  upstreamTaskId: string;
}): Promise<void> {
  await prisma.aiGeneration.create({ data: { ...input, status: AiTaskStatus.PENDING } });
}

/** Giving a reservation back must be as sure-footed as taking one: never below zero. */
export async function cancelReservation(sn: string | null, billing: AiCreditKind): Promise<void> {
  if (sn) await release(sn, billing);
}

/** The App sees an opaque id, so the ledger is matched on the vendor's own task id. */
export async function settleGeneration(upstreamTaskId: string, succeeded: boolean): Promise<void> {
  const row = await prisma.aiGeneration.findUnique({
    where: { upstreamTaskId },
    select: { id: true, sn: true, billing: true, status: true },
  });
  if (!row || row.status !== AiTaskStatus.PENDING) return;
  const flipped = await prisma.aiGeneration.updateMany({
    where: { id: row.id, status: AiTaskStatus.PENDING },
    data: { status: succeeded ? AiTaskStatus.SUCCEEDED : AiTaskStatus.FAILED },
  });
  if (flipped.count === 1 && !succeeded && row.sn) {
    await release(row.sn, row.billing ?? AiCreditKind.FREE);
  }
}
