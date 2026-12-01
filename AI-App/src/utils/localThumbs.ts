import { Image } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import { SLOT_THUMB, acquireImageSlot } from "../device/imageGate";

/**
 * The firmware has no thumbnails (`/gallery` answers `{name}` only), so every grid cell would
 * otherwise pull the full 180–530KB panel file over a link measured at ~20KB/s. A downscaled
 * copy is kept on the phone instead: cells read it locally, and only a cache miss costs the
 * frame a request.
 */
const THUMB_DIR = "thumbs";
/** Album cells and the home album row are ~120dp wide; 300px covers a 3x screen. */
const THUMB_W = 300;
/** Longer than the slowest measured transfer (533KB in 43s) and shorter than the slot timeout. */
const DOWNLOAD_BUDGET = 100_000;

function hashKey(key: string): string {
  let h = 5381;
  for (let i = 0; i < key.length; i++) h = ((h << 5) + h + key.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, "0");
}

let cachedDir: Directory | null = null;

function thumbDir(): Directory {
  if (cachedDir) return cachedDir;
  const dir = new Directory(Paths.document, THUMB_DIR);
  if (!dir.exists) dir.create({ idempotent: true });
  cachedDir = dir;
  return dir;
}

/** Two frames can hold identically named files, and a DHCP re-lease must not invalidate the
 * cache, so the key is the device identity plus the path — never the host. */
function thumbKey(scope: string, url: string): string {
  const path = url.replace(/^https?:\/\/[^/]+/, "").split("?")[0];
  return hashKey(`${scope}|${path}`);
}

function thumbFile(scope: string, url: string): File {
  return new File(thumbDir(), `${thumbKey(scope, url)}.jpg`);
}

/**
 * Resolution results, kept because a recycled `FlatList` cell asks during every render and a
 * synchronous stat per frame is measurable on a long album. Cleared only by the app restarting.
 */
const resolved = new Map<string, string | null>();

export function localThumb(scope: string, url: string): string | null {
  const key = thumbKey(scope, url);
  const memo = resolved.get(key);
  if (memo !== undefined) return memo;
  let found: string | null = null;
  try {
    const file = thumbFile(scope, url);
    if (file.exists) found = file.uri;
  } catch {
    // A broken cache directory just means every cell streams from the frame, as before.
  }
  resolved.set(key, found);
  return found;
}

function remember(scope: string, url: string, uri: string): string {
  resolved.set(thumbKey(scope, url), uri);
  return uri;
}

function sizeOf(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) =>
    Image.getSize(uri, (width, height) => resolve({ width, height }), reject),
  );
}

async function downsample(srcUri: string, dest: File): Promise<void> {
  const mod = await import("expo-image-manipulator");
  const { width } = await sizeOf(srcUri);
  const image = await mod.ImageManipulator.manipulate(srcUri)
    .resize({ width: Math.min(width || THUMB_W, THUMB_W) })
    .renderAsync();
  const saved = await image.saveAsync({ format: mod.SaveFormat.JPEG, compress: 0.72 });
  image.release();
  if (dest.exists) dest.delete();
  new File(saved.uri).move(dest);
}

/**
 * Pulls the full file, stores a thumbnail and returns its `file://` uri. Holds the device's
 * single image slot for the transfer, so queued cells behind it are skipped rather than 502'd.
 */
export async function buildThumb(
  scope: string,
  url: string,
  cancelled: () => boolean = () => false,
): Promise<string> {
  const dest = thumbFile(scope, url);
  if (dest.exists) return remember(scope, url, dest.uri);
  const release = await acquireImageSlot(SLOT_THUMB, cancelled);
  let tmp: File | null = null;
  try {
    tmp = new File(Paths.cache, `thumb_${Date.now()}.jpg`);
    await Promise.race([
      File.downloadFileAsync(url, tmp, { idempotent: true }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("缩略图下载超时")), DOWNLOAD_BUDGET),
      ),
    ]);
    await downsample(tmp.uri, dest);
    return remember(scope, url, dest.uri);
  } finally {
    if (tmp?.exists) tmp.delete();
    release();
  }
}

/** The upload flow already holds the panel-sized file locally: reuse it instead of downloading
 * the same bytes back over the radio when the album grid is next opened. */
export async function rememberThumbFromFile(
  scope: string,
  url: string,
  srcUri: string,
): Promise<void> {
  try {
    const dest = thumbFile(scope, url);
    await downsample(srcUri, dest);
    remember(scope, url, dest.uri);
  } catch (e) {
    console.warn(`[thumb] 上传缩略图未生成: ${(e as Error).message}`);
  }
}
