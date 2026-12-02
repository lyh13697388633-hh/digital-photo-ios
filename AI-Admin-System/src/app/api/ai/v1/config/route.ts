import { NextResponse } from "next/server";
import { aiConfig } from "@/lib/ai/config";
import { deviceIdOf, fail } from "@/lib/ai/http";
import { peekQuota } from "@/lib/ai/quota";
import { getProvider } from "@/lib/ai/registry";
import type { ImageProvider } from "@/lib/ai/types";

/** Lets the App show which model serves it and how much free quota is left. */
export async function GET(request: Request) {
  const cfg = aiConfig();
  let provider: ImageProvider | null = null;
  try {
    provider = getProvider();
  } catch {
    provider = null;
  }

  try {
    const quota = await peekQuota(deviceIdOf(request));
    return NextResponse.json({
      ready: provider !== null,
      provider: provider?.id ?? cfg.provider,
      model: provider?.models.t2i ?? cfg.modelT2i,
      i2iModel: provider?.models.i2i ?? cfg.modelI2i,
      quota,
    });
  } catch (error) {
    // A database outage must not be reported as "AI works fine".
    return fail(error);
  }
}
