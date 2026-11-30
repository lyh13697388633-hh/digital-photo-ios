import AsyncStorage from "@react-native-async-storage/async-storage";

const K_ROTATIONS = "album.rotations";

let rotations: Record<string, number> = {};

export async function initImageRotations(): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(K_ROTATIONS);
    rotations = raw ? (JSON.parse(raw) as Record<string, number>) : {};
  } catch {
    rotations = {};
  }
}

function key(sn: string, name: string): string {
  return `${sn}/${name.split("/").pop() || name}`;
}

export function getRotation(sn: string, name: string): number {
  return rotations[key(sn, name)] ?? 0;
}

export function setRotation(sn: string, name: string, deg: number): void {
  const k = key(sn, name);
  if (deg) rotations[k] = deg;
  else delete rotations[k];
  void AsyncStorage.setItem(K_ROTATIONS, JSON.stringify(rotations));
}