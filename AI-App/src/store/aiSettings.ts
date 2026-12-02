import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";

const K_BASE = "ai.apiBase";
const K_DEVICE = "ai.deviceId";
const K_CONSENT = "ai.consentAt";

/** Baked at build time from app.json's expo.extra.apiBaseUrl. */
const BUILT_IN_BASE =
  ((Constants.expoConfig?.extra as { apiBaseUrl?: string } | undefined)?.apiBaseUrl ?? "").replace(/\/+$/, "");

let apiBase: string | null = null;
let deviceId: string | null = null;
let consentAt: number | null = null;

/** Accepts a bare host or a full URL copied from the deployment notes. */
function normalizeBase(raw: string): string {
  let base = raw.trim().replace(/\/+$/, "");
  if (!base) return "";
  if (!/^https?:\/\//i.test(base)) base = `https://${base}`;
  return base;
}

/**
 * The only identity an anonymous install has, and the key the server counts its
 * free allowance against. Not a secret: reinstalling mints a new one.
 */
function mintDeviceId(): string {
  const rand = () => Math.random().toString(36).slice(2, 10).padEnd(8, "0");
  return `${Date.now().toString(36)}${rand()}${rand()}`.slice(0, 32);
}

export async function initAiSettings(): Promise<void> {
  const [storedBase, storedDevice, storedConsent] = await Promise.all([
    AsyncStorage.getItem(K_BASE),
    AsyncStorage.getItem(K_DEVICE),
    AsyncStorage.getItem(K_CONSENT),
  ]);
  apiBase = storedBase ? normalizeBase(storedBase) : null;
  consentAt = storedConsent ? Number(storedConsent) || Date.now() : null;
  if (storedDevice) {
    deviceId = storedDevice;
  } else {
    deviceId = mintDeviceId();
    await AsyncStorage.setItem(K_DEVICE, deviceId);
  }
}

export function getApiBase(): string {
  return apiBase ?? BUILT_IN_BASE;
}

/** The locally stored override only, so the settings field can show "unset" separately. */
export function getApiBaseOverride(): string {
  return apiBase ?? "";
}

export function isApiConfigured(): boolean {
  return getApiBase().length > 0;
}

export function getDeviceId(): string {
  return deviceId ?? "unknown-device";
}

/** Empty string clears the override and falls back to the build-time address. */
export async function setApiBase(raw: string): Promise<void> {
  apiBase = normalizeBase(raw);
  if (apiBase) await AsyncStorage.setItem(K_BASE, apiBase);
  else await AsyncStorage.removeItem(K_BASE);
}

/** Store 5.1.1: text and photos leave the device, so the first send needs an explicit yes. */
export function hasAiConsent(): boolean {
  return consentAt !== null;
}

export async function grantAiConsent(): Promise<void> {
  consentAt = Date.now();
  await AsyncStorage.setItem(K_CONSENT, String(consentAt));
}
