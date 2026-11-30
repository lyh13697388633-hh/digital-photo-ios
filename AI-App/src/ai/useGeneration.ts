import { useCallback, useRef, useState } from "react";
import type { MessageKey } from "../i18n/zh";
import { describeAiError, generateImage } from "./dashscope";
import { prepareReference } from "./reference";
import { getApiKey, getApiHost } from "../store/aiSettings";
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

/** Style tags steer the prompt; keys are the Chinese source strings used in the UI. */
const STYLE_PROMPTS: Record<string, string> = {
  真实摄影: "，真实摄影风格，自然光影，照片级细节",
  温馨插画: "，温馨插画风格，柔和色彩，手绘质感",
  水彩: "，水彩画风格，透明水彩晕染",
};

export interface GenerationError {
  key: MessageKey;
  msg?: string;
}

export function useGeneration() {
  const [stage, setStage] = useState<GenerationStage | null>(null);
  const [error, setError] = useState<GenerationError | null>(null);
  const running = useRef(false);

  const run = useCallback(async (input: GenerationInput): Promise<AiWork | null> => {
    if (running.current) return null;
    const apiKey = getApiKey();
    if (!apiKey) {
      setError({ key: "AI 服务未配置" });
      return null;
    }
    running.current = true;
    setError(null);
    const cred = { key: apiKey, host: getApiHost() };
    try {
      const ref = input.refUri ? await prepareReference(input.refUri) : null;
      const finalPrompt = input.idea + (STYLE_PROMPTS[input.style] ?? "");
      setStage("submit");
      const urls = await generateImage(
        cred,
        { prompt: finalPrompt, images: ref ? [ref.dataUrl] : undefined },
        setStage,
      );
      return await addWork(urls[0], {
        title: input.idea,
        idea: input.idea,
        prompt: finalPrompt,
        style: input.style,
        mode: ref ? "i2i" : "t2i",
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

  return { stage, error, run, clearError };
}