import { NextResponse } from "next/server";
import { Prisma } from "@/generated/prisma/client";
import { aiConfig } from "@/lib/ai/config";
import { handleApiError } from "@/lib/api";
import { requireApiPermission } from "@/lib/auth/api-auth";
import { prisma } from "@/lib/prisma";

function fmt(value: Date | null) {
  return value ? value.toLocaleString("zh-CN") : null;
}

/** 设备台账：卖出总量看 provisioned/activated，实际用 AI 的看 used。 */
export async function GET(request: Request) {
  try {
    await requireApiPermission("ai:device:list");

    const { searchParams } = new URL(request.url);
    const page = Math.max(1, Number.parseInt(searchParams.get("page") || "1", 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(searchParams.get("pageSize") || "20", 10) || 20));
    const q = searchParams.get("q")?.trim();
    const state = searchParams.get("state")?.trim();

    const where: Prisma.AiDeviceWhereInput = {};
    if (q) where.sn = { contains: q.toUpperCase() };
    if (state === "ACTIVATED") where.activatedAt = { not: null };
    if (state === "UNACTIVATED") where.activatedAt = null;
    if (state === "BLOCKED") where.blocked = true;
    if (state === "UNPROVISIONED") where.provisioned = false;
    if (state === "PAID") where.paidTotal = { gt: 0 };

    const defaultFree = aiConfig().freeQuota;
    // The four cards are always global; the filtered count belongs to 共 N 条记录, so a
    // search box never makes the ledger look smaller than it is.
    const [total, list, all, activated, blocked, paidSum, freeSum] = await Promise.all([
      prisma.aiDevice.count({ where }),
      prisma.aiDevice.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: [{ lastSeenAt: "desc" }, { id: "desc" }],
      }),
      prisma.aiDevice.count(),
      prisma.aiDevice.count({ where: { activatedAt: { not: null } } }),
      prisma.aiDevice.count({ where: { blocked: true } }),
      prisma.aiDevice.aggregate({ _sum: { paidTotal: true } }),
      prisma.aiDevice.aggregate({ _sum: { freeTotal: true } }),
    ]);

    const rows = list.map((device) => {
      const freeTotal = device.freeTotal ?? defaultFree;
      const freeRemaining = Math.max(0, freeTotal - device.freeUsed);
      const paidRemaining = Math.max(0, device.paidTotal - device.paidUsed);
      return {
        sn: device.sn,
        provisioned: device.provisioned,
        batchNo: device.batchNo,
        activatedAt: fmt(device.activatedAt),
        lastSeenAt: fmt(device.lastSeenAt),
        lastIp: device.lastIp,
        boardModel: device.boardModel,
        screenModel: device.screenModel,
        firmware: device.firmware,
        appVersion: device.appVersion,
        freeTotal,
        freeTotalOverridden: device.freeTotal !== null,
        freeUsed: device.freeUsed,
        paidTotal: device.paidTotal,
        paidUsed: device.paidUsed,
        freeRemaining,
        paidRemaining,
        remaining: freeRemaining + paidRemaining,
        blocked: device.blocked,
        note: device.note,
        grantCount: 0,
      };
    });

    const sns = rows.map((row) => row.sn);
    const grants = sns.length
      ? await prisma.aiCreditGrant.groupBy({ by: ["sn"], where: { sn: { in: sns } }, _count: { _all: true } })
      : [];
    const grantMap = new Map(grants.map((item) => [item.sn, item._count._all]));
    for (const row of rows) row.grantCount = grantMap.get(row.sn) ?? 0;

    return NextResponse.json({
      total,
      page,
      pageSize,
      defaultFree,
      list: rows,
      stats: {
        all,
        activated,
        blocked,
        paidTotal: paidSum._sum.paidTotal ?? 0,
        // free_total is nullable by design, so a plain sum would understate the ledger.
        freeTotal: freeSum._sum.freeTotal ?? 0,
      },
    });
  } catch (error) {
    return handleApiError(error, "查询设备台账失败");
  }
}
