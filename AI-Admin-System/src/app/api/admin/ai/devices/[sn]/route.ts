import { NextResponse } from "next/server";
import { AiCreditKind } from "@/generated/prisma/client";
import { listGrants } from "@/lib/ai/grant";
import { handleApiError } from "@/lib/api";
import { requireApiPermission } from "@/lib/auth/api-auth";
import { prisma } from "@/lib/prisma";
import { devicePatchSchema } from "@/lib/validators/ai";

function normalizeSn(raw: string) {
  const sn = decodeURIComponent(raw).trim().toUpperCase();
  if (!/^[A-Z0-9]{8,64}$/.test(sn)) throw new Error("NOT_FOUND");
  return sn;
}

export async function GET(request: Request, ctx: { params: Promise<{ sn: string }> }) {
  try {
    await requireApiPermission("ai:device:list");
    const sn = normalizeSn((await ctx.params).sn);
    const device = await prisma.aiDevice.findUnique({ where: { sn } });
    if (!device) throw new Error("NOT_FOUND");
    const grants = await listGrants(sn, 50);
    return NextResponse.json({
      device,
      grants: grants.map((item) => ({ ...item, createdAt: item.createdAt.toLocaleString("zh-CN") })),
    });
  } catch (error) {
    return handleApiError(error, "查询设备详情失败");
  }
}

/** 后台唯一的直接改额度入口之外，这里只管开关与备注，改次数必须走 grant 留痕。 */
export async function PATCH(request: Request, ctx: { params: Promise<{ sn: string }> }) {
  try {
    const user = await requireApiPermission("ai:device:update");
    const sn = normalizeSn((await ctx.params).sn);
    const body = devicePatchSchema.parse(await request.json());
    const existing = await prisma.aiDevice.findUnique({ where: { sn }, select: { id: true } });
    if (!existing) throw new Error("NOT_FOUND");

    const device = await prisma.aiDevice.update({
      where: { sn },
      data: {
        blocked: body.blocked,
        note: body.note ?? undefined,
        freeTotal: body.freeTotal,
      },
    });

    if (body.freeTotal !== undefined && body.freeTotal !== null) {
      await prisma.aiCreditGrant.create({
        data: {
          sn,
          kind: AiCreditKind.FREE,
          amount: 0,
          balanceAfter: Math.max(0, body.freeTotal - device.freeUsed),
          reason: `免费额度直接改为 ${body.freeTotal}`,
          operatorId: user.id,
          operator: user.username,
        },
      });
    }

    return NextResponse.json({ device });
  } catch (error) {
    return handleApiError(error, "更新设备失败");
  }
}
