export type TaskState = "queued" | "running" | "succeeded" | "failed";

/** Public error codes the App maps to user-facing copy. Vendor codes never reach the App. */
export type AiPublicCode =
  | "NotConfigured"
  | "InvalidRequest"
  | "Auth"
  | "QuotaExhausted"
  | "NoDevice"
  | "DeviceBlocked"
  | "Unprovisioned"
  | "ServiceFull"
  | "Throttling"
  | "Moderation"
  | "Upstream"
  | "NotFound";

export class AiError extends Error {
  constructor(
    readonly code: AiPublicCode,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

export interface ImageJob {
  /** Idea plus the style suffix, already assembled by the route. */
  prompt: string;
  /** Style id, kept for logging and per-style attribution. */
  style?: string;
  /** base64 data URL; presence selects the image-to-image model. */
  reference?: string;
}

export interface SubmitResult {
  taskId: string;
  model: string;
}

export interface PollResult {
  state: TaskState;
  images: string[];
  model: string;
  error?: AiError;
}

export interface ImageProvider {
  readonly id: string;
  readonly models: { t2i: string; i2i: string };
  submit(job: ImageJob): Promise<SubmitResult>;
  poll(taskId: string, model: string): Promise<PollResult>;
}
