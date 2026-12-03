import { NextResponse } from "next/server";
import { AiMessageAuthor, AiTicketStatus, Prisma } from "@/generated/prisma/client";
import { handleApiError } from "@/lib/api";
import { requireApiPermission } from "@/lib/auth/api-auth";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request) {
  try {
    await requireApiPermission("ai:ticket:list");

    const { searchParams } = new URL(request.url);
    const page = Math.max(1, Number.parseInt(searchParams.get("page") || "1", 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(searchParams.get("pageSize") || "20", 10) || 20));
    const status = searchParams.get("status")?.trim();
    const q = searchParams.get("q")?.trim();

    const where: Prisma.AiTicketWhereInput = {};
    if (status) where.status = status as AiTicketStatus;
    if (q) where.sn = { contains: q.toUpperCase() };

    const [total, waiting, tickets] = await Promise.all([
      prisma.aiTicket.count({ where }),
      prisma.aiTicket.count({ where: { status: AiTicketStatus.OPEN } }),
      prisma.aiTicket.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
        include: { messages: { orderBy: { createdAt: "desc" }, take: 1, select: { content: true, author: true } } },
      }),
    ]);

    const ids = tickets.map((ticket) => ticket.id);
    const unread = ids.length
      ? await prisma.aiTicketMessage.groupBy({
          by: ["ticketId"],
          where: { ticketId: { in: ids }, author: AiMessageAuthor.USER, createdAt: { gt: new Date(Date.now() - 7 * 864e5) } },
          _count: { _all: true },
        })
      : [];
    const unreadMap = new Map(unread.map((item) => [item.ticketId, item._count._all]));

    return NextResponse.json({
      total,
      page,
      pageSize,
      waiting,
      list: tickets.map((ticket) => ({
        id: ticket.id,
        sn: ticket.sn,
        status: ticket.status,
        locale: ticket.locale,
        appVersion: ticket.appVersion,
        createdAt: ticket.createdAt.toLocaleString("zh-CN"),
        lastMessageAt: ticket.lastMessageAt.toLocaleString("zh-CN"),
        lastStaffReplyAt: ticket.lastStaffReplyAt ? ticket.lastStaffReplyAt.toLocaleString("zh-CN") : null,
        lastMessage: ticket.messages[0]?.content.slice(0, 60) ?? "",
        lastAuthor: ticket.messages[0]?.author ?? null,
        userMessages: unreadMap.get(ticket.id) ?? 0,
      })),
    });
  } catch (error) {
    return handleApiError(error, "查询客服会话失败");
  }
}
