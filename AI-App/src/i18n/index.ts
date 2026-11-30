import { useSyncExternalStore } from "react";
import { loadLanguage, saveLanguage } from "../store/preferences";
import type { MessageKey } from "./zh";
import { en } from "./locales/en";
import { zhHant } from "./locales/zh-Hant";
import { ja } from "./locales/ja";
import { ko } from "./locales/ko";
import { es } from "./locales/es";
import { fr } from "./locales/fr";
import { de } from "./locales/de";
import { pt } from "./locales/pt";
import { ru } from "./locales/ru";
import { ar } from "./locales/ar";
import { hi } from "./locales/hi";

export type LanguageCode =
  | "zh-Hans"
  | "zh-Hant"
  | "en"
  | "ja"
  | "ko"
  | "es"
  | "fr"
  | "de"
  | "pt"
  | "ru"
  | "ar"
  | "hi";

const DICTS: Record<Exclude<LanguageCode, "zh-Hans">, Record<MessageKey, string>> = {
  "zh-Hant": zhHant,
  en,
  ja,
  ko,
  es,
  fr,
  de,
  pt,
  ru,
  ar,
  hi,
};

let current: LanguageCode = "zh-Hans";
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function getLanguage(): LanguageCode {
  return current;
}

export function isLanguageCode(value: unknown): value is LanguageCode {
  return (
    typeof value === "string" &&
    (value === "zh-Hans" || Object.prototype.hasOwnProperty.call(DICTS, value))
  );
}

export async function initLanguage(): Promise<void> {
  const stored = await loadLanguage();
  if (isLanguageCode(stored) && stored !== current) {
    current = stored;
    emit();
  }
}

export function setLanguage(code: LanguageCode): void {
  if (code === current) return;
  current = code;
  emit();
  void saveLanguage(code);
}

function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in vars ? String(vars[key]) : match,
  );
}

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  const template = current === "zh-Hans" ? key : DICTS[current][key];
  return interpolate(template, vars);
}

export function useT(): typeof t {
  useSyncExternalStore(subscribe, getLanguage);
  return t;
}

export function useI18n(): {
  t: typeof t;
  language: LanguageCode;
  setLanguage: typeof setLanguage;
} {
  const language = useSyncExternalStore(subscribe, getLanguage);
  return { t, language, setLanguage };
}
