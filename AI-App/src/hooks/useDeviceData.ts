import { useQuery, type QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import type { AxiosError } from "axios";
import { AI_ALBUM_DIR, isFitCacheGallery, pickIp, type DeviceApi } from "../device/api";
import { imageGateBusy, subscribeImageGate } from "../device/imageGate";
import { DeviceInfo, GalleryImage } from "../device/types";
import { useDevices } from "../providers/DeviceProvider";
import { albumNameKey, loadAlbumNames } from "../store/devices";
import { t } from "../i18n";
import type { MessageKey } from "../i18n/zh";

export function useDeviceInfo() {
  const { api, current, upsert, connection, notifyDeviceOnline, notifyDeviceOffline } =
    useDevices();
  const gateBusy = useSyncExternalStore(subscribeImageGate, imageGateBusy);
  return useQuery({
    queryKey: ["deviceInfo", current?.sn],
    queryFn: async () => {
      try {
        const info = await api!.deviceInfo();
        // upsert keys off info.sn, so a foreign frame answering this address would
        // silently create a second device record and move this one's images onto it.
        if (current?.sn && info.sn && info.sn !== current.sn) {
          throw new Error(`该地址回答的是另一台相框（${info.sn}）`);
        }
        await upsert({
          sn: info.sn,
          name: info.name,
          ip: pickIp(info.sta_ip, current!.ip),
          version: info.version,
          battery: info.battery,
          btMac: info.bt_mac,
          lastSsid: info.sta_ssid || undefined,
          lastSeen: Date.now(),
        });
        notifyDeviceOnline(current?.sn);
        return info;
      } catch (e) {
        // 502 is the firmware's "another request owns me" answer, and image transfers earn it
        // routinely — reading that as offline would flip the header to 重连中 while the user
        // is only browsing an album.
        if ((e as AxiosError).response?.status !== 502) notifyDeviceOffline(current?.sn);
        throw e;
      }
    },
    enabled: !!api,
    retry: 0,
    // Offline keeps a slow poll so the frame recovers on its own; needs-pairing
    // requires user action, so polling there is pointless. While thumbnails are
    // transferring, poll even slower rather than queueing behind them for nothing.
    refetchInterval: () =>
      gateBusy
        ? 60_000
        : connection === "needs-pairing"
          ? false
          : connection === "offline" || connection === "reconnecting"
            ? 15_000
            : 30_000,
  });
}

/**
 * `/show` answers long before the panel actually switches (the firmware needs
 * 10–50s), and the home cover only learns about it from `/deviceInfo`. Poll in the
 * background and write each result into the cache so the cover updates the moment
 * the frame does, without blocking the screen that started it.
 */
export async function watchShownImage(
  api: DeviceApi,
  queryClient: QueryClient,
  sn: string,
  targetName: string,
  timeoutMs = 75000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const started = Date.now();
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 3000));
    const info = await api.deviceInfo().catch(() => null);
    if (!info) continue;
    queryClient.setQueryData(["deviceInfo", sn], info);
    const shown = (info.image ?? "").split("/").pop();
    if (shown === targetName) {
      console.log(`[push] 相框已换到 ${targetName}，用时 ${Math.round((Date.now() - started) / 1000)}s`);
      return;
    }
  }
  console.warn(`[push] ${timeoutMs / 1000}s 内相框没有换到 ${targetName}`);
}

export interface AlbumSummary {
  dir: string;
  count: number;
  cover?: GalleryImage;
  imageNames: string[];
}

function bareName(path: string): string {
  return path.split("/").pop() || path;
}

/** The frame answers one request at a time; a hung album list must not stall the rest. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
  ]);
}

const ALBUM_TIMEOUT = 10000;

export function useAlbums() {
  const { api, current } = useDevices();
  return useQuery({
    queryKey: ["albums", current?.sn],
    queryFn: async (): Promise<AlbumSummary[]> => {
      const dirs = await api!.galleryList();
      // The frame serves one request at a time; a burst of parallel album reads
      // queues up behind itself and starves deviceInfo. Two workers max.
      const results: AlbumSummary[] = [];
      let next = 0;
      const worker = async () => {
        while (next < dirs.length) {
          const i = next++;
          const dir = dirs[i];
          try {
            const images = await withTimeout(api!.gallery(dir), ALBUM_TIMEOUT);
            results[i] = {
              dir,
              count: images.length,
              cover: images[0],
              imageNames: images.map((img) => bareName(img.name)),
            };
          } catch {
            results[i] = { dir, count: 0, cover: undefined, imageNames: [] };
          }
        }
      };
      await Promise.all([worker(), worker()]);
      return results;
    },
    enabled: !!api,
    retry: 0,
  });
}

export function useAlbumImages(dir: string) {
  const { api, current } = useDevices();
  return useQuery({
    queryKey: ["gallery", current?.sn, dir],
    queryFn: () => api!.gallery(dir),
    enabled: !!api && !!dir,
  });
}

export function useAlbumNames() {
  const { current } = useDevices();
  return useQuery({
    queryKey: ["albumNames", current?.sn],
    queryFn: loadAlbumNames,
    enabled: !!current,
  });
}

/** Firmware/system album dirs whose names localize with the UI language. */
const SYSTEM_ALBUM_KEYS: Record<string, MessageKey> = {
  [AI_ALBUM_DIR]: "AI 创意",
  default: "默认相册",
  相册: "相册",
};

export function resolveAlbumName(
  map: Record<string, string> | undefined,
  sn: string,
  dir: string,
): string {
  const systemKey = SYSTEM_ALBUM_KEYS[dir];
  if (systemKey) return t(systemKey);
  return map?.[albumNameKey(sn, dir)] ?? dir;
}

/**
 * `/deviceInfo.gallery` is the gallery last used for upload/slideshow, not the
 * album that owns the displayed image. Reconstruct provenance from the image
 * path, the app's slideshow playlist name, or a unique file name match.
 */
export function resolveShownAlbum(
  info: DeviceInfo | undefined,
  albums: AlbumSummary[] | undefined,
  fallbackDir?: string,
): string | undefined {
  const path = info?.image ?? "";
  const match = /(?:^|\/)gallerys\/([^/]+)\//.exec(path);
  let dir = match?.[1];
  if (dir) {
    try {
      dir = decodeURIComponent(dir);
    } catch {
      // keep the raw directory name
    }
  }
  if (dir && !isFitCacheGallery(dir)) return dir;

  if (info?.play_type === 2) {
    const playlistDir = /^app_(.+)$/.exec(info.playlist ?? "")?.[1];
    if (playlistDir) return playlistDir;
  }

  const base = bareName(path);
  const hits = (albums ?? []).filter((a) => a.imageNames.includes(base));
  if (hits.length === 1) return hits[0].dir;
  if (hits.length > 1) return hits.find((a) => a.dir === fallbackDir)?.dir;

  // A cache copy with no known origin: let the caller fall back to the album list.
  if (dir && isFitCacheGallery(dir)) return undefined;
  return fallbackDir;
}
