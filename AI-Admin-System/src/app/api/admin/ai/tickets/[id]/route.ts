import { NextResponse } from "next/server";
import { aiConfig } from "@/lib/ai/config";
import { handleApiError } from "@/lib/api";
import { requireApiPermission } from "@/lib/auth/api-auth";
import { prisma } from "@/lib/prisma";
import { ticketStatusSchema } from "@/lib/validators/ai";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireApiPermission("ai:ticket:list");
    const id = Number((await ctx.params).id);
    const ticket = await prisma.aiTicket.findUnique({
      where: { id },
      include: { messages: { orderBy: { createdAt: "asc" } } },
    });
    if (!ticket) throw new Error("NOT_FOUND");

    const device = await prisma.aiDevice.findUnique({ where: { sn: ticket.sn } });
    const grants = await prisma.aiCreditGrant.findMany({ where: { sn: ticket.sn }, orderBy: { createdAt: "desc" }, take: 20 });
    const defaultFree = aiConfig().freeQuota;
    const freeTotal = device?.freeTotal ?? defaultFree;

    return NextResponse.json({
      ticket: {
        id: ticket.id,
        sn: ticket.sn,
        status: ticket.status,
        locale: ticket.locale,
        appVersion: ticket.appVersion,
        ip: ticket.ip,
        createdAt: ticket.createdAt.toLocaleString("zh-CN"),
        lastStaffReplyAt: ticket.lastStaffReplyAt ? ticket.lastStaffReplyAt.toLocaleString("zh-CN") : null,
        messages: ticket.messages.map((message) => ({
          id: message.id,
          author: message.author,
          content: message.content,
          grantId: message.grantId,
          createdAt: message.createdAt.toLocaleString("zh-CN"),
        })),
      },
      quota: device
        ? {
            freeTotal,
            freeUsed: device.freeUsed,
            paidTotal: device.paidTotal,
            paidUsed: device.paidUsed,
            freeRemaining: Math.max(0, freeTotal - device.freeUsed),
            paidRemaining: Math.max(0, device.paidTotal - device.paidUsed),
            blocked: device.blocked,
            provisioned: device.provisioned,
            firmware: device.firmware,
            boardModel: device.boardModel,
          }
        : null,
      grants: grants.map((item) => ({ ...item, createdAt: item.createdAt.toLocaleString("zh-CN") })),
    });
  } catch (error) {
    return handleApiError(error, "查询会话详情失败");
  }
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireApiPermission("ai:ticket:reply");
    const id = Number((await ctx.params).id);
    const body = ticketStatusSchema.parse(await request.json());
    const ticket = await prisma.aiTicket.update({
      where: { id },
      data: { status: body.status, closedAt: body.status === "CLOSED" ? new Date() : null },
    });
    return NextResponse.json({ id: ticket.id, status: ticket.status });
  } catch (error) {
    return handleApiError(error, "更新会话状态失败");
  }
}
