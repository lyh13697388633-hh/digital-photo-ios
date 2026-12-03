import { NextResponse } from "next/server";
import { fail } from "@/lib/ai/http";
import { readTicket, ticketTokenOf } from "@/lib/ai/tickets";

/** Polled by the App on entry to the support screen; no push channel exists. */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    const ticket = await readTicket(Number(id), ticketTokenOf(request));
    return NextResponse.json(ticket);
  } catch (error) {
    return fail(error);
  }
}
