import { randomBytes } from "node:crypto";
import { AiMessageAuthor, AiTicketStatus, type AiTicket } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { aiConfig } from "./config";
import { ensureDevice } from "./device";
import { AiError } from "./types";

/** Control characters would reach the staff inbox verbatim; newlines and tabs stay. */
function clean(raw: string): string {
  return raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
}

function acceptMessage(raw: unknown): string {
  const text = typeof raw === "string" ? clean(raw) : "";
  if (!text) throw new AiError("InvalidRequest", "message is empty", 400);
  if (text.length > aiConfig().ticketMessageChars) {
    throw new AiError("InvalidRequest", "message too long", 400);
  }
  return text;
}

export interface TicketView {
  id: number;
  sn: string;
  status: AiTicketStatus;
  token: string;
  lastStaffReplyAt: Date | null;
  messages: Array<{ id: number; author: AiMessageAuthor; content: string; createdAt: Date }>;
}

function toView(ticket: AiTicket, messages: TicketView["messages"]): TicketView {
  return {
    id: ticket.id,
    sn: ticket.sn,
    status: ticket.status,
    token: ticket.token,
    lastStaffReplyAt: ticket.lastStaffReplyAt,
    messages,
  };
}

const messageSelect = {
  select: { id: true, author: true, content: true, createdAt: true },
  orderBy: { createdAt: "asc" as const },
};

/**
 * One live thread per install: a customer who keeps writing gets replies in the same
 * conversation instead of an inbox full of unrelated tickets for the same frame.
 */
export async function openTicket(input: {
  sn: string;
  deviceId: string;
  content: unknown;
  locale?: string;
  appVersion?: string;
  ip: string | null;
}): Promise<TicketView> {
  const content = acceptMessage(input.content);
  await ensureDevice(input.sn, { ip: input.ip, appVersion: input.appVersion ?? null });

  const open = await prisma.aiTicket.findFirst({
    where: { sn: input.sn, deviceId: input.deviceId, status: { not: AiTicketStatus.CLOSED } },
    orderBy: { id: "desc" },
  });
  const ticket =
    open ??
    (await prisma.aiTicket.create({
      data: {
        sn: input.sn,
        deviceId: input.deviceId,
        token: randomBytes(24).toString("base64url"),
        locale: input.locale ?? null,
        appVersion: input.appVersion ?? null,
        ip: input.ip,
      },
    }));

  await assertNotFlooded(ticket.id);
  await prisma.aiTicketMessage.create({ data: { ticketId: ticket.id, author: AiMessageAuthor.USER, content } });
  await prisma.aiTicket.update({ where: { id: ticket.id }, data: { lastMessageAt: new Date() } });

  const fresh = await prisma.aiTicket.findUniqueOrThrow({ where: { id: ticket.id } });
  const messages = await prisma.aiTicketMessage.findMany({ where: { ticketId: ticket.id }, ...messageSelect });
  return toView(fresh, messages);
}

/** A serial number is printed on the product, so the thread needs its own capability. */
export async function requireTicket(ticketId: number, token: string | null): Promise<AiTicket> {
  if (!Number.isInteger(ticketId) || ticketId <= 0 || !token) {
    throw new AiError("NotFound", "unknown ticket", 404);
  }
  const ticket = await prisma.aiTicket.findFirst({ where: { id: ticketId, token } });
  if (!ticket) throw new AiError("NotFound", "unknown ticket", 404);
  return ticket;
}

async function assertNotFlooded(ticketId: number): Promise<void> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const recent = await prisma.aiTicketMessage.count({
    where: { ticketId, author: AiMessageAuthor.USER, createdAt: { gte: since } },
  });
  if (recent >= aiConfig().ticketDailyMessages) {
    throw new AiError("Throttling", "too many messages today", 429);
  }
}

export async function appendUserMessage(input: {
  ticketId: number;
  token: string | null;
  content: unknown;
}): Promise<TicketView> {
  const content = acceptMessage(input.content);
  const ticket = await requireTicket(input.ticketId, input.token);
  if (ticket.status === AiTicketStatus.CLOSED) {
    throw new AiError("InvalidRequest", "ticket is closed", 409);
  }
  await assertNotFlooded(ticket.id);
  await prisma.aiTicketMessage.create({ data: { ticketId: ticket.id, author: AiMessageAuthor.USER, content } });
  await prisma.aiTicket.update({
    where: { id: ticket.id },
    data: { lastMessageAt: new Date(), status: AiTicketStatus.OPEN },
  });
  const messages = await prisma.aiTicketMessage.findMany({ where: { ticketId: ticket.id }, ...messageSelect });
  return toView(await prisma.aiTicket.findUniqueOrThrow({ where: { id: ticket.id } }), messages);
}

export async function readTicket(ticketId: number, token: string | null): Promise<TicketView> {
  const ticket = await requireTicket(ticketId, token);
  const messages = await prisma.aiTicketMessage.findMany({ where: { ticketId: ticket.id }, ...messageSelect });
  return toView(ticket, messages);
}

export function ticketTokenOf(request: Request): string | null {
  const value = request.headers.get("x-ticket-token")?.trim();
  return value && /^[A-Za-z0-9_-]{16,64}$/.test(value) ? value : null;
}
