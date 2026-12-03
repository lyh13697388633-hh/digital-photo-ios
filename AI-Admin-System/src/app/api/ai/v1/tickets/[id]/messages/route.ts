import { NextResponse } from "next/server";
import { z } from "zod";
import { aiConfig } from "@/lib/ai/config";
import { fail } from "@/lib/ai/http";
import { appendUserMessage, ticketTokenOf } from "@/lib/ai/tickets";
import { AiError } from "@/lib/ai/types";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let body: { message: string };
  try {
    const schema = z.object({ message: z.string().trim().min(1).max(aiConfig().ticketMessageChars * 2) });
    body = schema.parse(await request.json());
  } catch (error) {
    return fail(new AiError("InvalidRequest", error instanceof Error ? error.message : "bad body", 400));
  }

  try {
    const ticket = await appendUserMessage({
      ticketId: Number(id),
      token: ticketTokenOf(request),
      content: body.message,
    });
    return NextResponse.json(ticket);
  } catch (error) {
    return fail(error);
  }
}
