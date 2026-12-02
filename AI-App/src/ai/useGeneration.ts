import { useCallback, useRef, useState } from "react";
import type { MessageKey } from "../i18n/zh";
import { describeAiError, generateImage, type AiQuota } from "./imageApi";
import { prepareReference } from "./reference";
import { addWork, type AiWork } from "../store/aiWorks";

export type GenerationStage = "submit" | "queued" | "running";

export const STAGE_KEYS: Record<GenerationStage, MessageKey> = {
  submit: "正在提交生成任务…",
  queued: "排队中…",
  running: "生成中…",
};

export interface GenerationInput {
  idea: string;
  style: string;
  refUri?: string | null;
}

export interface GenerationError {
  key: MessageKey;
  msg?: string;
}

export function useGeneration() {
  const [stage, setStage] = useState<GenerationStage | null>(null);
  const [error, setError] = useState<GenerationError | null>(null);
  const [quota, setQuota] = useState<AiQuota | null>(null);
  const running = useRef(false);

  const run = useCallback(async (input: GenerationInput): Promise<AiWork | null> => {
    if (running.current) return null;
    running.current = true;
    setError(null);
    try {
      const ref = input.refUri ? await prepareReference(input.refUri) : null;
      setStage("submit");
      const result = await generateImage(
        { idea: input.idea, style: input.style, reference: ref?.dataUrl },
        setStage,
      );
      setQuota(result.quota);
      return await addWork(result.url, {
        title: input.idea,
        idea: input.idea,
        prompt: result.prompt,
        style: input.style,
        mode: ref ? "i2i" : "t2i",
        model: result.model,
        refUri: ref?.uri,
      });
    } catch (e) {
      setError(describeAiError(e));
      return null;
    } finally {
      running.current = false;
      setStage(null);
    }
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return { stage, error, quota, run, clearError };
}
