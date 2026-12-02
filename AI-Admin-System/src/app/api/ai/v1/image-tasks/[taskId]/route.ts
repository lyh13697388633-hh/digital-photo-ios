import { NextResponse } from "next/server";
import { deviceIdOf, fail } from "@/lib/ai/http";
import { peekQuota, settleGeneration } from "@/lib/ai/quota";
import { decodeTaskId, getProvider } from "@/lib/ai/registry";
import { AiError } from "@/lib/ai/types";

export async function GET(request: Request, ctx: { params: Promise<{ taskId: string }> }) {
  const { taskId } = await ctx.params;
  const deviceId = deviceIdOf(request);

  try {
    const decoded = decodeTaskId(taskId);
    const provider = getProvider();
    if (decoded.providerId !== provider.id) {
      throw new AiError("NotFound", "task belongs to another provider", 404);
    }

    const result = await provider.poll(decoded.upstreamId, decoded.model);

    if (result.state === "succeeded" || result.state === "failed") {
      // Settling releases the reserved slot, so a failed generation costs the user nothing.
      await settleGeneration(decoded.upstreamId, result.state === "succeeded");
    }
    const quota = await peekQuota(deviceId);

    if (result.error) {
      console.warn(`[ai] task ${decoded.upstreamId} failed: ${result.error.code} ${result.error.message}`);
      // A failed task is reported in-body so the App's single polling loop can end cleanly.
      return NextResponse.json({
        state: result.state,
        images: [],
        model: result.model,
        code: result.error.code,
        error: result.error.message,
        quota,
      });
    }

    return NextResponse.json({
      state: result.state,
      images: result.images,
      model: result.model,
      quota,
    });
  } catch (error) {
    return fail(error);
  }
}
