import { Image } from "react-native";
import { fitNative, type FitMode } from "../../modules/image-fit/src";

export const SCREEN_W = 1200;
export const SCREEN_H = 1600;

function getSize(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) =>
    Image.getSize(uri, (width, height) => resolve({ width, height }), reject),
  );
}

async function loadManipulator() {
  try {
    return await import("expo-image-manipulator");
  } catch {
    return null;
  }
}

export async function rotateImage(uri: string, deg: number): Promise<string> {
  if (!deg) return uri;
  const mod = await loadManipulator();
  if (!mod) throw new Error("ImageManipulator unavailable");
  const image = await mod.ImageManipulator.manipulate(uri).rotate(deg).renderAsync();
  const saved = await image.saveAsync({
    format: mod.SaveFormat.JPEG,
    compress: 0.92,
  });
  image.release();
  return saved.uri;
}

/**
 * The firmware neither scales nor centers: it top-left crops oversized images and
 * draws smaller ones from the top-left corner, so only an exact 1200x1600 file shows
 * fully. The native module supports contain (letterboxed) and cover (center-cropped)
 * output; the manipulator fallback mirrors both when the native module is absent.
 */
export async function fitToScreen(uri: string, mode: FitMode = "contain"): Promise<string> {
  const fit = await fitNative(uri, SCREEN_W, SCREEN_H, mode).catch(() => null);
  if (fit) return fit.uri;

  const { width, height } = await getSize(uri);
  if (!width || !height) return uri;
  const mod = await loadManipulator();
  if (!mod) return uri;

  if (mode === "cover") {
    const targetRatio = SCREEN_W / SCREEN_H;
    const sourceRatio = width / height;
    const cropW = sourceRatio > targetRatio ? Math.round(height * targetRatio) : width;
    const cropH = sourceRatio > targetRatio ? height : Math.round(width / targetRatio);
    const image = await mod.ImageManipulator.manipulate(uri)
      .crop({
        originX: Math.max(0, Math.round((width - cropW) / 2)),
        originY: Math.max(0, Math.round((height - cropH) / 2)),
        width: cropW,
        height: cropH,
      })
      .resize({ width: SCREEN_W, height: SCREEN_H })
      .renderAsync();
    const saved = await image.saveAsync({
      format: mod.SaveFormat.JPEG,
      compress: 0.92,
    });
    image.release();
    return saved.uri;
  }

  const scale = Math.min(SCREEN_W / width, SCREEN_H / height, 1);
  if (scale === 1) return uri;
  const image = await mod.ImageManipulator.manipulate(uri)
    .resize({ width: Math.round(width * scale), height: Math.round(height * scale) })
    .renderAsync();
  const saved = await image.saveAsync({
    format: mod.SaveFormat.JPEG,
    compress: 0.92,
  });
  image.release();
  return saved.uri;
}
