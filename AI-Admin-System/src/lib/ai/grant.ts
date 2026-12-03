import { AiCreditKind } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { aiConfig } from "./config";
import { ensureDevice } from "./device";

export interface GrantOperator {
  id: number;
  username: string;
}

/**
 * A balance that moved without a recorded author and reason is exactly what a recharge
 * dispute cannot survive, so the audit row is mandatory rather than optional.
 * NULL free_total means "follow the global default", which a free grant has to
 * materialise into a number before it can add to it.
 */
export async function applyGrant(input: {
  sn: string;
  kind: AiCreditKind;
  amount: number;
  reason: string;
  operator: GrantOperator;
}) {
  await ensureDevice(input.sn);
  const defaultFree = aiConfig().freeQuota;

  const affected =
    input.kind === AiCreditKind.FREE
      ? await prisma.$executeRaw`UPDATE ai_device
          SET free_total = GREATEST(COALESCE(free_total, ${defaultFree}) + ${input.amount}, 0), updated_at = NOW(3)
          WHERE sn = ${input.sn}`
      : await prisma.$executeRaw`UPDATE ai_device
          SET paid_total = GREATEST(paid_total + ${input.amount}, 0), updated_at = NOW(3)
          WHERE sn = ${input.sn}`;

  if (affected !== 1) {
    throw new Error("NOT_FOUND");
  }

  const device = await prisma.aiDevice.findUniqueOrThrow({
    where: { sn: input.sn },
    select: { freeTotal: true, freeUsed: true, paidTotal: true, paidUsed: true },
  });
  const balanceAfter =
    input.kind === AiCreditKind.FREE
      ? Math.max(0, (device.freeTotal ?? defaultFree) - device.freeUsed)
      : Math.max(0, device.paidTotal - device.paidUsed);

  const grant = await prisma.aiCreditGrant.create({
    data: {
      sn: input.sn,
      kind: input.kind,
      amount: input.amount,
      balanceAfter,
      reason: input.reason,
      operatorId: input.operator.id,
      operator: input.operator.username,
    },
  });

  return { device, grant, balanceAfter };
}

export async function listGrants(sn: string, take = 20) {
  return prisma.aiCreditGrant.findMany({
    where: { sn },
    orderBy: { createdAt: "desc" },
    take,
    select: { id: true, kind: true, amount: true, balanceAfter: true, reason: true, operator: true, createdAt: true },
  });
}
