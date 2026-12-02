/**
 * Style ids come from the App; the wording that steers the model stays here so a
 * model swap never requires an App release. Unknown ids fall back to the raw idea.
 */
export const STYLE_SUFFIXES: Record<string, string> = {
  真实摄影: "，真实摄影风格，自然光影，照片级细节",
  温馨插画: "，温馨插画风格，柔和色彩，手绘质感",
  水彩: "，水彩画风格，透明水彩晕染",
};

export function buildPrompt(idea: string, style?: string): string {
  const suffix = style ? STYLE_SUFFIXES[style] : undefined;
  return suffix ? `${idea}${suffix}` : idea;
}
