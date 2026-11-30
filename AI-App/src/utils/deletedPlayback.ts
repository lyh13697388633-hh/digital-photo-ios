import type { DeviceApi } from "../device/api";
import type { DeviceInfo, GalleryImage } from "../device/types";
import { cachedFitted, fitToCache } from "./fitPush";

const base = (path: string) => path.split("/").pop() || path;

/** Deleting the shown file leaves the panel untouched and every endpoint still answers ok. */
export function isScreenAffected(
  info: DeviceInfo,
  dir: string,
  deleted: string[],
  wholeAlbum: boolean,
  remainingCount: number,
): boolean {
  const shown = base(info.image ?? "");
  const shownInAlbum = (info.image ?? "").split("/").includes(dir);
  if (shown && shownInAlbum && (wholeAlbum || deleted.some((n) => base(n) === shown))) return true;
  const rotatingThis = info.play_type === 1 && base(info.gallery ?? "") === dir;
  return rotatingThis && (wholeAlbum || remainingCount === 0);
}

export async function updateScreenAfterDelete(
  api: DeviceApi,
  info: DeviceInfo,
  dir: string,
  remaining: GalleryImage[],
): Promise<"replayed" | "cleared"> {
  if (remaining.length === 0) {
    await api.clearScreen();
    return "cleared";
  }
  if (info.play_type === 1) {
    await api.show({
      play_type: 1,
      image: remaining[0].name,
      gallery: dir,
      duration: Math.max(300, info.play_duration ?? 300),
    });
    return "replayed";
  }
  const have = await cachedFitted(api);
  const image = await fitToCache(api, remaining[0].name, have);
  await api.show({ play_type: 0, image });
  return "replayed";
}