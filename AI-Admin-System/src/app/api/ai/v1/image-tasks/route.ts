import { NextResponse } from "next/server";
import { z } from "zod";
import { aiConfig } from "@/lib/ai/config";
import { deviceIdOf, fail, ipOf, snOf } from "@/lib/ai/http";
import { cancelReservation, peekQuota, recordGeneration, reserveCredit } from "@/lib/ai/quota";
import { encodeTaskId, getProvider } from "@/lib/ai/registry";
import { AiError, type SubmitResult } from "@/lib/ai/types";
import { AiCreditKind } from "@/generated/prisma/client";
import { buildPrompt } from "@/lib/ai/styles";

export async function POST(request: Request) {
  const cfg = aiConfig();
  const deviceId = deviceIdOf(request);
  const sn = snOf(request);
  const ip = ipOf(request);

  let body: { idea: string; style?: string; reference?: string };
  try {
    const schema = z.object({
      idea: z.string().trim().min(1, "idea is required").max(cfg.maxPromptChars, "idea too long"),
      style: z.string().max(32).optional(),
      reference: z.string().startsWith("data:image/", "reference must be a data URL").optional(),
    });
    body = schema.parse(await request.json());
  } catch (error) {
    return fail(new AiError("InvalidRequest", error instanceof Error ? error.message : "bad body", 400));
  }

  if (body.reference && body.reference.length * 0.75 > cfg.maxReferenceBytes) {
    return fail(new AiError("InvalidRequest", "reference image too large", 400));
  }

  const reject = (error: unknown) => {
    console.warn(`[ai] submit rejected sn=${sn ?? "-"} device=${deviceId}`, error instanceof Error ? error.message : error);
    return fail(error);
  };

  // Resolved before the credit moves: a service without a key must fail without spending.
  let provider;
  let prompt: string;
  try {
    provider = getProvider();
    prompt = buildPrompt(body.idea, body.style);
  } catch (error) {
    return reject(error);
  }

  let billing: AiCreditKind;
  try {
    billing = await reserveCredit({ sn, ip });
  } catch (error) {
    return reject(error);
  }

  let submitted: SubmitResult;
  try {
    submitted = await provider.submit({ prompt, style: body.style, reference: body.reference });
    await recordGeneration({
      deviceId,
      sn,
      billing,
      ip,
      provider: provider.id,
      model: submitted.model,
      upstreamTaskId: submitted.taskId,
    });
  } catch (error) {
    // Nothing was delivered, so the frame must not have paid: the vendor rejecting a
    // prompt, or the ledger being unreachable, both cost the user zero.
    await cancelReservation(sn, billing);
    return reject(error);
  }

  const quota = await peekQuota(sn);
  console.info(`[ai] submit sn=${sn ?? "-"} device=${deviceId} billing=${billing} remaining=${quota.remaining}`);
  return NextResponse.json({
    taskId: encodeTaskId(provider.id, submitted.model, submitted.taskId),
    model: submitted.model,
    // Returned so the App can show the wording that actually produced the picture.
    prompt,
    quota,
  });
}
