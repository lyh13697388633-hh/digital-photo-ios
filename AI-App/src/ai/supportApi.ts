import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { getApiBase, getDeviceId, isApiConfigured } from "../store/aiSettings";
import { getCurrentSn, loadDevices } from "../store/devices";
import { getLanguage } from "../i18n";
import { AiError, apiClient, raiseHttpError } from "./imageApi";

const K_ACTIVATED = "ai.activatedSns";
const K_TICKET = "ai.supportTicket";
const ACTIVATE_TIMEOUT = 15000;

export interface SupportMessage {
  id: number;
  author: "USER" | "SUPPORT";
  content: string;
  createdAt: string;
}

export interface SupportThread {
  id: number;
  sn: string;
  status: "OPEN" | "REPLIED" | "CLOSED";
  token: string;
  lastStaffReplyAt: string | null;
  messages: SupportMessage[];
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/**
 * Pairing is the event that proves a frame left the warehouse, so this is what feeds the
 * sold-unit count. It must never fail the pairing flow: the frame is already configured
 * by then, and a phone with no signal is not a reason to tell the user pairing broke.
 * Anything unreported is retried on the next start, so an offline pairing still lands.
 */
export async function reportPairing(info: {
  sn: string;
  boardModel?: string;
  screenModel?: string;
  firmware?: string;
}): Promise<boolean> {
  if (!isApiConfigured()) return false;
  try {
    await fetch(`${getApiBase()}/api/ai/v1/devices/activate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Device-Id": getDeviceId(),
        "X-Device-Sn": info.sn,
      },
      body: JSON.stringify({ ...info, appVersion: Constants.expoConfig?.version ?? null }),
    });
    const done = await readJson<string[]>(K_ACTIVATED, []);
    if (!done.includes(info.sn)) {
      await AsyncStorage.setItem(K_ACTIVATED, JSON.stringify([...done, info.sn]));
    }
    return true;
  } catch {
    return false;
  }
}

/** Called at boot: frames paired while offline get reported once the network is back. */
export async function retryPendingActivations(): Promise<void> {
  if (!isApiConfigured()) return;
  const [devices, done] = await Promise.all([loadDevices(), readJson<string[]>(K_ACTIVATED, [])]);
  const current = await getCurrentSn();
  const pending = devices.filter((d) => !done.includes(d.sn));
  if (current) pending.sort((a, b) => (a.sn === current ? -1 : b.sn === current ? 1 : 0));
  for (const device of pending.slice(0, 3)) {
    if (await reportPairing({ sn: device.sn, firmware: device.version })) continue;
    // One unreachable attempt is enough for this boot; the rest stay queued.
    break;
  }
}

async function storedTicket(): Promise<{ id: number; token: string } | null> {
  return readJson<{ id: number; token: string } | null>(K_TICKET, null);
}

/** The serial is printed on the label, so the thread also needs the server-issued token. */
async function rememberTicket(thread: SupportThread): Promise<void> {
  await AsyncStorage.setItem(K_TICKET, JSON.stringify({ id: thread.id, token: thread.token }));
}

export async function openSupportThread(message: string): Promise<SupportThread> {
  const sn = await getCurrentSn();
  if (!sn) throw new AiError("NoDevice", "no paired frame");
  try {
    const { data } = await (await apiClient()).post<SupportThread>(
      "/tickets",
      { message, locale: getLanguage(), appVersion: Constants.expoConfig?.version ?? null },
      { timeout: ACTIVATE_TIMEOUT },
    );
    await rememberTicket(data);
    return data;
  } catch (e) {
    raiseHttpError(e);
  }
}

export async function sendSupportMessage(message: string): Promise<SupportThread> {
  const stored = await storedTicket();
  if (!stored) return openSupportThread(message);
  try {
    const { data } = await (await apiClient()).post<SupportThread>(
      `/tickets/${stored.id}/messages`,
      { message },
      { headers: { "X-Ticket-Token": stored.token }, timeout: ACTIVATE_TIMEOUT },
    );
    return data;
  } catch (e) {
    // A thread closed by support, or a token from an older install: start a fresh one.
    if (e && typeof e === "object" && "code" in e && (e as { code?: string }).code === "NotFound") {
      return openSupportThread(message);
    }
    raiseHttpError(e);
  }
}

export async function fetchSupportThread(): Promise<SupportThread | null> {
  const stored = await storedTicket();
  if (!stored) return null;
  try {
    const { data } = await (await apiClient()).get<SupportThread>(`/tickets/${stored.id}`, {
      headers: { "X-Ticket-Token": stored.token },
      timeout: ACTIVATE_TIMEOUT,
    });
    return data;
  } catch (e) {
    raiseHttpError(e);
  }
}

export function hasSupportThread(): Promise<boolean> {
  return storedTicket().then((stored) => stored !== null);
}
