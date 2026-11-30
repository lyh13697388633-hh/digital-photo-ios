import { requireNativeModule } from "expo";

export interface SystemNetwork {
  ssid: string;
  rssi: number;
  connected: boolean;
}

interface WifiScanModule {
  isLocationEnabled: () => boolean;
  scanAsync: () => Promise<SystemNetwork[]>;
}

let native: WifiScanModule | null = null;
try {
  native = requireNativeModule<WifiScanModule>("WifiScan");
} catch {
  native = null;
}

export function locationEnabled(): boolean {
  return native?.isLocationEnabled() ?? false;
}

export async function scanSystemNetworks(): Promise<SystemNetwork[]> {
  if (!native) return [];
  try {
    return await native.scanAsync();
  } catch {
    return [];
  }
}
