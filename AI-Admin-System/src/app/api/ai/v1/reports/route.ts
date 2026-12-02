import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { deviceIdOf, fail, ipOf } from "@/lib/ai/http";
import { AiError } from "@/lib/ai/types";

const REASONS = ["ILLEGAL", "RIGHTS", "OTHER"] as const;
const PER_DEVICE_DAILY = 10;

/** Store the reason code, not the localized label, so the App can change wording freely. */
export async function POST(request: Request) {
  const deviceId = deviceIdOf(request);
  const ip = ipOf(request);

  let body: { workId: string; reason: string; comment?: string; model?: string };
  try {
    const schema = z.object({
      workId: z.string().trim().min(1).max(32),
      reason: z.string().max(20),
      comment: z.string().trim().max(500).optional(),
      model: z.string().max(80).optional(),
    });
    body = schema.parse(await request.json());
  } catch (error) {
    return fail(new AiError("InvalidRequest", error instanceof Error ? error.message : "bad body", 400));
  }

  if (!REASONS.includes(body.reason as (typeof REASONS)[number])) {
    return fail(new AiError("InvalidRequest", "unknown report reason", 400));
  }

  try {
    const dayStart = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recent = await prisma.aiReport.count({ where: { deviceId, createdAt: { gte: dayStart } } });
    if (recent >= PER_DEVICE_DAILY) {
      throw new AiError("Throttling", "too many reports", 429);
    }

    await prisma.aiReport.create({
      data: {
        deviceId,
        ip,
        workId: body.workId,
        reason: body.reason,
        comment: body.comment || null,
        model: body.model ?? null,
      },
    });
    console.info(`[ai] report device=${deviceId} reason=${body.reason}`);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return fail(error);
  }
}
