import axios from "axios";
import type { MessageKey } from "../i18n/zh";

export const IMAGE_MODEL = "qwen-image-2.1-turbo";
/** DashScope protocol separates width/height with '*', and 1200x1600 is the frame panel size. */
export const FRAME_SIZE = "1200*1600";

const POLL_INTERVAL = 4000;
const TASK_DEADLINE = 240000;

export interface AiCredentials {
  key: string;
  host: string;
}

export class AiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function fail(code: string, message: string): never {
  throw new AiError(code, message);
}

function raiseHttpError(e: unknown): never {
  if (axios.isAxiosError(e)) {
    const data = e.response?.data as { code?: string; message?: string } | undefined;
    if (data?.code || data?.message) fail(data.code ?? "HttpError", data.message ?? data.code ?? "request failed");
    if (!e.response) fail("Network", e.message);
    fail("HttpError", `HTTP ${e.response.status}`);
  }
  throw e;
}

function authHeaders(key: string) {
  return { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}

export interface ImageRequest {
  prompt: string;
  /** base64 data URLs; presence switches the model from T2I to I2I. */
  images?: string[];
}

export async function submitImageTask(cred: AiCredentials, req: ImageRequest): Promise<string> {
  const content: Record<string, string>[] = (req.images ?? []).map((image) => ({ image }));
  content.push({ text: req.prompt });
  try {
    const { data } = await axios.post<{
      output?: { task_id?: string };
      code?: string;
      message?: string;
    }>(
      `${cred.host}/api/v1/services/aigc/image-generation/generation`,
      {
        model: IMAGE_MODEL,
        input: { messages: [{ role: "user", content }] },
        // 用户描述原样出图，不做任何扩写
        parameters: { size: FRAME_SIZE, n: 1, prompt_extend: false, watermark: false },
      },
      {
        headers: { ...authHeaders(cred.key), "X-DashScope-Async": "enable" },
        timeout: 60000,
      },
    );
    if (data.code) fail(data.code, data.message ?? data.code);
    if (!data.output?.task_id) fail("NoTaskId", JSON.stringify(data));
    return data.output.task_id;
  } catch (e) {
    raiseHttpError(e);
  }
}

export type TaskStatus = "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELED" | "UNKNOWN";

interface TaskResult {
  output?: {
    task_status?: TaskStatus;
    code?: string;
    message?: string;
    choices?: { message?: { content?: { image?: string }[] } }[];
  };
  code?: string;
  message?: string;
}

export async function fetchImageTask(cred: AiCredentials, taskId: string): Promise<TaskResult> {
  try {
    const { data } = await axios.get<TaskResult>(`${cred.host}/api/v1/tasks/${taskId}`, {
      headers: authHeaders(cred.key),
      timeout: 30000,
    });
    return data;
  } catch (e) {
    raiseHttpError(e);
  }
}

export async function generateImage(
  cred: AiCredentials,
  req: ImageRequest,
  onStage?: (stage: "queued" | "running") => void,
): Promise<string[]> {
  const taskId = await submitImageTask(cred, req);
  const deadline = Date.now() + TASK_DEADLINE;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL));
    const result = await fetchImageTask(cred, taskId);
    if (result.code) fail(result.code, result.message ?? result.code);
    const status = result.output?.task_status;
    if (status === "SUCCEEDED") {
      const urls = (result.output?.choices ?? [])
        .flatMap((c) => c.message?.content ?? [])
        .map((c) => c.image)
        .filter((u): u is string => !!u);
      if (urls.length === 0) fail("NoImage", JSON.stringify(result.output));
      return urls;
    }
    if (status === "FAILED" || status === "CANCELED" || status === "UNKNOWN") {
      fail(result.output?.code ?? status, result.output?.message ?? status);
    }
    onStage?.(status === "RUNNING" ? "running" : "queued");
  }
  fail("Timeout", `task ${taskId} still running after ${TASK_DEADLINE / 1000}s`);
}

export function describeAiError(e: unknown): { key: MessageKey; msg?: string } {
  if (e instanceof AiError) {
    switch (e.code) {
      case "InvalidApiKey":
      case "AccessDenied":
      case "AccessDenied.Unpurchased":
      case "Unauthorized":
      case "InvalidApiKey.NotFound":
        return { key: "API Key 无效或无权限，请到 AI 服务设置检查" };
      case "Throttling":
      case "Throttling.RateQuota":
      case "LimitRequests":
      case "rate_limit_exceeded":
        return { key: "请求过于频繁，请稍后再试" };
      case "DataInspectionFailed":
      case "data_inspection_failed":
        return { key: "内容未通过安全审核，请换一句描述" };
      case "Timeout":
        return { key: "生成超时，请重试" };
      case "Network":
        return { key: "网络请求失败，请检查手机网络" };
      case "Reference":
        return { key: "参考图过大或读取失败，请换一张" };
      default:
        return { key: "生成失败：{msg}", msg: e.message };
    }
  }
  return { key: "生成失败：{msg}", msg: (e as Error).message };
}