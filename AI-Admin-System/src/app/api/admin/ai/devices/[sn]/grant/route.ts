import { NextResponse } from "next/server";
import { AiCreditKind } from "@/generated/prisma/client";
import { applyGrant } from "@/lib/ai/grant";
import { handleApiError } from "@/lib/api";
import { requireApiPermission } from "@/lib/auth/api-auth";
import { prisma } from "@/lib/prisma";
import { grantSchema } from "@/lib/validators/ai";

/** 加次数必须留痕：操作人、数量、原因，缺一不可。 */
export async function POST(request: Request, ctx: { params: Promise<{ sn: string }> }) {
  try {
    const user = await requireApiPermission("ai:device:grant");
    const sn = decodeURIComponent((await ctx.params).sn).trim().toUpperCase();
    if (!/^[A-Z0-9]{8,64}$/.test(sn)) throw new Error("NOT_FOUND");

    const body = grantSchema.parse(await request.json());
    const result = await applyGrant({
      sn,
      kind: body.kind === AiCreditKind.FREE ? AiCreditKind.FREE : AiCreditKind.PAID,
      amount: body.amount,
      reason: body.reason,
      operator: { id: user.id, username: user.username },
    });
    console.info(`[ai] grant sn=${sn} kind=${body.kind} amount=${body.amount} by=${user.username}`);

    return NextResponse.json({
      balanceAfter: result.balanceAfter,
      grants: (await prisma.aiCreditGrant.findMany({ where: { sn }, orderBy: { createdAt: "desc" }, take: 20 })).map(
        (item) => ({ ...item, createdAt: item.createdAt.toLocaleString("zh-CN") }),
      ),
    });
  } catch (error) {
    return handleApiError(error, "调整额度失败");
  }
}
