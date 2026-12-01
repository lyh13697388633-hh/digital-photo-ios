import AsyncStorage from "@react-native-async-storage/async-storage";

export interface CachedNetwork {
  s: string;
  r: number | null;
}

interface CacheEntry {
  at: number;
  nets: CachedNetwork[];
}

const K_CACHE = "frame.wifiScanCache";
const K_HISTORY = "frame.wifiSsidHistory";
/** Beyond this the frame has likely been moved; the list is no longer worth showing. */
const CACHE_TTL = 30 * 24 * 3600 * 1000;
const HISTORY_MAX = 12;

async function readJson<T>(key: string, fallback: T): Promise<T> {
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Networks the frame itself reported seeing, most recent scan per sn. */
export async function loadWifiCache(sn: string): Promise<CachedNetwork[]> {
  if (!sn) return [];
  const cache = await readJson<Record<string, CacheEntry>>(K_CACHE, {});
  const hit = cache[sn];
  if (!hit || Date.now() - hit.at > CACHE_TTL) return [];
  return hit.nets;
}

export async function saveWifiCache(sn: string, nets: CachedNetwork[]): Promise<void> {
  if (!sn || nets.length === 0) return;
  const cache = await readJson<Record<string, CacheEntry>>(K_CACHE, {});
  const now = Date.now();
  cache[sn] = { at: now, nets: nets.slice(0, 40) };
  for (const [key, entry] of Object.entries(cache)) {
    if (now - entry.at > CACHE_TTL) delete cache[key];
  }
  await AsyncStorage.setItem(K_CACHE, JSON.stringify(cache)).catch(() => undefined);
}

/** SSIDs that actually worked at least once, newest first — the fallback for a frame that never answers. */
export async function loadSsidHistory(): Promise<string[]> {
  return readJson<string[]>(K_HISTORY, []);
}

export async function rememberSsid(ssid: string): Promise<void> {
  const value = ssid.trim();
  if (!value) return;
  const list = await loadSsidHistory();
  const next = [value, ...list.filter((s) => s !== value)].slice(0, HISTORY_MAX);
  await AsyncStorage.setItem(K_HISTORY, JSON.stringify(next)).catch(() => undefined);
}
