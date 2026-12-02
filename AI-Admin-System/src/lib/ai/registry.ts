import { createDashScopeProvider } from "./dashscope";
import { aiConfig } from "./config";
import { AiError, type ImageProvider } from "./types";

const FACTORY: Record<string, () => ImageProvider> = {
  dashscope: createDashScopeProvider,
};

/** Adding a vendor = one new file exporting an ImageProvider plus one line here. */
export function getProvider(): ImageProvider {
  const cfg = aiConfig();
  const create = FACTORY[cfg.provider];
  if (!create) {
    throw new AiError("NotConfigured", `unknown AI_PROVIDER: ${cfg.provider}`, 503);
  }
  if (!cfg.apiKey) {
    throw new AiError("NotConfigured", "DASHSCOPE_API_KEY is not set", 503);
  }
  return create();
}

/**
 * Task state lives in the id itself: the model that produced a task must be the model
 * polled for it, and keeping it server-side would need a table the v1 proxy doesn't have.
 */
export function encodeTaskId(providerId: string, model: string, upstreamId: string): string {
  return Buffer.from(`${providerId}:${model}:${upstreamId}`, "utf8").toString("base64url");
}

export function decodeTaskId(opaqueId: string): { providerId: string; model: string; upstreamId: string } {
  const raw = Buffer.from(opaqueId, "base64url").toString("utf8");
  const [providerId, model, ...rest] = raw.split(":");
  const upstreamId = rest.join(":");
  if (!providerId || !model || !upstreamId) {
    throw new AiError("NotFound", "malformed task id", 404);
  }
  return { providerId, model, upstreamId };
}
