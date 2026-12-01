import AsyncStorage from "@react-native-async-storage/async-storage";
import { t } from "../i18n";

export interface DeviceRecord {
  sn: string;
  name: string;
  ip: string;
  version: string;
  battery: number;
  lastSeen: number;
  token?: string;
  /** BLE MAC used to wake the frame when its HTTP channel is idle-closed */
  btMac?: string;
  /**
   * Identifier ble-plx actually accepts for this phone: the MAC on Android, but a
   * CoreBluetooth UUID on iOS. Firmware reports its own MAC over HTTP, which would
   * otherwise overwrite btMac and leave iOS unable to reconnect.
   */
  bleId?: string;
  /** Last SSID the frame reported, kept for the home "different Wi-Fi" hint while offline */
  lastSsid?: string;
  /** firmware never reads beep_on back, so the switch state lives locally */
  beepOn?: boolean;
}

const K_DEVICES = "frame.devices";
const K_CURRENT = "frame.currentSn";
const K_ALBUM_NAMES = "frame.albumNames";

async function readJson<T>(key: string, fallback: T): Promise<T> {
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function loadDevices(): Promise<DeviceRecord[]> {
  return readJson<DeviceRecord[]>(K_DEVICES, []);
}

export async function saveDevice(record: Partial<DeviceRecord> & { sn: string }): Promise<void> {
  const devices = await loadDevices();
  const idx = devices.findIndex((d) => d.sn === record.sn);
  if (idx >= 0) {
    devices[idx] = { ...devices[idx], ...record };
  } else {
    devices.push({
      name: t("未命名设备"),
      ip: "",
      version: "",
      battery: 0,
      lastSeen: Date.now(),
      ...record,
    });
  }
  await AsyncStorage.setItem(K_DEVICES, JSON.stringify(devices));
}

export async function removeDevice(sn: string): Promise<void> {
  const devices = (await loadDevices()).filter((d) => d.sn !== sn);
  await AsyncStorage.setItem(K_DEVICES, JSON.stringify(devices));
  const current = await getCurrentSn();
  if (current === sn) await AsyncStorage.removeItem(K_CURRENT);
}

export async function getCurrentSn(): Promise<string | null> {
  return AsyncStorage.getItem(K_CURRENT);
}

export async function setCurrentSn(sn: string): Promise<void> {
  await AsyncStorage.setItem(K_CURRENT, sn);
}

export async function loadAlbumNames(): Promise<Record<string, string>> {
  return readJson<Record<string, string>>(K_ALBUM_NAMES, {});
}

export async function setAlbumDisplayName(sn: string, dirName: string, displayName: string) {
  const map = await loadAlbumNames();
  map[`${sn}::${dirName}`] = displayName;
  await AsyncStorage.setItem(K_ALBUM_NAMES, JSON.stringify(map));
}

export function albumNameKey(sn: string, dirName: string) {
  return `${sn}::${dirName}`;
}
