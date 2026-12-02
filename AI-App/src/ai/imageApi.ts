import axios, { AxiosError } from "axios";
import type { MessageKey } from "../i18n/zh";
import { getApiBase, getDeviceId, isApiConfigured } from "../store/aiSettings";

const SUBMIT_TIMEOUT = 60000;
const POLL_TIMEOUT = 30000;
const POLL_INTERVAL = 4000;
const TASK_DEADLINE = 240000;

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

interface ErrorEnvelope {
  error?: string;
  code?: string;
}

/** The proxy already translated vendor codes, so nothing here mentions any vendor. */
function raiseHttpError(e: unknown): never {
  if (axios.isAxiosError(e)) {
    const data = (e as AxiosError<ErrorEnvelope>).response?.data;
    if (data?.code) fail(data.code, data.error ?? data.code);
    if (!e.response) fail("Network", e.message);
    fail("HttpError", `HTTP ${e.response?.status ?? 0}`);
  }
  throw e;
}

function api() {
  return axios.create({
    baseURL: `${getApiBase()}/api/ai/v1`,
    headers: { "X-Device-Id": getDeviceId() },
  });
}

export interface AiQuota {
  used: number;
  limit: number;
  remaining: number;
}

export interface AiServiceInfo {
  ready: boolean;
  provider: string;
  model: string;
  i2iModel: string;
  quota: AiQuota;
}

export async function fetchServiceInfo(): Promise<AiServiceInfo> {
  if (!isApiConfigured()) fail("NotConfigured", "api base url is not set");
  try {
    const { data } = await api().get<AiServiceInfo>("/config", { timeout: POLL_TIMEOUT });
    return data;
  } catch (e) {
    raiseHttpError(e);
  }
}

interface SubmitResponse {
  taskId: string;
  model: string;
  prompt: string;
  quota: AiQuota;
}

interface TaskResponse {
  state: "queued" | "running" | "succeeded" | "failed";
  images?: string[];
  model?: string;
  code?: string;
  error?: string;
  quota?: AiQuota;
}

export interface ImageRequest {
  idea: string;
  style: string;
  /** base64 data URL; switches the server to its image-to-image model. */
  reference?: string;
}

export interface GeneratedImage {
  url: string;
  model: string;
  /** The wording the server actually sent, including its style suffix. */
  prompt: string;
  quota: AiQuota;
}

export async function generateImage(
  req: ImageRequest,
  onStage?: (stage: "queued" | "running") => void,
): Promise<GeneratedImage> {
  if (!isApiConfigured()) fail("NotConfigured", "api base url is not set");
  const client = api();

  let task: SubmitResponse;
  try {
    const { data } = await client.post<SubmitResponse>("/image-tasks", req, { timeout: SUBMIT_TIMEOUT });
    task = data;
  } catch (e) {
    raiseHttpError(e);
  }

  const deadline = Date.now() + TASK_DEADLINE;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL));
    let result: TaskResponse;
    try {
      const { data } = await client.get<TaskResponse>(`/image-tasks/${task.taskId}`, { timeout: POLL_TIMEOUT });
      result = data;
    } catch (e) {
      raiseHttpError(e);
    }

    if (result.state === "succeeded") {
      const url = result.images?.[0];
      if (!url) fail("NoImage", "task finished without an image");
      return {
        url,
        model: result.model ?? task.model,
        prompt: task.prompt,
        quota: result.quota ?? task.quota,
      };
    }
    if (result.state === "failed") {
      fail(result.code ?? "Failed", result.error ?? "generation failed");
    }
    onStage?.(result.state === "running" ? "running" : "queued");
  }
  fail("Timeout", "task did not finish in time");
}

export type ReportReason = "ILLEGAL" | "RIGHTS" | "OTHER";

/** App Store 5.1.2 expects a working report path, so the record has to reach you too. */
export async function submitReport(input: {
  workId: string;
  reason: ReportReason;
  comment?: string;
  model?: string;
}): Promise<void> {
  if (!isApiConfigured()) fail("NotConfigured", "api base url is not set");
  try {
    await api().post("/reports", input, { timeout: SUBMIT_TIMEOUT });
  } catch (e) {
    raiseHttpError(e);
  }
}

export function describeAiError(e: unknown): { key: MessageKey; msg?: string } {
  if (e instanceof AiError) {
    switch (e.code) {
      case "NotConfigured":
      case "Auth":
        return { key: "AI 服务未就绪，请联系开发者" };
      case "QuotaExceeded":
        return { key: "免费生成次数已用完" };
      case "ServiceFull":
        return { key: "今天的服务额度已用尽，明天再试" };
      case "Throttling":
      case "LimitRequests":
      case "rate_limit_exceeded":
        return { key: "请求过于频繁，请稍后再试" };
      case "Moderation":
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
