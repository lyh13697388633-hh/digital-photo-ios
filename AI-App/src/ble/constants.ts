export const MANUFACTURER_ID = 0x1adf;

export const SERVICE_MAIN = "0000fff0-0000-1000-8000-00805f9b34fb";
export const CHAR_NOTIFY = "0000fff1-0000-1000-8000-00805f9b34fb";
export const CHAR_WRITE = "0000fff2-0000-1000-8000-00805f9b34fb";

export const SERVICE_HW = "0000f000-0000-1000-8000-00805f9b34fb";
export const CHAR_WAKE = "0000f001-0000-1000-8000-00805f9b34fb";

export const ANDROID_MTU = 240;
export const FRAME_TERMINATOR = "\r\n";

export type BleCommand =
  | { cmd: "setSSID"; ssid: string; pwd: string }
  | { cmd: "connWiFiAuto" }
  | { cmd: "connWiFi"; ssid: string; pwd: string }
  | { cmd: "getInfo" }
  | { cmd: "setLog"; log_on: boolean }
  | { cmd: "changeMode" }
  | { cmd: "scanWifi" };

export interface GreetPayload {
  msg: "greet";
  data: {
    /** 0 = 未连接（实测：正在尝试时仍是 0），2 = 已连上并拿到 IP（文档样例）。 */
    sta: number;
    sip: string;
    board: string;
    batt: number;
    ver: string;
    screen: string;
    w: number;
    h: number;
    /** Present while the frame's STA link is up. */
    ssid?: string;
    /** SSID the frame is currently trying to join (setSSID/connWiFi target). */
    connecting?: string;
    rssi?: number;
    sn?: string;
  };
}

/** Reply to a command we sent, e.g. {"msg":"connWiFi","result":"wifi_timeout"}. */
export interface CmdReply {
  msg: string;
  result: string;
  [k: string]: unknown;
}

export interface ScanWifiChunk {
  msg: "scanWifi";
  total: number;
  index: number;
  list: { s: string; r: number }[];
}

export type BleNotification = GreetPayload | ScanWifiChunk | { msg: string; [k: string]: unknown };
