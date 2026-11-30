import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

const K_KEY = "ai.dashscopeKey";
const K_HOST = "ai.dashscopeHost";

// 测试期内置（方案 B）：Key 可被从安装包提取，正式发布前必须移除并改走中转服务。
const BUILT_IN_KEY =
  "sk-ws-H.YYLHXHL.FuDt.MEYCIQD4D8nNn9Py4-bhkXFDF8ObONxaTYBlN2fgELMvDcqunAIhAOC1ejRLwuPFBtccjCOYA8UgxJMiZkgjuXYcPr39sZND";

export const DEFAULT_HOST = "https://ws-zz6qyyvsb8a0htde.cn-beijing.maas.aliyuncs.com";

let apiKey: string | null = null;
let apiHost: string = DEFAULT_HOST;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Accepts a bare domain or a full endpoint URL copied from the console. */
export function normalizeHost(raw: string): string {
  let host = raw.trim().replace(/\/+$/, "");
  if (!host) return DEFAULT_HOST;
  if (!/^https?:\/\//i.test(host)) host = `https://${host}`;
  return host.replace(/\/(compatible-mode|api)\/v1.*$/i, "");
}

export async function initAiSettings(): Promise<void> {
  apiKey = (await AsyncStorage.getItem(K_KEY)) || null;
  apiHost = normalizeHost((await AsyncStorage.getItem(K_HOST)) ?? "");
  emit();
}

export function getApiKey(): string | null {
  return apiKey ?? BUILT_IN_KEY;
}

export function getApiHost(): string {
  return apiHost;
}

export function useApiKey(): string | null {
  return useSyncExternalStore(subscribe, getApiKey);
}

export async function setApiKey(key: string): Promise<void> {
  apiKey = key;
  emit();
  await AsyncStorage.setItem(K_KEY, key);
}

export async function setApiHost(raw: string): Promise<void> {
  apiHost = normalizeHost(raw);
  emit();
  await AsyncStorage.setItem(K_HOST, apiHost);
}

export async function clearApiKey(): Promise<void> {
  apiKey = null;
  apiHost = DEFAULT_HOST;
  emit();
  await AsyncStorage.removeItem(K_KEY);
  await AsyncStorage.removeItem(K_HOST);
}

export function maskKey(key: string): string {
  return key.length <= 8 ? "****" : `${key.slice(0, 3)}****${key.slice(-4)}`;
}