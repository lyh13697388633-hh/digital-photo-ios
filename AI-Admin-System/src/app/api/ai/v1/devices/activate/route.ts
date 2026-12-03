import { NextResponse } from "next/server";
import { z } from "zod";
import { activateDevice } from "@/lib/ai/device";
import { fail, ipOf, snOf } from "@/lib/ai/http";
import { peekQuota } from "@/lib/ai/quota";
import { AiError } from "@/lib/ai/types";
import { prisma } from "@/lib/prisma";

/** An open registration endpoint is a table-bloat target, so pairings are metered per IP. */
const IP_DAILY_ACTIVATIONS = 20;

export async function POST(request: Request) {
  const ip = ipOf(request);
  let body: { sn?: string; boardModel?: string; screenModel?: string; firmware?: string; appVersion?: string };
  try {
    const schema = z.object({
      sn: z.string().trim().max(64).optional(),
      boardModel: z.string().max(60).optional(),
      screenModel: z.string().max(60).optional(),
      firmware: z.string().max(40).optional(),
      appVersion: z.string().max(30).optional(),
    });
    body = schema.parse(await request.json().catch(() => ({})));
  } catch (error) {
    return fail(new AiError("InvalidRequest", error instanceof Error ? error.message : "bad body", 400));
  }

  const sn = snOf(request);
  if (!sn) {
    return fail(new AiError("NoDevice", "pair a frame before activating", 403));
  }

  try {
    if (ip) {
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      const today = await prisma.aiDevice.count({ where: { lastIp: ip, createdAt: { gte: dayStart } } });
      if (today >= IP_DAILY_ACTIVATIONS) {
        throw new AiError("Throttling", "too many activations from this network", 429);
      }
    }
    const result = await activateDevice({
      sn,
      ip,
      boardModel: body.boardModel,
      screenModel: body.screenModel,
      firmware: body.firmware,
      appVersion: body.appVersion,
    });
    const quota = await peekQuota(sn);
    console.info(`[ai] activate sn=${sn} first=${result.firstActivation} remaining=${quota.remaining}`);
    return NextResponse.json({ ok: true, firstActivation: result.firstActivation, quota });
  } catch (error) {
    return fail(error);
  }
}
