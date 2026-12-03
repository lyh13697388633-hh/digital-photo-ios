import { NextResponse } from "next/server";
import { AiCreditKind, AiMessageAuthor, AiTicketStatus } from "@/generated/prisma/client";
import { applyGrant } from "@/lib/ai/grant";
import { handleApiError } from "@/lib/api";
import { requireApiPermission } from "@/lib/auth/api-auth";
import { prisma } from "@/lib/prisma";
import { ticketReplySchema } from "@/lib/validators/ai";

/**
 * Replying and adding credits is one action because that is what support actually does:
 * the customer asked for credits, the reply is the receipt. The grant row is linked to
 * the message so the thread shows which reply carried the money.
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireApiPermission("ai:ticket:reply");
    const id = Number((await ctx.params).id);
    const body = ticketReplySchema.parse(await request.json());

    const ticket = await prisma.aiTicket.findUnique({ where: { id } });
    if (!ticket) throw new Error("NOT_FOUND");

    let grantId: number | null = null;
    let balanceAfter: number | null = null;
    if (body.grant) {
      const result = await applyGrant({
        sn: ticket.sn,
        kind: body.grant.kind === "FREE" ? AiCreditKind.FREE : AiCreditKind.PAID,
        amount: body.grant.amount,
        reason: `工单 #${ticket.id}：${body.grant.reason}`,
        operator: { id: user.id, username: user.username },
      });
      grantId = result.grant.id;
      balanceAfter = result.balanceAfter;
    }

    const message = await prisma.aiTicketMessage.create({
      data: { ticketId: ticket.id, author: AiMessageAuthor.SUPPORT, authorId: user.id, content: body.content, grantId },
    });
    await prisma.aiTicket.update({
      where: { id: ticket.id },
      data: { lastMessageAt: new Date(), lastStaffReplyAt: new Date(), status: AiTicketStatus.REPLIED },
    });

    return NextResponse.json({
      message: { ...message, createdAt: message.createdAt.toLocaleString("zh-CN") },
      grantId,
      balanceAfter,
    });
  } catch (error) {
    return handleApiError(error, "回复失败");
  }
}
