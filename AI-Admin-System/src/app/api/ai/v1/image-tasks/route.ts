import { NextResponse } from "next/server";
import { z } from "zod";
import { aiConfig } from "@/lib/ai/config";
import { deviceIdOf, fail, ipOf } from "@/lib/ai/http";
import { assertQuota, peekQuota, recordGeneration } from "@/lib/ai/quota";
import { encodeTaskId, getProvider } from "@/lib/ai/registry";
import { AiError } from "@/lib/ai/types";
import { buildPrompt } from "@/lib/ai/styles";

export async function POST(request: Request) {
  const cfg = aiConfig();
  const deviceId = deviceIdOf(request);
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

  try {
    await assertQuota(deviceId, ip);
    const provider = getProvider();
    const prompt = buildPrompt(body.idea, body.style);
    const submitted = await provider.submit({
      prompt,
      style: body.style,
      reference: body.reference,
    });
    await recordGeneration({
      deviceId,
      ip,
      provider: provider.id,
      model: submitted.model,
      upstreamTaskId: submitted.taskId,
    });
    const quota = await peekQuota(deviceId);
    console.info(`[ai] submit device=${deviceId} model=${submitted.model} remaining=${quota.remaining}`);
    return NextResponse.json({
      taskId: encodeTaskId(provider.id, submitted.model, submitted.taskId),
      model: submitted.model,
      // Returned so the App can show the wording that actually produced the picture.
      prompt,
      quota,
    });
  } catch (error) {
    console.warn(`[ai] submit rejected device=${deviceId}`, error instanceof Error ? error.message : error);
    return fail(error);
  }
}
