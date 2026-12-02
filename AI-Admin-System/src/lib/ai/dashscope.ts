import { aiConfig } from "./config";
import { AiError, type ImageJob, type ImageProvider, type PollResult, type SubmitResult, type TaskState } from "./types";

const SUBMIT_TIMEOUT = 60_000;
const POLL_TIMEOUT = 30_000;

interface UpstreamEnvelope {
  code?: string;
  message?: string;
  output?: {
    task_id?: string;
    task_status?: string;
    code?: string;
    message?: string;
    choices?: { message?: { content?: { image?: string }[] } }[];
  };
}

/** Vendor codes are translated once, here, so the App never branches on them. */
function toAiError(code: string | undefined, message: string | undefined): AiError {
  const msg = message ?? code ?? "upstream failure";
  if (/^InvalidApiKey|^AccessDenied|^Unauthorized/.test(code ?? "")) {
    return new AiError("Auth", msg, 503);
  }
  if (/^Throttling|^LimitRequests|rate_limit/i.test(code ?? "")) {
    return new AiError("Throttling", msg, 429);
  }
  if (/^DataInspectionFailed|data_inspection_failed/i.test(code ?? "")) {
    return new AiError("Moderation", msg, 400);
  }
  return new AiError("Upstream", msg, 502);
}

async function call(path: string, init: RequestInit, timeout: number): Promise<UpstreamEnvelope> {
  const cfg = aiConfig();
  let res: Response;
  try {
    res = await fetch(`${cfg.host}${path}`, {
      ...init,
      signal: AbortSignal.timeout(timeout),
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        "Content-Type": "application/json",
        ...init.headers,
      },
    });
  } catch (e) {
    throw new AiError("Upstream", `dashscope unreachable: ${(e as Error).message}`, 502);
  }

  const data = (await res.json().catch(() => null)) as UpstreamEnvelope | null;
  if (data?.code) throw toAiError(data.code, data.message);
  if (!res.ok) throw new AiError("Upstream", `dashscope HTTP ${res.status}`, 502);
  if (!data) throw new AiError("Upstream", "dashscope returned no body", 502);
  return data;
}

export function createDashScopeProvider(): ImageProvider {
  return {
    id: "dashscope",
    models: { t2i: aiConfig().modelT2i, i2i: aiConfig().modelI2i },

    async submit(job: ImageJob): Promise<SubmitResult> {
      const cfg = aiConfig();
      const model = job.reference ? cfg.modelI2i : cfg.modelT2i;
      const content: Record<string, string>[] = [];
      if (job.reference) content.push({ image: job.reference });
      content.push({ text: job.prompt });

      const data = await call(
        "/api/v1/services/aigc/image-generation/generation",
        {
          method: "POST",
          headers: { "X-DashScope-Async": "enable" },
          body: JSON.stringify({
            model,
            input: { messages: [{ role: "user", content }] },
            parameters: { size: cfg.size, n: 1, prompt_extend: false, watermark: cfg.watermark },
          }),
        },
        SUBMIT_TIMEOUT,
      );

      const taskId = data.output?.task_id;
      if (!taskId) throw new AiError("Upstream", "dashscope returned no task_id", 502);
      return { taskId, model };
    },

    async poll(taskId: string, model: string): Promise<PollResult> {
      const data = await call(`/api/v1/tasks/${encodeURIComponent(taskId)}`, { method: "GET" }, POLL_TIMEOUT);
      const raw = data.output?.task_status;
      const state: TaskState =
        raw === "SUCCEEDED" ? "succeeded"
        : raw === "FAILED" || raw === "CANCELED" || raw === "UNKNOWN" ? "failed"
        : raw === "RUNNING" ? "running"
        : "queued";

      if (state === "failed") {
        return { state, images: [], model, error: toAiError(data.output?.code, data.output?.message) };
      }
      if (state !== "succeeded") return { state, images: [], model };

      const images = (data.output?.choices ?? [])
        .flatMap((c) => c.message?.content ?? [])
        .map((c) => c.image)
        .filter((u): u is string => typeof u === "string" && u.length > 0);

      if (images.length === 0) {
        return { state: "failed", images: [], model, error: new AiError("Upstream", "task succeeded without image", 502) };
      }
      return { state, images, model };
    },
  };
}
