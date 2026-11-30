import { requireNativeModule } from "expo";

export interface FittedImage {
  uri: string;
  width: number;
  height: number;
}

export type FitMode = "contain" | "cover";

interface ImageFitModule {
  fitAsync: (uri: string, width: number, height: number, mode: FitMode) => Promise<FittedImage>;
}

let native: ImageFitModule | null = null;
try {
  native = requireNativeModule<ImageFitModule>("ImageFit");
} catch {
  native = null;
}

export function hasNativeFit(): boolean {
  return native !== null;
}

export async function fitNative(
  uri: string,
  width: number,
  height: number,
  mode: FitMode = "contain",
): Promise<FittedImage | null> {
  if (!native) return null;
  return native.fitAsync(uri, width, height, mode);
}
