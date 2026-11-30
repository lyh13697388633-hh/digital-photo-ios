import { Image } from "react-native";
import * as ImageManipulator from "expo-image-manipulator";
import { File } from "expo-file-system";
import { AiError } from "./dashscope";

const MAX_EDGE = 1600;
const MAX_BYTES = 10 * 1024 * 1024;

function getSize(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) =>
    Image.getSize(uri, (width, height) => resolve({ width, height }), reject),
  );
}

export interface Reference {
  uri: string;
  dataUrl: string;
}

/** The model accepts base64 data URLs up to 10MB; phone originals are far larger. */
export async function prepareReference(uri: string): Promise<Reference> {
  try {
    const { width, height } = await getSize(uri);
    let local = uri;
    const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
    if (scale < 1) {
      const image = await ImageManipulator.ImageManipulator.manipulate(uri)
        .resize({ width: Math.round(width * scale), height: Math.round(height * scale) })
        .renderAsync();
      const saved = await image.saveAsync({ format: ImageManipulator.SaveFormat.JPEG, compress: 0.85 });
      image.release();
      local = saved.uri;
    }
    const file = new File(local);
    if ((file.size ?? 0) > MAX_BYTES) throw new Error("too large");
    const mime = local.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
    return { uri: local, dataUrl: `data:${mime};base64,${await file.base64()}` };
  } catch {
    throw new AiError("Reference", "reference image unreadable");
  }
}