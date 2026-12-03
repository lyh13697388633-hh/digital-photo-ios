import { NextResponse } from "next/server";
import { z } from "zod";
import { aiConfig } from "@/lib/ai/config";
import { deviceIdOf, fail, ipOf, snOf } from "@/lib/ai/http";
import { openTicket } from "@/lib/ai/tickets";
import { AiError } from "@/lib/ai/types";

/**
 * The customer-facing half of support: a frame's serial is written on the label, so the
 * reply channel has to be in-app. The response carries the ticket token, which is the
 * only proof this install owns the thread.
 */
export async function POST(request: Request) {
  let body: { message: string; locale?: string; appVersion?: string };
  try {
    const schema = z.object({
      message: z.string().trim().min(1, "message is required").max(aiConfig().ticketMessageChars * 2),
      locale: z.string().max(10).optional(),
      appVersion: z.string().max(30).optional(),
    });
    body = schema.parse(await request.json());
  } catch (error) {
    return fail(new AiError("InvalidRequest", error instanceof Error ? error.message : "bad body", 400));
  }

  const sn = snOf(request);
  if (!sn) return fail(new AiError("NoDevice", "pair a frame before contacting support", 403));

  try {
    const ticket = await openTicket({
      sn,
      deviceId: deviceIdOf(request),
      content: body.message,
      locale: body.locale,
      appVersion: body.appVersion,
      ip: ipOf(request),
    });
    console.info(`[ai] ticket ${ticket.id} sn=${sn}`);
    return NextResponse.json(ticket);
  } catch (error) {
    return fail(error);
  }
}
