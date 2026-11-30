import { Platform } from "react-native";

export const QUERY_STALE_TIME = 1000 * 30;

export const IS_IOS = Platform.OS === "ios";
export const IS_ANDROID = Platform.OS === "android";

export const SLIDESHOW_INTERVALS = [300, 600, 1800] as const;

export const SLEEP_OPTIONS = [
  { sec: 600, label: "10 分钟" },
  { sec: 3600, label: "1 小时" },
  { sec: 21600, label: "6 小时" },
  { sec: 86400, label: "24 小时" },
  { sec: 259200, label: "3 天（默认）" },
] as const;

export const MAX_IDLE_OPTIONS = [60, 1800, 3600, -1] as const;

export const LANGUAGES = [
  { code: "zh-Hans", label: "简体中文" },
  { code: "zh-Hant", label: "繁體中文" },
  { code: "en", label: "English" },
  { code: "ja", label: "日本語" },
  { code: "ko", label: "한국어" },
  { code: "es", label: "Español" },
  { code: "fr", label: "Français" },
  { code: "de", label: "Deutsch" },
  { code: "pt", label: "Português" },
  { code: "ru", label: "Русский" },
  { code: "ar", label: "العربية" },
  { code: "hi", label: "हिन्दी" },
] as const;
