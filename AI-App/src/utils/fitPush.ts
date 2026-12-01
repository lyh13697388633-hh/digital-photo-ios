import type { DeviceApi } from "../device/api";
import { FIT_CACHE_GALLERY } from "../device/api";
import { fitToScreen, rotateImage } from "./imageFit";

/** Bare original file name: the firmware only parses plain names reliably. */
export function fittedName(path: string): string {
  return path.split("/").pop() || path;
}

/** Angle variants get distinct cache names so they never reuse each other's fitted copy.
 * The "f" suffix marks fill (cover) copies; pre-fill letterboxed copies stay orphaned. */
export function cachedName(path: string, deg: number): string {
  const base = fittedName(path);
  return deg ? `r${deg}f_${base}` : base;
}

export function fittedPath(path: string, deg = 0): string {
  return `/gallerys/${FIT_CACHE_GALLERY}/${cachedName(path, deg)}`;
}

/** Strip the angle prefix when matching playlist entries back to album files. */
export function rotationBase(name: string): string {
  return name.replace(/^r(?:90|180|270)f?_/, "");
}

export function rotationOf(path: string): number {
  const m = fittedName(path).match(/^r(90|180|270)f?_/);
  return m ? Number(m[1]) : 0;
}

export async function cachedFitted(api: DeviceApi): Promise<Set<string>> {
  const images = await api.gallery(FIT_CACHE_GALLERY).catch(() => []);
  return new Set(images.map((i) => i.name));
}

export async function fitToCache(
  api: DeviceApi,
  path: string,
  have?: Set<string>,
  deg = 0,
): Promise<string> {
  const target = fittedPath(path, deg);
  if (have?.has(target)) return target;

  // expo-file-system has no timeout, so wake/keep the frame link warm first.
  await api.whistle().catch(() => undefined);
  const fs = await import("expo-file-system");
  const t0 = Date.now();
  const dest = new fs.File(fs.Paths.cache, `src_${Date.now()}.jpg`);
  // expo-file-system never gives up on its own, so a stalled link held this open
  // forever. Three minutes is roomier than a 240KB file needs at the ~2KB/s measured
  // on a -86dBm frame, and this now runs in the background where a loss is only
  // cosmetic: the original is already on the panel.
  const downloadOnce = () =>
    Promise.race([
      fs.File.downloadFileAsync(api.imageUrl(path), dest),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("下载超时")), 180000),
      ),
    ]);
  let downloaded: Awaited<ReturnType<typeof downloadOnce>>;
  try {
    downloaded = await downloadOnce();
  } catch (e) {
    // The frame's serial HTTP server stalls right after wake; one retry covers it.
    console.warn(`[push] 下载原图失败，1.5s 后重试一次: ${(e as Error).message}`);
    await new Promise((r) => setTimeout(r, 1500));
    downloaded = await downloadOnce();
  }
  const t1 = Date.now();
  // Rotated copies fill the panel edge-to-edge (cover); the frame is meant to be
  // turned sideways, so letterbox bars would only waste panel area.
  const rotated = deg ? await rotateImage(downloaded.uri, deg) : downloaded.uri;
  const fitted = await fitToScreen(rotated, "cover");
  const t2 = Date.now();
  await api.ensureGallery(FIT_CACHE_GALLERY);
  await api.uploadImages(FIT_CACHE_GALLERY, [
    { uri: fitted, name: cachedName(path, deg), size: 0 },
  ]);
  const kb = (n?: number | null) => `${((n ?? 0) / 1024).toFixed(0)}KB`;
  console.log(
    `[push] ${fittedName(path)} 下载 ${kb(downloaded.size)} ${t1 - t0}ms · 裁剪 ${t2 - t1}ms · ` +
      `上传 ${kb(new fs.File(fitted).size)} ${Date.now() - t2}ms · 合计 ${Date.now() - t0}ms`,
  );
  return target;
}
